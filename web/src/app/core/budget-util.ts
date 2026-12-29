// Pure helpers for budget items. The quantity x unit price rule mirrors the server's
// BudgetEndpoints.ResolveAmount — the server has the final word, this keeps the dialog's
// live preview honest in the meantime.

import type { BudgetBill } from './budget-bills';
import { BudgetBaseline, BudgetCompareRow, BudgetItem, BudgetItemWrite, Todo } from '../models';
import { toISO } from './date-util';

/** A suggested amount (unsigned) as someone would plan it: to the nearest 100, and at least 100 so no line becomes nothing. */
export function roundForPlan(n: number): number {
  return Math.max(100, Math.round(n / 100) * 100);
}

/** One suggested line in the budget dialog. The amount is typed without a sign: `income` says which. */
export interface BudgetLine {
  key: string;
  mainId: string | null;
  subId: string | null;
  income: boolean;
  mean: number; // signed, what the chosen months come to
  amountStr: string;
  on: boolean; // goes into the budget
  edited: boolean; // changed by hand, so new months don't overwrite it
  bill?: BudgetBill; // a bill that doesn't come every month
  item?: BudgetItem; // copied from this item of the budget before
  actual?: number | null; // what that item came to; null when it can't be told
}

/** A period, ISO yyyy-MM-dd, both days included. */
export interface BudgetMonthRange { from: string; to: string }

/** New budgets run from the 3rd: bills due at the end of a month may be drawn on the 1st or 2nd of the next. */
export const BUDGET_START_DAY = 3;

/**
 * The yyyy-MM budget month a date falls in, when months start on `startDay` instead of the 1st: from
 * the 3rd, 2026-11 is 3 November to 2 December. Mirrors the server's BudgetMonth.
 */
export function budgetMonthOf(iso: string, startDay: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const start = Math.min(startDay, new Date(y, m, 0).getDate());
  return d >= start ? iso.slice(0, 7) : toISO(new Date(y, m - 2, 1)).slice(0, 7);
}

/** The longest budget the dialog offers, in months. */
export const BUDGET_MAX_MONTHS = 36;

/** Last day of a budget of this many months from its start; '' without a start. Mirrors the server's BudgetMonth. */
export function budgetEnd(from: string, length: number): string {
  if (!from) return '';
  const [y, m, d] = from.split('-').map(Number);
  const days = new Date(y, m - 1 + length + 1, 0).getDate();
  return toISO(new Date(y, m - 1 + length, Math.min(d, days) - 1));
}

/** The number of months closest to a period; older budgets could end on any day. */
export function budgetLength(from: string, to: string): number {
  const off = (n: number) => Math.abs(Date.parse(budgetEnd(from, n)) - Date.parse(to));
  let n = 1;
  while (n < BUDGET_MAX_MONTHS && off(n + 1) < off(n)) n++;
  return n;
}

