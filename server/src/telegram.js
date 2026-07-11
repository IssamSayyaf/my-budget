// Telegram bot: the assistant in your pocket. Text it questions ("how is my
// budget?"), tell it what you paid, or send a receipt photo — it extracts
// the amounts, asks for your approval (reply YES/NO), records the spend and
// attaches the photo to the transaction. Same brain, same approval gate as
// the in-app Assistant (ai.js).
//
// Setup: TELEGRAM_TOKEN (+ later TELEGRAM_CHAT_ID) in the project .env.
// Security: the bot answers ONLY the configured chat id. Until one is set it
// runs in pairing mode — it replies to any message with that chat's id so
// you can copy it into .env, and does nothing else.
//
// Transport is long polling (getUpdates) — works from a laptop behind NAT,
// no webhook, no open ports.
import fs from 'node:fs';
import path from 'node:path';
import db, { DB_PATH } from './db.js';
import { assistantTurn, assistantResume, executeActions } from './ai.js';
import { dashboard, walletSummaries, currentMonth, cashPool, r2 } from './compute.js';
import { onBudgetAlert } from './budget-alerts.js';
import { monthlyReportFile, yearlyReportFile } from './report.js';

const TOKEN = process.env.TELEGRAM_TOKEN;
const BACKEND = process.env.TELEGRAM_AI_BACKEND || 'claude'; // needs vision for receipts
const API = `https://api.telegram.org/bot${TOKEN}`;

// Owner resolution — no manual .env editing needed:
//   1. TELEGRAM_CHAT_ID in .env (explicit override) if set,
//   2. otherwise the FIRST chat that ever messages the bot is paired
//      automatically and stored in the settings table. Everyone else is
//      silently ignored from then on.
function ownerChatId() {
  const env = Number(process.env.TELEGRAM_CHAT_ID);
  if (env) return env;
  const row = db.prepare("SELECT value FROM settings WHERE key = 'telegram_chat_id'").get();
  return row ? Number(row.value) : null;
}

function pairOwner(chatId) {
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('telegram_chat_id', ?)")
    .run(String(chatId));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function tg(method, params = {}) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`telegram ${method}: ${data.description}`);
  return data.result;
}

const send = (chatId, text) => tg('sendMessage', { chat_id: chatId, text }).catch((e) => console.error('telegram send:', e.message));

// Conversation state for the one authorized chat.
const state = { sessionId: null, pending: null, lastImage: null };

const describe = (a) => ({
  add_transaction: () => `${a.kind === 'fund' ? 'Add' : 'Spend'} €${a.amount} ${a.kind === 'fund' ? 'to' : 'from'} wallet #${a.wallet_id}${a.payee ? ` — ${a.payee}` : ''} on ${a.date}`,
  add_income: () => `Record income €${a.amount} (${a.reason}) on ${a.date}${a.distribute === 'auto' ? ', auto-distributed' : ', kept as cash'}`,
  fund_month: () => `Fund ${a.month}: €${r2((a.allocations ?? []).reduce((s, x) => s + (x.amount || 0), 0))} across ${(a.allocations ?? []).length} wallets`,
  transfer_between_wallets: () => `Move €${a.amount} from wallet #${a.from_wallet} to #${a.to_wallet}`,
  return_to_cash: () => `Return €${a.amount} from wallet #${a.wallet_id} to cash`,
  create_wallet: () => `Create wallet "${a.name}"`,
  update_wallet: () => `Set wallet #${a.wallet_id} budget to €${a.monthly_alloc}/month`,
  create_holding: () => `Create holding "${a.name}"`,
  add_invest_event: () => `${a.event} of €${a.amount} on holding #${a.holding_id}`,
  watch_symbol: () => `Watch ${a.symbol} (${a.strategy} @ ${a.threshold})`,
}[a.type]?.() ?? JSON.stringify(a));

/** Fast, model-free budget summary for /budget and the monthly wrap-up. */
function budgetSummary(month = currentMonth()) {
  const d = dashboard(month);
  const lines = [
    `📊 ${month}`,
    `Income €${d.income.total} · Spent €${d.spent} · Net ${d.netSaved >= 0 ? '+' : ''}€${d.netSaved}`,
    `👛 Pocket €${d.cash} · In wallets €${d.totalBalance} · Total €${d.totalMoney}`,
    '',
    'Wallets (left this month):',
    ...walletSummaries(month).map((w) => `${w.icon} ${w.name}: €${w.remaining}${w.overspent ? ' ⚠️ overspent' : ''}`),
  ];
  return lines.join('\n');
}

