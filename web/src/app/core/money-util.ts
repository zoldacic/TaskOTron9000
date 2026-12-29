// Faithful port of the prototype's money formatters (Tasks.dc.html:619-620).
// Uses the U+2212 minus sign for negatives, like the prototype.

export function fmtMoney(n: number): string {
  return (n < 0 ? '−' : '+') +
    Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function fmtAbs(n: number): string {
  return Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** An amount on the budget page: spending without a sign, income with a plus. Nets use fmtWhole, as they can go either way. */
export function fmtPlan(n: number): string {
  const s = fmtWhole(n);
  return Math.round(n) > 0 ? s : s.replace(/^[+\-−]/, '');
}

/** Money in whole kronor, for budgets: a plan isn't exact to the öre. */
export function fmtWhole(n: number): string {
  const r = Math.round(Math.abs(n));
  return fmtMoney(n < 0 && r > 0 ? -r : r).replace(/\.00$/, '');
}