/** Budget months up to and including today's that have money in them, newest first. */
export function moneyMonths(todos: readonly Todo[], today: string, startDay: number): { month: string; count: number }[] {
  const thisMonth = budgetMonthOf(today, startDay);
  const counts = new Map<string, number>();
  for (const t of todos) {
    const m = t.amount !== null && t.due ? budgetMonthOf(t.due, startDay) : null;
    if (m && m <= thisMonth) counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  return [...counts].map(([month, count]) => ({ month, count })).sort((a, b) => b.month.localeCompare(a.month));
}

/** The suggestion as editable lines, largest first; lines already changed by hand keep the change. */
export function toBudgetLines(baseline: BudgetBaseline, before: readonly BudgetLine[]): BudgetLine[] {
  return baseline.lines
    .map((l): BudgetLine => {
      const key = `${l.mainId ?? ''}|${l.subId ?? ''}`;
      const income = l.amount > 0;
      const old = before.find((b) => b.key === key && b.income === income && b.edited);
      return {
        key, mainId: l.mainId, subId: l.subId, income, mean: l.amount,
        amountStr: old?.amountStr ?? String(roundForPlan(Math.abs(l.amount))), on: old?.on ?? true, edited: !!old,
      };
    })
    .sort((a, b) => Math.abs(b.mean) - Math.abs(a.mean));
}

/** A line's signed amount; null when what is typed isn't a number. */
export function lineAmount(l: BudgetLine): number | null {
  const n = parseNum(l.amountStr);
  return n === null ? null : round2(l.income ? Math.abs(n) : -Math.abs(n));
}

/** The lines that go into the budget. Zero is kept: planning to spend nothing is a plan. */
export function linesToItems(lines: readonly BudgetLine[], title: (l: BudgetLine) => string): BudgetItemWrite[] {
  return lines.filter((l) => l.on && lineAmount(l) !== null).map((l) => {
    // A copied item keeps its quantity and price for as long as its amount is what they come to.
    const priced = l.item && lineAmount(l) === l.item.amount ? l.item : null;
    return {
      title: title(l), amount: lineAmount(l)! + 0, quantity: priced?.quantity ?? null, unitPrice: priced?.unitPrice ?? null,
      mainId: l.mainId, catIds: l.item ? [...l.item.catIds] : l.subId ? [l.subId] : [], note: l.item?.note ?? null,
    };
  });
}

/** Parse a free-typed amount field; blank or unparseable → null. */
export function parseNum(s: string): number | null {
  // As typed in Sweden: 1 234,50, and a real minus sign.
  const t = s.replace(/\s/g, '').replace(',', '.').replace('−', '-');
  if (t === '') return null;
  const n = parseFloat(t);
  return Number.isNaN(n) ? null : n;
}

/**
 * Round to 2 decimals, half away from zero — the server's MidpointRounding.AwayFromZero,
 * not JS's Math.round (which breaks ties toward +∞ and would turn -0.125 into -0.12).
 *
 * Exact parity is only possible where the midpoint survives binary floating point: the
 * server computes in `decimal`, so a half-cent product like 2.5 x 19.99 lands a cent apart
 * (the double is already 49.974999…). The server's value is the one that is stored, and the
 * item is re-read after every save, so the difference cannot outlive the dialog.
 */
export function round2(n: number): number {
  return (n < 0 ? -1 : 1) * Math.round(Math.abs(n) * 100) / 100;
}

/**
 * The amount an item will be saved with: quantity x unit price when both are given
 * (the unit price carries the sign), otherwise the typed amount. null = not yet valid.
 */
export function itemAmount(qtyStr: string, priceStr: string, amountStr: string): number | null {
  const qty = parseNum(qtyStr);
  const price = parseNum(priceStr);
  if (qty !== null && price !== null) return round2(qty * price);
  return parseNum(amountStr);
}

/** Signed sum of a budget's items: negative = net planned spend. */
export function plannedTotal(items: readonly BudgetItem[]): number {
  return round2(items.reduce((sum, i) => sum + i.amount, 0));
}

/** Planned spend only (the negative lines), as a negative number. */
export function plannedOut(items: readonly BudgetItem[]): number {
  return round2(items.filter((i) => i.amount < 0).reduce((sum, i) => sum + i.amount, 0));
}

/** Planned income only (the positive lines). */
export function plannedIn(items: readonly BudgetItem[]): number {
  return round2(items.filter((i) => i.amount > 0).reduce((sum, i) => sum + i.amount, 0));
}

/** Lines under their main category, mains and subs in the app's own order; uncategorized last. */
export function groupByMain<T extends { mainId: string | null; subId: string | null }>(
  lines: readonly T[], mains: readonly { id: string }[], subs: readonly { id: string }[],
): { mainId: string | null; lines: T[] }[] {
  const at = new Map(subs.map((s, i) => [s.id, i]));
  const known = new Set(mains.map((m) => m.id));
  const order = (l: T) => (l.subId === null ? -1 : at.get(l.subId) ?? subs.length);
  return [...mains.map((m) => m.id), null].map((mainId) => ({
    mainId,
    lines: lines.filter((l) => (l.mainId !== null && known.has(l.mainId) ? l.mainId : null) === mainId)
      .sort((a, b) => order(a) - order(b)),
  })).filter((g) => g.lines.length);
}

/** One planned amount that the budget's months would now make different. */
export interface RecalcRow {
  id: number;
  title: string;
  mainId: string | null;
  subId: string | null;
  old: number;
  now: number;
  on: boolean;
}

/**
 * What the items' amounts would be from the baseline, rounded as when a budget is filled. Items it
 * can't speak for keep their amount: priced by quantity, several subs, sharing a category with
 * another item, or without money in those months. A bill that comes in the period counts in full.
 */
export function recalcItems(items: readonly BudgetItem[], baseline: BudgetBaseline, bills: readonly BudgetBill[] = []): { rows: RecalcRow[]; kept: number } {
  const key = (mainId: string | null, subId: string | null) => `${mainId ?? ''}|${subId ?? ''}`;
  const own = (i: BudgetItem) => key(i.mainId, i.catIds[0] ?? null);
  const rows: RecalcRow[] = [];
  let kept = 0;
  for (const i of items) {
    const bill = bills.find((b) => b.kind === 'due' && key(b.mainId, b.subId) === own(i));
    const line = bill ? { amount: -bill.amount } : baseline.lines.find((l) => key(l.mainId, l.subId) === own(i));
    if (!line || i.quantity !== null || i.catIds.length > 1 || items.some((o) => o !== i && own(o) === own(i))) { kept++; continue; }
    const now = Math.sign(line.amount) * roundForPlan(Math.abs(line.amount));
    if (now !== i.amount) rows.push({ id: i.id, title: i.title, mainId: i.mainId, subId: i.catIds[0] ?? null, old: i.amount, now, on: true });
  }
  return { rows, kept };
}

/** How a comparison row is drawn as a bar. Lengths are parts (0-1) of the whole track. */
export interface BudgetProgress {
  percent: number; // actual as a share of the plan
  fill: number;
  over: number; // spending past the plan, after the fill
  mark: number | null; // where it would be today; null unless the period is running
  state: 'ok' | 'fast' | 'over' | 'income';
}

/**
 * The track is the plan, or all of the actual once that is larger. Null when nothing is planned:
 * there is no whole to be a part of. Money in the other direction than planned counts as none.
 */
export function budgetProgress(r: Pick<BudgetCompareRow, 'planned' | 'actual' | 'diff' | 'expected' | 'paceDiff'>): BudgetProgress | null {
  if (r.planned === 0) return null;
  const used = Math.max(0, r.actual / r.planned);
  const track = Math.max(1, used);
  const income = r.planned > 0;
  const over = !income && Math.round(r.diff) < 0;
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  return {
    percent: Math.round(used * 100),
    fill: income ? clamp(used) : Math.min(1, used) / track,
    over: over ? (track - 1) / track : 0,
    mark: r.expected === null ? null : clamp(r.expected / r.planned / track),
    state: income ? 'income' : over ? 'over' : r.paceDiff !== null && Math.round(r.paceDiff) < 0 ? 'fast' : 'ok',
  };
}