async function replyWithTurn(chatId, out) {
  state.sessionId = out.sessionId;
  if (out.actions?.length) {
    state.pending = out.actions;
    const list = out.actions.map((a, i) => `${i + 1}. ${describe(a)}`).join('\n');
    await send(chatId, `${out.reply}\n\n⚠️ I want to do this:\n${list}\n\nReply YES to run it, or NO to cancel.`);
  } else {
    state.pending = null;
    await send(chatId, out.reply);
  }
}

/** Upload a file (multipart — JSON can't carry binaries). */
async function sendDocument(chatId, filename, buffer, caption = '') {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  if (caption) form.append('caption', caption);
  form.append('document', new Blob([buffer]), filename);
  const res = await fetch(`${API}/sendDocument`, { method: 'POST', body: form });
  const data = await res.json();
  if (!data.ok) throw new Error(`telegram sendDocument: ${data.description}`);
}

// Monthly wrap-up: on the 1st (or the next time the laptop is on), send last
// month's summary + the full Excel report, and in January the yearly one
// too. settings.last_report_month makes it exactly-once; a copy of every
// report is kept in <data>/reports/.
const prevMonth = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth() - 1, 1)).toISOString().slice(0, 7);
};

async function maybeSendMonthlyReport() {
  const owner = ownerChatId();
  if (!owner) return;
  const pm = prevMonth();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'last_report_month'").get();
  const set = (v) => db.prepare(
    "INSERT OR REPLACE INTO settings (key, value) VALUES ('last_report_month', ?)"
  ).run(v);
  if (!row) return set(pm); // first run: don't backfill old months
  if (row.value >= pm) return;

  const reportsDir = path.join(path.dirname(DB_PATH), 'reports');
  fs.mkdirSync(reportsDir, { recursive: true });
  const files = [await monthlyReportFile(pm)];
  if (pm.slice(5) === '12') files.push(await yearlyReportFile(Number(pm.slice(0, 4))));
  await send(owner, `🗓 That's a wrap for ${pm}!\n\n${budgetSummary(pm)}`);
  for (const f of files) {
    fs.writeFileSync(path.join(reportsDir, f.filename), f.buffer);
    await sendDocument(owner, f.filename, f.buffer, `📊 Full report — everything about ${f.filename.includes('full-year') ? pm.slice(0, 4) : pm} in one file.`);
  }
  set(pm);
}

