// Bills that don't come every month. A monthly mean gets them wrong twice: too low in the month they
// arrive, too high in the others. Found per category, as that is what a budget's lines are.

import { BudgetItem, Todo } from '../models';
import { BudgetLine, BudgetMonthRange, budgetEnd, roundForPlan } from './budget-util';
import { parseISO, toISO } from './date-util';

export interface BudgetBill {
  mainId: string | null;
  subId: string | null;
  /** due: comes in the period. later: comes regularly, but not in it. lastYear: paid in the same
   *  period a year ago, without enough history to say that it comes back. */
  kind: 'due' | 'later' | 'lastYear';
  every: number; // months between the payments; 12 for lastYear
  date: string; // when it is next expected, or was paid a year ago
  amount: number; // unsigned: what it comes to in the period, or next time for 'later'
  perMonth: number; // unsigned: to set aside each month
}

const DAY = 86_400_000;
const MONTH_DAYS = 30.44;
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

/** The same day n months on, or the last of a shorter month. */
export function addMonths(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return toISO(new Date(y, m - 1 + n, Math.min(d, new Date(y, m + n, 0).getDate())));
}

interface Payment { date: string; amount: number }

/** Payments close together are one: a bill can be split, or have a fee drawn a few days later. */
function payments(todos: readonly Todo[]): Payment[] {
  const res: (Payment & { last: string })[] = [];
  for (const t of [...todos].sort((a, b) => a.due!.localeCompare(b.due!))) {
    const p = res.at(-1);
    if (p && days(p.last, t.due!) <= 10) { p.amount -= t.amount!; p.last = t.due!; }
    else res.push({ date: t.due!, last: t.due!, amount: -t.amount! });
  }
  return res;
}

/** Months between the payments when they come at even intervals of two months or more and are of similar size; else null. */
function interval(p: readonly Payment[]): number | null {
  const gaps = p.slice(1).map((x, i) => days(p[i].date, x.date));
  if (!gaps.length) return null;
  const every = Math.round([...gaps].sort((a, b) => a - b)[gaps.length >> 1] / MONTH_DAYS);
  // Two payments are enough only when they are a year apart.
  if (every < 2 || (gaps.length === 1 && every !== 12)) return null;
  if (gaps.some((g) => Math.abs(g - every * MONTH_DAYS) > 20)) return null;
  const sizes = p.map((x) => x.amount).sort((a, b) => a - b);
  const mid = sizes[sizes.length >> 1];
  return sizes[0] >= mid * 0.6 && sizes.at(-1)! <= mid * 1.6 ? every : null;
}

