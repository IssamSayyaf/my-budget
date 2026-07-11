// Change the symbol here if you don't budget in euros.
export const CURRENCY = '€';

/** 1234.5 -> "€1,234.50" — always exactly 2 decimals on screen. */
export function fmt(n) {
  const v = Number(n) || 0;
  const s = Math.abs(v).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${v < 0 ? '-' : ''}${CURRENCY}${s}`;
}

/** Signed variant for gains: +€120.00 / -€30.00 */
export function fmtSigned(n) {
  const v = Number(n) || 0;
  return (v > 0 ? '+' : '') + fmt(v);
}

/** '2026-08' -> 'Aug 2026' */
export function fmtMonth(m) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-US', {
    month: 'short', year: 'numeric', timeZone: 'UTC',
  });
}

/** '2026-08' -> 'Aug' (chart axis ticks) */
export function fmtMonthShort(m) {
  const [y, mo] = m.split('-').map(Number);
  return new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString('en-US', {
    month: 'short', timeZone: 'UTC',
  });
}

export function today() {
  return new Date().toISOString().slice(0, 10);
}

export function currentMonth() {
  return new Date().toISOString().slice(0, 7);
}
