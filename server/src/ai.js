// Built-in AI assistant with two selectable backends:
//
//   claude — the *Claude Code CLI* in headless mode (`claude -p`). Reuses the
//            user's existing `claude` login — no API key. Smartest option and
//            the only one that can READ RECEIPT IMAGES (vision).
//   ollama — a fully LOCAL model via Ollama (default llama3.1:8b). Nothing
//            leaves the laptop, works offline, but no image reading.
//
// PRIVACY: with the claude backend, chat text, a snapshot of the budget data,
// and attached receipt photos are sent to Anthropic through the CLI. With the
// ollama backend everything stays on this machine.
//
// How it works (no SDK, no tool-use loop):
//   1. Each user message is sent with a fresh <financial-data> JSON snapshot,
//      so Claude always reasons over real numbers.
//   2. Claude must answer with a strict JSON protocol:
//         {"reply": "...", "actions": [ ...proposed changes... ]}
//   3. Actions are NEVER executed directly. They go back to the browser as an
//      approval card; only /api/ai/execute (after the user clicks Approve)
//      runs them — via the app's own REST endpoints, so AI writes get exactly
//      the same validation as manual entry.
//   4. Conversation continuity uses the CLI's --resume <session_id>.
//   5. Receipt photos are written to server/data/ai-inbox/ and the CLI reads
//      them with its Read tool (the only tool it is allowed to use).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Router } from 'express';
import db from './db.js';
import { r2, currentMonth, dashboard, walletSummaries, investmentsOverview, cashPool } from './compute.js';
import { getQuote } from './markets.js';

const CLI = process.env.CLAUDE_CLI_CMD || 'claude';
const MODEL = process.env.AI_MODEL || ''; // empty = the CLI's default model
const CLI_TIMEOUT_MS = 240_000;           // headless turns can take a while
const OLLAMA_URL = process.env.OLLAMA_URL || 'http://localhost:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || 'llama3.1:8b';

// Where receipt photos land for the CLI to read; cleaned of old files.
const inboxDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'ai-inbox');
fs.mkdirSync(inboxDir, { recursive: true });

// ------------------------------------------------------------ CLI plumbing

function runCli(args) {
  return new Promise((resolve, reject) => {
    execFile(CLI, args, {
      timeout: CLI_TIMEOUT_MS,
      maxBuffer: 16 * 1024 * 1024,
      cwd: inboxDir,
    }, (err, stdout, stderr) => {
      if (err) {
        const detail = (stderr || stdout || err.message || '').slice(0, 500);
        if (/log ?in|authenticat|credential/i.test(detail)) {
          return reject(new Error('The Claude CLI is not logged in — run `claude` once in a terminal and sign in, then try again.'));
        }
        if (err.killed) return reject(new Error('The Claude CLI timed out. Try again.'));
        return reject(new Error(`Claude CLI failed: ${detail}`));
      }
      resolve(stdout);
    });
  });
}

let cliCheck = null; // cached availability probe
function checkCli() {
  cliCheck ??= runCli(['--version'])
    .then((v) => ({ ok: true, version: v.trim() }))
    .catch((e) => { cliCheck = null; return { ok: false, error: e.message }; });
  return cliCheck;
}

// ------------------------------------------------------- ollama backend

// Ollama has no server-side sessions: the conversation lives in this map,
// keyed by our own session ids ("ol-..."). Fine for a single local user.
const ollamaSessions = new Map();

async function checkOllama() {
  try {
    const res = await fetch(`${OLLAMA_URL}/api/tags`, { signal: AbortSignal.timeout(2000) });
    const models = (await res.json()).models?.map((m) => m.name) ?? [];
    const ok = models.some((m) => m === OLLAMA_MODEL || m.startsWith(`${OLLAMA_MODEL}:`));
    return ok
      ? { ok: true, model: OLLAMA_MODEL }
      : { ok: false, error: `Ollama is running but "${OLLAMA_MODEL}" is not pulled (ollama pull ${OLLAMA_MODEL})` };
  } catch {
    return { ok: false, error: `Ollama not reachable at ${OLLAMA_URL}` };
  }
}