async function downloadPhoto(msg) {
  // Telegram sends several sizes; take the largest (best OCR quality).
  const photo = msg.photo[msg.photo.length - 1];
  const file = await tg('getFile', { file_id: photo.file_id });
  const res = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${file.file_path}`);
  if (!res.ok) throw new Error(`photo download failed (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

const HELP = [
  '💶 Your budget bot. I can:',
  '• answer questions — "how is my budget?", "where did I overspend?"',
  '• record what you paid — "12.50 groceries at Lidl"',
  '• read receipt photos — just send one (add a caption if you like)',
  '• /budget — instant summary without the AI',
  '• /report — Excel report for this month (or /report 2026-06, /report 2026)',
  '• /new — start a fresh conversation',
  '',
  'Anything that changes your data needs your YES first.',
].join('\n');

async function handleMessage(msg) {
  const chatId = msg.chat.id;

  // Auto-pairing: the first chat to message the bot becomes its owner.
  let owner = ownerChatId();
  if (!owner) {
    pairOwner(chatId);
    owner = chatId;
    await send(chatId, `✅ Paired! This bot now answers only you (chat ${chatId}).\n\n${HELP}`);
    return;
  }
  if (chatId !== owner) return; // silently ignore everyone else

  const text = (msg.text ?? msg.caption ?? '').trim();

  // Commands (fast paths, no model call)
  if (text === '/start' || text === '/help') return send(chatId, HELP);
  if (text === '/budget') return send(chatId, budgetSummary());
  if (text === '/report' || text.startsWith('/report ')) {
    const arg = text.split(/\s+/)[1] ?? currentMonth();
    if (!/^\d{4}(-\d{2})?$/.test(arg)) {
      return send(chatId, 'Usage: /report — this month, /report 2026-06 — a month, /report 2026 — a whole year.');
    }
    await send(chatId, '⏳ Building your report…');
    const f = /^\d{4}$/.test(arg)
      ? await yearlyReportFile(Number(arg))
      : await monthlyReportFile(arg);
    return sendDocument(chatId, f.filename, f.buffer, `📊 Report — ${arg}`);
  }
  if (text === '/new') {
    state.sessionId = null;
    state.pending = null;
    state.lastImage = null;
    return send(chatId, '🆕 Fresh conversation started.');
  }

  // Approval flow: a pending proposal waits for YES / NO.
  if (state.pending) {
    const yes = /^(yes|y|ok|okay|approve|confirm|👍)$/i.test(text);
    const no = /^(no|n|cancel|reject|stop|👎)$/i.test(text);
    if (!yes && !no) {
      return send(chatId, 'You have a pending proposal — reply YES to run it or NO to cancel. (/new to abandon it)');
    }
    const actions = state.pending;
    state.pending = null;
    await send(chatId, yes ? '⏳ Running…' : '✕ Cancelled.');
    let executed = [];
    if (yes) {
      executed = await executeActions(actions);
      // A receipt photo sent earlier gets attached to the transaction it created.
      const tx = executed.find((e) => e.ok && e.type === 'add_transaction' && e.result?.id);
      if (tx && state.lastImage) {
        const img = state.lastImage;
        state.lastImage = null;
        await fetch(`http://127.0.0.1:${process.env.PORT || 4000}/api/transactions/${tx.result.id}/receipt`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ filename: 'telegram-receipt.jpg', mime: 'image/jpeg', data: img.toString('base64') }),
        }).catch(() => {});
      }
    }
    const out = await assistantResume({ backend: BACKEND, sessionId: state.sessionId, approve: yes, executed });
    return replyWithTurn(chatId, out);
  }

  // Receipt photo → vision turn (Claude backend).
  if (msg.photo?.length) {
    await send(chatId, '🧾 Reading the receipt…');
    const imageBuffer = await downloadPhoto(msg);
    state.lastImage = imageBuffer;
    const out = await assistantTurn({ backend: BACKEND, sessionId: state.sessionId, text, imageBuffer });
    return replyWithTurn(chatId, out);
  }

  // Plain text → assistant turn.
  if (!text) return;
  await tg('sendChatAction', { chat_id: chatId, action: 'typing' }).catch(() => {});
  const out = await assistantTurn({ backend: BACKEND, sessionId: state.sessionId, text });
  return replyWithTurn(chatId, out);
}

export function startTelegram() {
  if (!TOKEN) {
    console.log('telegram: TELEGRAM_TOKEN not set — bot disabled');
    return;
  }
  // Push budget warnings (wallet nearly used up / overspent) to the owner.
  onBudgetAlert((msg) => {
    const owner = ownerChatId();
    if (owner) send(owner, msg);
  });
  // Monthly wrap-up check: hourly, so a laptop asleep on the 1st still gets
  // its report the next time it wakes.
  const reportTick = () => maybeSendMonthlyReport().catch((e) => console.error('monthly report:', e.message));
  reportTick();
  setInterval(reportTick, 3600 * 1000);
  (async () => {
    try {
      await tg('deleteWebhook'); // long polling requires no webhook
      const me = await tg('getMe');
      const owner = ownerChatId();
      console.log(`telegram: polling as @${me.username}${owner ? ` (owner: ${owner})` : ' — NOT PAIRED: the first chat that messages it becomes the owner'}`);
    } catch (err) {
      console.error(`telegram: disabled — ${err.message}`);
      return;
    }
    let offset = 0;
    while (true) {
      try {
        const updates = await tg('getUpdates', { timeout: 30, offset, allowed_updates: ['message'] });
        for (const u of updates) {
          offset = u.update_id + 1;
          if (u.message) {
            await handleMessage(u.message).catch((err) => {
              console.error('telegram handler:', err.message);
              send(u.message.chat.id, `⚠️ Something went wrong: ${err.message}`);
            });
          }
        }
      } catch (err) {
        console.error('telegram poll:', err.message);
        await sleep(5000);
      }
    }
  })();
}
