import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useFetch, Empty } from '../ui.jsx';
import { fmt } from '../format.js';
import { compressImage } from '../image.js';

const ACTION_LABELS = {
  add_transaction: 'Add a transaction',
  add_income: 'Record income',
  fund_month: 'Fund the new month',
  transfer_between_wallets: 'Move money between wallets',
  return_to_cash: 'Return money to pocket',
  create_wallet: 'Create a wallet',
  update_wallet: 'Change a wallet budget',
  create_holding: 'Create a holding',
  add_invest_event: 'Log an investment event',
  watch_symbol: 'Watch a market symbol',
};

function describeAction(a) {
  switch (a.type) {
    case 'add_transaction':
      return `${a.kind === 'fund' ? 'Add' : 'Spend'} ${fmt(a.amount)} ${a.kind === 'fund' ? 'to' : 'from'} wallet #${a.wallet_id}` +
        `${a.payee ? ` — ${a.payee}` : ''} on ${a.date}${a.source === 'receipt' ? ' (from receipt)' : ''}`;
    case 'add_income':
      return `Record income ${fmt(a.amount)} (${a.reason}) on ${a.date}${a.distribute === 'auto' ? ', auto-distributed to wallets' : ', kept as cash'}`;
    case 'transfer_between_wallets':
      return `Move ${fmt(a.amount)} from wallet #${a.from_wallet} to wallet #${a.to_wallet} on ${a.date}`;
    case 'return_to_cash':
      return `Return ${fmt(a.amount)} from wallet #${a.wallet_id} to your pocket on ${a.date}`;
    case 'fund_month': {
      const total = (a.allocations ?? []).reduce((s, x) => s + (x.amount || 0), 0);
      return `Fund ${a.month} from cash: ${fmt(total)} across ${(a.allocations ?? []).length} wallets` +
        ` (${(a.allocations ?? []).map((x) => `#${x.wallet_id}: ${fmt(x.amount)}`).join(', ')})`;
    }
    case 'create_wallet':
      return `Create wallet "${a.name}"${a.monthly_alloc ? ` with ${fmt(a.monthly_alloc)}/month` : ''}`;
    case 'update_wallet':
      return `Set wallet #${a.wallet_id} monthly budget to ${fmt(a.monthly_alloc)}`;
    case 'watch_symbol':
      return `Watch ${a.symbol}${a.label ? ` (${a.label})` : ''} — ${a.strategy} alert at ${a.threshold}`;
    case 'create_holding':
      return `Create holding "${a.name}" (${a.kind || 'Other'})`;
    case 'add_invest_event':
      return `${a.event} of ${fmt(a.amount)} on holding #${a.holding_id} (${a.date})`;
    default:
      return JSON.stringify(a);
  }
}

/** Chat with Claude (through the local Claude Code CLI) about the budget.
 *  Every proposed change comes back as an approval card and only runs after
 *  the user clicks Approve. */