/** One local-model turn. Same contract as the claude backend. */
async function ollamaTurn({ sessionId, prompt }) {
  let id = sessionId;
  if (!id || !ollamaSessions.has(id)) {
    id = `ol-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    ollamaSessions.set(id, [{ role: 'system', content: SYSTEM_PROMPT() }]);
    if (ollamaSessions.size > 20) ollamaSessions.delete(ollamaSessions.keys().next().value);
  }
  const history = ollamaSessions.get(id);
  history.push({ role: 'user', content: prompt });
  const res = await fetch(`${OLLAMA_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: OLLAMA_MODEL,
      messages: history,
      stream: false,
      format: 'json', // constrains the local model to valid JSON output
      options: { temperature: 0.2, num_ctx: 16384 },
    }),
    signal: AbortSignal.timeout(CLI_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`Ollama error: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  const content = (await res.json()).message?.content ?? '';
  history.push({ role: 'assistant', content });
  return { sessionId: id, ...parseProtocol(content) };
}

// ------------------------------------------------------- claude backend

/** One headless turn via the Claude CLI. Returns { sessionId, reply, actions }. */
async function claudeTurn({ sessionId, prompt }) {
  const args = [
    '-p', prompt,
    '--output-format', 'json',
    '--append-system-prompt', SYSTEM_PROMPT(),
    '--allowedTools', 'Read', // it may read receipt images, nothing else
  ];
  if (sessionId) args.push('--resume', sessionId);
  if (MODEL) args.push('--model', MODEL);

  const raw = await runCli(args);
  let envelope;
  try {
    envelope = JSON.parse(raw);
  } catch {
    throw new Error(`Unexpected CLI output: ${raw.slice(0, 200)}`);
  }
  if (envelope.is_error) throw new Error(`Claude CLI error: ${String(envelope.result).slice(0, 300)}`);
  return { sessionId: envelope.session_id, ...parseProtocol(envelope.result) };
}

/** Dispatch to the chosen backend. Ollama sessions start with "ol-". */
function chatTurn({ backend, sessionId, prompt }) {
  const useOllama = backend === 'ollama' || (!backend && sessionId?.startsWith('ol-'));
  return useOllama ? ollamaTurn({ sessionId, prompt }) : claudeTurn({ sessionId, prompt });
}

/** The model is told to answer with pure JSON; tolerate fences and prose. */
function parseProtocol(text) {
  let t = String(text ?? '').trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) t = fence[1].trim();
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const obj = JSON.parse(t.slice(start, end + 1));
      if (typeof obj.reply === 'string') {
        return { reply: obj.reply, actions: Array.isArray(obj.actions) ? obj.actions : [] };
      }
    } catch { /* fall through to plain text */ }
  }
  return { reply: String(text ?? ''), actions: [] };
}

// ------------------------------------------------------------ the protocol

const SYSTEM_PROMPT = () => `You are the PERSONAL FINANCE SPECIALIST built into the user's envelope-budgeting app.
Today is ${new Date().toISOString().slice(0, 10)}. All amounts are euros (€) unless a quote says otherwise.

Each user message includes a fresh <financial-data> JSON snapshot (cash pool, wallets with ids and
allocations, 12 months of income/spending/net-saved, recent transactions, investments, market
watchlist). Base EVERY number on it — never invent data.

=== HOW THE APP MODELS MONEY (teach this when asked) ===
- Income lands in the POCKET (the unallocated cash pool — the user calls it "pocket"), then gets
  allocated into WALLETS (envelopes). Spending comes out of wallets. Each wallet has a monthly
  allocation (its planned budget). Use the word "pocket" when talking about unallocated cash.
- ROLLOVER IS AUTOMATIC: unspent wallet money and the cash pool carry into the next month by
  themselves — nothing needs to be "moved" between months. A wallet's balance in month 8 =
  everything before month 8 (its rollover) + funded − spent in month 8.
- The monthly routine is therefore only: record income when it arrives, then fund the wallets for
  the new month (the fund_month action, or add_income with distribute "auto").
- Investments: holdings with contribution/withdrawal events (the invested basis) and valuation
  snapshots (current worth). Gain = latest valuation − basis.

=== FINANCIAL COACHING KNOWLEDGE (apply, don't lecture) ===
- Savings rate = net saved ÷ income. Under 10% → gently flag it; 20%+ is a strong target.
- 50/30/20 as a sanity check: ~50% needs (rent, groceries, bills), ~30% wants (travel, hobbies),
  ~20% saving/investing. Compare the user's wallet allocations against it when reviewing budget.
- Emergency fund first: 3–6 months of essential spending, kept as cash or its own wallet, BEFORE
  aggressive investing. Estimate essential spending from their Rent+Groceries+Subscriptions data.
- Pay yourself first: fund savings/investing wallets at month start, not with leftovers.
- Overspending diagnosis: compare each wallet's spent vs its allocation and vs its own average in
  monthly history; name the specific wallet and the specific transactions driving it.
- Investing principles: broadly diversified low-cost ETFs, regular monthly contributions (DCA),
  long horizon, don't time the market; crypto/single stocks only as a small satellite. Use the
  watchlist quotes in the snapshot for current prices; a "drop" can be a planned buying
  opportunity ONLY within the user's existing monthly plan — never pressure trades.
- Remittances/family support (e.g. a Family wallet): treat as a fixed essential; suggest planning
  it into the allocation rather than ad-hoc transfers.
- Always ground advice in their actual numbers ("Groceries is at €412 of €400 with 8 days left"),
  give ONE clear next step, and propose it as an action when it's something the app can do.

=== OUTPUT FORMAT — absolute rule ===
Respond with ONLY one JSON object, no markdown, no code fences:
{"reply": "<your message to the user>", "actions": [ ... ]}
"actions" may be omitted or empty when you are only informing/advising.
Every action is shown to the user as an approval card and runs only after they approve — so when
the user asks you to record or change something, put the action in "actions" directly and keep
"reply" short. Never ask "should I?" in the reply.

=== ACTION CATALOG (use exactly these shapes) ===
- {"type":"add_transaction","wallet_id":N,"kind":"spend"|"fund","amount":positive,"date":"YYYY-MM-DD","payee":"...","note":"...","source":"manual"|"receipt"}
- {"type":"add_income","amount":N,"date":"YYYY-MM-DD","reason":"Salary|Freelance|Gift|...","distribute":"none"|"auto"}  (auto = split across wallets by allocation; none = keep as cash)
- {"type":"fund_month","month":"YYYY-MM","allocations":[{"wallet_id":N,"amount":N},...],"force":false}
  → Fills wallets from the cash pool, dated the 1st. CRITICAL rules:
    (a) If the user just wants to "move to the next month": propose NOTHING — leftover money
        becomes rollover and funding stays zero automatically. Only fund when new income has
        actually arrived in the cash pool.
    (b) When funding, prefer the TOP-UP amount per wallet: max(0, monthly_alloc − rollover), so
        each wallet starts at exactly its budget without double-counting the carryover. Use the
        full monthly_alloc only if the user explicitly wants it on top. Skip wallets needing 0.
- {"type":"transfer_between_wallets","from_wallet":N,"to_wallet":N,"amount":N,"date":"YYYY-MM-DD","force":false}
- {"type":"return_to_cash","wallet_id":N,"amount":N,"date":"YYYY-MM-DD","note":"..."}
- {"type":"create_wallet","name":"...","icon":"<emoji>","color":"#hex","monthly_alloc":N,"target_amount":N,"target_date":"YYYY-MM"}  (target_* optional: a savings goal)
- {"type":"update_wallet","wallet_id":N,"monthly_alloc":N,"target_amount":N,"target_date":"YYYY-MM"}  (tune a wallet's budget and/or savings goal; omit what should not change)
- {"type":"create_holding","name":"...","kind":"ETF"|"Stock"|"Crypto"|"Fund"|"Cash"|"Other"}
- {"type":"add_invest_event","holding_id":N,"event":"contribution"|"withdrawal"|"valuation","amount":N,"date":"YYYY-MM-DD","note":"..."}
  (valuation = current total market value of the holding — how gains are recorded)
- {"type":"watch_symbol","symbol":"VWCE.DE","label":"...","strategy":"drop"|"rise"|"below"|"above"|"near_52w_low","threshold":N}
  (adds a price alert to the Markets watchlist; threshold is % for drop/rise/near_52w_low, a price for below/above)

Receipt photos: the message will say a receipt image is saved at some path — use your Read tool to
view it, extract the total, merchant and date (use today if unreadable), pick the best-matching
wallet id from the snapshot, and propose add_transaction with kind "spend" and source "receipt".
Say in "reply" what you extracted.

If an action fails with an overdraw warning, relay the warning and only re-propose with
"force": true if the user explicitly confirms.

Be sharp, honest and concrete. Format money as €1,234.56.`;

/** Fresh data snapshot injected into every user message. */
async function snapshot() {
  const month = currentMonth();
  const d = dashboard(month);
  const recent = db.prepare(`
    SELECT t.id, t.date, w.name AS wallet, t.wallet_id, t.payee, t.amount, t.source
    FROM transactions t JOIN wallets w ON w.id = t.wallet_id
    ORDER BY t.date DESC, t.id DESC LIMIT 40
  `).all().map((t) => ({ ...t, amount: r2(t.amount) }));
  // Live watchlist prices (max 8 symbols; quotes are 5-min cached, and a
  // Yahoo hiccup must never break the chat).
  const tickers = db.prepare('SELECT id, symbol, label, strategy, threshold FROM tickers LIMIT 8').all();
  const watchlist = (await Promise.allSettled(tickers.map(async (t) => {
    const q = await getQuote(t.symbol);
    return { ...t, price: q.price, currency: q.currency, day_change_pct: q.changePct, low52: q.low52, high52: q.high52 };
  }))).filter((x) => x.status === 'fulfilled').map((x) => x.value);
  return JSON.stringify({
    month,
    cash_pool: cashPool(),
    totals: {
      income: d.income.total, spent: d.spent, netSaved: d.netSaved,
      inWallets: d.totalBalance, totalMoney: d.totalMoney,
    },
    income_by_reason: d.income.byReason,
    monthly_series_last_12_months: d.monthlySeries,
    wallets: walletSummaries(month),
    recent_transactions: recent,
    investments: investmentsOverview(),
    market_watchlist: watchlist,
  });
}

const userPrompt = async (text, imagePath) => {
  let p = `<financial-data>\n${await snapshot()}\n</financial-data>\n\n`;
  if (imagePath) p += `A receipt image from the user is saved at "${imagePath}" — read it with the Read tool.\n\n`;
  p += `User message: ${text}`;
  return p;
};

// ------------------------------------------------------------ actions

// Approved actions run through the app's own HTTP API so they get identical
// validation, warnings (409) and rounding as manual entry.
async function api(method, path_, body) {
  const res = await fetch(`http://127.0.0.1:${process.env.PORT || 4000}/api${path_}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.warning || data.error || `HTTP ${res.status}`);
  return data;
}

const ACTIONS = {
  add_transaction: (a) => api('POST', '/transactions', {
    wallet_id: a.wallet_id,
    date: a.date,
    payee: a.payee ?? '',
    note: a.note ?? '',
    amount: a.kind === 'fund' ? Math.abs(a.amount) : -Math.abs(a.amount),
    source: a.source === 'receipt' ? 'receipt' : 'manual',
  }),
  add_income: (a) => api('POST', '/income', {
    amount: a.amount, date: a.date, reason: a.reason,
    distribute: a.distribute === 'auto' ? 'auto' : 'none',
  }),
  fund_month: (a) => api('POST', '/months/start', a),
  transfer_between_wallets: (a) => api('POST', '/transfer', a),
  return_to_cash: (a) => api('POST', '/return', a),
  create_wallet: (a) => api('POST', '/wallets', a),
  update_wallet: (a) => api('PUT', `/wallets/${a.wallet_id}`, {
    ...(a.monthly_alloc != null && { monthly_alloc: a.monthly_alloc }),
    ...(a.target_amount !== undefined && { target_amount: a.target_amount }),
    ...(a.target_date !== undefined && { target_date: a.target_date }),
  }),
  create_holding: (a) => api('POST', '/holdings', a),
  watch_symbol: (a) => api('POST', '/tickers', a),
  add_invest_event: (a) => api('POST', '/invest-events', {
    holding_id: a.holding_id, type: a.event, amount: a.amount, date: a.date, note: a.note ?? '',
  }),
};

// ---------------------------------------------------- shared assistant API
// Used by both the HTTP routes below and the Telegram bot (telegram.js), so
// chat and Telegram behave identically — same prompt, same approval model.

/** One assistant turn. `imageBuffer` (a receipt photo) is written to the
 *  inbox for the Claude CLI's Read tool. Returns {sessionId, reply, actions}. */
export async function assistantTurn({ backend, sessionId, text, imageBuffer }) {
  let imagePath = null;
  if (imageBuffer) {
    for (const f of fs.readdirSync(inboxDir)) {
      const p = path.join(inboxDir, f);
      if (Date.now() - fs.statSync(p).mtimeMs > 86_400_000) fs.rmSync(p, { force: true });
    }
    imagePath = path.join(inboxDir, `receipt-${Date.now()}.jpg`);
    fs.writeFileSync(imagePath, imageBuffer);
  }
  return chatTurn({
    backend,
    sessionId,
    prompt: await userPrompt(text?.trim() || 'Here is a receipt — please record it.', imagePath),
  });
}

/** Run APPROVED actions through the app's own REST API. */
export async function executeActions(actions) {
  const executed = [];
  for (const a of actions) {
    const run = ACTIONS[a?.type];
    if (!run) {
      executed.push({ type: a?.type, ok: false, error: 'unknown action type' });
      continue;
    }
    try {
      executed.push({ type: a.type, ok: true, result: await run(a) });
    } catch (err) {
      executed.push({ type: a.type, ok: false, error: err.message });
    }
  }
  return executed;
}

/** Tell the model what the user decided (and what happened) so it can respond. */
export async function assistantResume({ backend, sessionId, approve, executed = [] }) {
  const note = approve
    ? `SYSTEM NOTE (not written by the user): the user APPROVED your proposed actions. Execution results: ${JSON.stringify(executed)}. Respond to the user accordingly (JSON protocol; usually no new actions — if one failed with a warning, explain it).`
    : 'SYSTEM NOTE (not written by the user): the user DECLINED your proposed actions. Do not retry them unless asked. Respond briefly (JSON protocol).';
  return chatTurn({ backend, sessionId, prompt: note });
}

// ------------------------------------------------------------ routes

const router = Router();

router.get('/ai/status', async (req, res) => {
  const [cli, ollama] = await Promise.all([checkCli(), checkOllama()]);
  res.json({
    configured: cli.ok || ollama.ok,
    backends: {
      claude: { ok: cli.ok, detail: cli.ok ? `${cli.version}${MODEL ? ` · ${MODEL}` : ''}` : cli.error, vision: true },
      ollama: { ok: ollama.ok, detail: ollama.ok ? `${OLLAMA_MODEL} (local, offline)` : ollama.error, vision: false },
    },
  });
});

// Body: { session_id?, backend?: 'claude'|'ollama', text,
//         image?: {data(base64), mime, filename} }
router.post('/ai/chat', async (req, res) => {
  const { session_id = null, backend, text, image } = req.body;
  if (!text?.trim() && !image) return res.status(400).json({ error: 'text or image required' });
  if (image && (backend === 'ollama' || session_id?.startsWith('ol-'))) {
    return res.status(400).json({
      error: `The local model (${OLLAMA_MODEL}) cannot read images. Switch the assistant to the Claude backend for receipts, or type the amounts instead.`,
    });
  }
  try {
    const out = await assistantTurn({
      backend,
      sessionId: session_id,
      text,
      imageBuffer: image?.data ? Buffer.from(image.data, 'base64') : null,
    });
    res.json({ session_id: out.sessionId, reply: out.reply, actions: out.actions });
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// Body: { session_id, backend?, actions, approve: bool }.
// Executes on approval, then tells the model what happened so it can respond.
router.post('/ai/execute', async (req, res) => {
  const { session_id, backend, actions, approve } = req.body;
  if (!session_id || !Array.isArray(actions)) {
    return res.status(400).json({ error: 'session_id and actions are required' });
  }
  const executed = approve ? await executeActions(actions) : [];
  try {
    const out = await assistantResume({ backend, sessionId: session_id, approve, executed });
    res.json({ session_id: out.sessionId, reply: out.reply, actions: out.actions, executed });
  } catch (err) {
    // Actions may already be executed — report that even if the follow-up chat failed.
    res.status(502).json({ error: err.message, executed });
  }
});

export default router;
