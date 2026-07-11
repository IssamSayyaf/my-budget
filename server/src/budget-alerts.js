// Budget alerts: after money leaves a wallet, warn (once per wallet per
// month per level, via the budget_alerts table's UNIQUE + INSERT OR IGNORE)
// when a wallet is nearly used up or overspent. Delivery is a callback so
// this module needs no knowledge of Telegram — telegram.js registers its
// sendToOwner here; without a registered notifier alerts are still recorded
// but silent.
import db from './db.js';
import { walletSummaries, currentMonth, r2 } from './compute.js';

const NEAR_AT = 0.8; // 'near' fires at 80% of the month's available money

let notify = null;
export function onBudgetAlert(fn) { notify = fn; }

export function checkBudgetAlerts() {
  try {
    const month = currentMonth();
    const ins = db.prepare(
      'INSERT OR IGNORE INTO budget_alerts (wallet_id, month, level) VALUES (?, ?, ?)'
    );
    for (const w of walletSummaries(month)) {
      const available = r2(w.rollover + w.funded);
      let level = null, msg = null;
      if (w.remaining < 0) {
        level = 'over';
        msg = `🔴 ${w.icon} ${w.name} is overspent by €${r2(-w.remaining)} this month.`;
      } else if (available > 0 && w.spent >= NEAR_AT * available) {
        level = 'near';
        msg = `⚠️ ${w.icon} ${w.name}: ${Math.round((w.spent / available) * 100)}% used — €${w.remaining} left this month.`;
      }
      if (level && ins.run(w.id, month, level).changes && notify) notify(msg);
    }
  } catch (err) {
    console.error('budget alerts:', err.message);
  }
}