export default function Assistant({ refresh }) {
  const { data: status } = useFetch('/api/ai/status', []);
  const [backend, setBackend] = useState(null); // 'claude' | 'ollama'
  const [sessionId, setSessionId] = useState(null); // conversation id
  const [log, setLog] = useState([]);   // {role: 'user'|'ai', text, imagePreview?}
  const [pending, setPending] = useState(null); // actions awaiting approval
  const [input, setInput] = useState('');
  const [image, setImage] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  // Last photo sent — attached to the transaction created from it on approval.
  const lastImage = useRef(null);
  const fileRef = useRef(null);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [log, pending, busy]);

  // Default to Claude (smarter + vision); fall back to the local model.
  useEffect(() => {
    if (status?.backends && !backend) {
      setBackend(status.backends.claude.ok ? 'claude' : 'ollama');
    }
  }, [status, backend]);

  // Switching backend starts a fresh conversation (sessions aren't shared).
  const switchBackend = (b) => {
    if (b === backend) return;
    setBackend(b);
    setSessionId(null);
    setPending(null);
    if (log.length) setLog((l) => [...l, { role: 'ai', text: `— switched to the ${b === 'ollama' ? 'local Ollama model' : 'Claude'} backend; new conversation —` }]);
  };

  const send = async () => {
    const text = input.trim();
    if ((!text && !image) || busy || pending) return;
    setError(null);
    const img = image;
    if (img) lastImage.current = img;
    setLog((l) => [...l, {
      role: 'user',
      text: text || '📷 (receipt attached)',
      imagePreview: img ? `data:${img.mime};base64,${img.data}` : null,
    }]);
    setInput('');
    setImage(null);
    setBusy(true);
    try {
      const out = await api.post('/api/ai/chat', { session_id: sessionId, backend, text, image: img });
      setSessionId(out.session_id);
      setLog((l) => [...l, { role: 'ai', text: out.reply }]);
      setPending(out.actions?.length ? out.actions : null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const decide = async (approve) => {
    if (!pending || busy) return;
    setError(null);
    setBusy(true);
    try {
      const out = await api.post('/api/ai/execute', { session_id: sessionId, backend, actions: pending, approve });
      // Attach the chat photo to the transaction that was created from it —
      // any approved add_transaction counts while a photo is waiting.
      const receiptTx = (out.executed ?? []).find((e) =>
        e.ok && e.type === 'add_transaction' && e.result?.id);
      if (receiptTx && lastImage.current) {
        const img = lastImage.current;
        lastImage.current = null;
        await api.post(`/api/transactions/${receiptTx.result.id}/receipt`, img).catch(() => {});
      }
      setSessionId(out.session_id ?? sessionId);
      setLog((l) => [...l, { role: 'ai', text: out.reply }]);
      setPending(out.actions?.length ? out.actions : null);
      if ((out.executed ?? []).some((e) => e.ok)) refresh();
    } catch (err) {
      setError(err.message);
      setPending(null); // don't leave the card stuck if the follow-up failed
    } finally {
      setBusy(false);
    }
  };

  const attach = async (file) => {
    if (!file) return;
    try {
      setImage(await compressImage(file));
    } catch (err) {
      setError(err.message);
    }
  };

  if (status && !status.configured) {
    return (
      <div className="card" style={{ maxWidth: 640, margin: '0 auto' }}>
        <h3>🤖 Assistant needs a backend</h3>
        <p>Either of these makes the Assistant tab work:</p>
        <ol style={{ lineHeight: 1.9 }}>
          <li><b>Claude CLI</b> (smart, reads receipts): install Claude Code,
            run <code>claude</code> once in a terminal and sign in.
            <br /><span className="tile-sub">{status.backends?.claude?.detail}</span></li>
          <li><b>Local Ollama</b> (100% offline, no vision): install Ollama and
            run <code>ollama pull llama3.1:8b</code>.
            <br /><span className="tile-sub">{status.backends?.ollama?.detail}</span></li>
        </ol>
        <p className="tile-sub">Then restart this app's server.</p>
      </div>
    );
  }

  return (
    <div className="chat">
      <div className="chat-log">
        {log.length === 0 && (
          <Empty>
            Ask anything about your money — “how am I doing this month?”,
            “where did I overspend?”, “move €50 to Travel” — or attach a
            receipt photo 📷 and I’ll record it (with your approval).
            {status?.backends && (
              <div style={{ marginTop: 8 }}>
                🧠 Claude: sends chat to Anthropic, can read receipts ·
                🏠 Local ({status.backends.ollama.ok ? status.backends.ollama.detail : 'not set up'}):
                nothing leaves this laptop, text only
              </div>
            )}
          </Empty>
        )}
        {log.map((m, i) => (
          <div key={i} className={`bubble ${m.role === 'user' ? 'bubble-user' : 'bubble-ai'}`}>
            {m.imagePreview && (
              <img alt="attached receipt" src={m.imagePreview}
                style={{ maxWidth: 220, maxHeight: 260, borderRadius: 8, display: 'block', marginBottom: m.text ? 6 : 0 }} />
            )}
            {m.text}
          </div>
        ))}

        {pending && (
          <div className="approval-card">
            <div className="card-title">Claude wants to do this — approve?</div>
            {pending.map((a, i) => (
              <div key={i} className="approval-row">
                <b>{ACTION_LABELS[a.type] ?? a.type}:</b> {describeAction(a)}
              </div>
            ))}
            <div className="row-end">
              <button className="btn" onClick={() => decide(false)} disabled={busy}>✕ Reject</button>
              <button className="btn btn-primary" onClick={() => decide(true)} disabled={busy}>✓ Approve & run</button>
            </div>
          </div>
        )}

        {busy && <div className="chat-busy">Claude is thinking… (can take up to a minute)</div>}
        {error && <div className="error-text" style={{ padding: '4px 2px' }}>{error}</div>}
        <div ref={bottomRef} />
      </div>

      <div className="chat-input">
        {status?.backends && (
          <span className="backend-picker" title="AI backend">
            <select value={backend ?? 'claude'} onChange={(e) => switchBackend(e.target.value)}>
              <option value="claude" disabled={!status.backends.claude.ok}>
                🧠 Claude {status.backends.claude.ok ? '' : '(not set up)'}
              </option>
              <option value="ollama" disabled={!status.backends.ollama.ok}>
                🏠 Local {status.backends.ollama.ok ? '' : '(not set up)'}
              </option>
            </select>
          </span>
        )}
        {image && (
          <span className="tag" style={{ alignSelf: 'center' }}>
            📷 {image.filename}{' '}
            <button className="icon-btn" style={{ padding: 0 }} onClick={() => setImage(null)}>✕</button>
          </span>
        )}
        <input
          type="file" accept="image/*" hidden ref={fileRef}
          onChange={(e) => { attach(e.target.files[0]); e.target.value = ''; }}
        />
        <button className="btn" title="Attach a receipt photo" onClick={() => fileRef.current?.click()}>📷</button>
        <input
          className="chat-text"
          value={input}
          placeholder={pending ? 'Answer the approval card above first…' : 'Ask about your money, or describe what to record…'}
          disabled={Boolean(pending)}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
        />
        <button className="btn btn-primary" onClick={send} disabled={busy || Boolean(pending)}>Send</button>
        {log.length > 0 && (
          <button className="btn" title="Start a new conversation"
            onClick={() => { setLog([]); setPending(null); setError(null); setSessionId(null); lastImage.current = null; }}>
            ⟲
          </button>
        )}
      </div>
    </div>
  );
}