/** The irregular bills that matter to a period, from what has been paid up to today. */
export function findBills(todos: readonly Todo[], period: BudgetMonthRange, today: string): BudgetBill[] {
  const { from, to } = period;
  if (!from || !to) return [];
  const groups = new Map<string, Todo[]>();
  for (const t of todos) {
    // Only what was paid before the period: what is in it already is what we are trying to foresee.
    if (!t.due || !t.amount || t.amount > 0 || t.due > today || t.due >= from) continue;
    const key = categoryKey(t.mainId, t.catIds[0] ?? null);
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const res: BudgetBill[] = [];
  for (const own of groups.values()) {
    const cat = { mainId: own[0].mainId || null, subId: own[0].catIds[0] ?? null };
    const paid = payments(own);
    const last = paid.at(-1)!;
    // Many small purchases in a row look like one payment, but aren't a bill.
    const every = own.length <= paid.length * 2 ? interval(paid) : null;
    if (every) {
      if (addMonths(last.date, 2 * every) < today) continue; // it has stopped coming
      let n = 1;
      while (addMonths(last.date, n * every) < from) n++;
      const next = addMonths(last.date, n * every);
      let times = 0;
      while (addMonths(last.date, (n + times) * every) <= to) times++;
      res.push({ ...cat, kind: times ? 'due' : 'later', every, date: next, amount: last.amount * Math.max(1, times), perMonth: last.amount / every });
    } else if (own.length <= 4) {
      const [a, b] = [addMonths(from, -12), addMonths(to, -12)];
      const then = paid.filter((p) => p.date >= a && p.date <= b);
      const amount = then.reduce((s, p) => s + p.amount, 0);
      if (amount >= 500) res.push({ ...cat, kind: 'lastYear', every: 12, date: then[0].date, amount, perMonth: amount / 12 });
    }
  }
  return res;
}

export const categoryKey = (mainId: string | null, subId: string | null) => `${mainId ?? ''}|${subId ?? ''}`;

/**
 * Puts the bills into the suggested lines: one that comes in the period is planned in full, one that
 * doesn't is left out (ticking it plans a month's share), one from a year ago is only offered.
 * Lines changed by hand keep the change. A category planned in another way is left alone.
 */
export function applyBills(lines: readonly BudgetLine[], bills: readonly BudgetBill[], before: readonly BudgetLine[] = []): BudgetLine[] {
  const res = [...lines];
  for (const bill of bills) {
    const key = categoryKey(bill.mainId, bill.subId);
    const taken = res.filter((l) => categoryKey(l.mainId, l.subId) === key && !l.income);
    const at = res.findIndex((l) => l.key === key && !l.income);
    if (taken.length > 1 || (taken.length && at < 0)) continue;
    const plan = { amountStr: String(roundForPlan(bill.kind === 'later' ? bill.perMonth : bill.amount)), on: bill.kind === 'due', bill };
    if (at >= 0) {
      res[at] = res[at].edited ? { ...res[at], bill } : { ...res[at], ...plan };
    } else {
      const old = before.find((l) => l.key === key && !l.income && l.edited);
      res.push(old ? { ...old, bill } : { key, mainId: bill.mainId, subId: bill.subId, income: false, mean: 0, edited: false, ...plan });
    }
  }
  return res;
}

/**
 * A budget's items as lines for the next one, with what each came to. `actual` is null for items
 * that share a category, as nothing says which of them a payment was for.
 */
export function copyLines(items: readonly BudgetItem[], todos: readonly Todo[], period: BudgetMonthRange): BudgetLine[] {
  const own = (i: BudgetItem) => categoryKey(i.mainId, i.catIds[0] ?? null);
  const inPeriod = todos.filter((t) => t.amount !== null && t.due && t.due >= period.from && t.due <= period.to);
  const plannedSubs = new Set(items.map((i) => i.catIds[0]).filter(Boolean));
  return items.map((item): BudgetLine => {
    const subId = item.catIds[0] ?? null;
    const alone = !items.some((o) => o !== item && own(o) === own(item));
    // A sub planned under several mains is told apart by them; an item on a whole main covers the
    // subs that have no item of their own.
    const shared = items.some((o) => o.mainId !== item.mainId && o.catIds[0] === subId);
    const spent = inPeriod.filter((t) => (subId ? t.catIds[0] === subId && (!shared || (t.mainId || null) === item.mainId)
      : (t.mainId || null) === item.mainId && !plannedSubs.has(t.catIds[0])));
    return {
      // Only a plain line can be taken over by a bill; see applyBills.
      key: alone && item.quantity === null && item.catIds.length < 2 ? own(item) : 'item:' + item.id,
      mainId: item.mainId, subId, income: item.amount > 0, mean: 0, amountStr: String(Math.abs(item.amount)), on: true, edited: false,
      item, actual: alone ? spent.reduce((s, t) => s + t.amount!, 0) : null,
    };
  });
}

/** The period right after this one, as long. */
export function nextPeriod(period: BudgetMonthRange, length: number): BudgetMonthRange {
  const d = parseISO(period.to);
  const from = toISO(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
  return { from, to: budgetEnd(from, length) };
}

/** "Dec 26" → "Jan 27": moves the month and year in a budget's name along; other names stay as they are. */
export function nextName(name: string, from: string, next: string): string {
  const word = (iso: string, locale: string, month: 'long' | 'short') =>
    new Intl.DateTimeFormat(locale, { month }).format(parseISO(iso)).replace('.', '');
  let res = name;
  find: for (const month of ['long', 'short'] as const) {
    for (const locale of ['sv-SE', 'en-US']) {
      const at = new RegExp(`(?<!\\p{L})${word(from, locale, month)}(?!\\p{L})`, 'iu').exec(name);
      if (!at) continue;
      const w = word(next, locale, month);
      const as = at[0] === at[0].toUpperCase() ? w.toUpperCase() : at[0][0] === at[0][0].toUpperCase() ? w[0].toUpperCase() + w.slice(1) : w.toLowerCase();
      res = name.slice(0, at.index) + as + name.slice(at.index + at[0].length);
      break find;
    }
  }
  const [y, ny] = [from.slice(0, 4), next.slice(0, 4)];
  return res.replace(new RegExp(`(?<!\\d)${y}(?!\\d)`), ny).replace(new RegExp(`(?<!\\d)${y.slice(2)}(?!\\d)`), ny.slice(2));
}
