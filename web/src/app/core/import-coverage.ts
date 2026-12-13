import { ImportRow, Todo } from '../models';
import { addDays, parseISO, toISO } from './date-util';

/**
 * How far an account's statements have been imported, and whether a new file leaves a hole.
 * Presentation-only, derived from the tasks the client already holds.
 */

/** Gaps shorter than this are normal quiet spells, not a missing statement. */
export const GAP_DAYS = 14;

/** The latest transaction date imported to this bank account (null = tasks with no account). */
export function lastImportedDate(todos: readonly Todo[], accountId: string | null): string | null {
  let last: string | null = null;
  for (const t of todos) {
    if (t.dateKind !== 'transaction' || !t.due || (t.bankAccountId ?? null) !== accountId) continue;
    if (last === null || t.due > last) last = t.due;
  }
  return last;
}

/** First and last date among the preview rows. */
export function rowsCoverage(rows: readonly ImportRow[]): { from: string; to: string } | null {
  const dates = rows.filter((r) => r.ok && r.date).map((r) => r.date!).sort();
  return dates.length ? { from: dates[0], to: dates[dates.length - 1] } : null;
}

/**
 * The days missing between what's imported and where the new file starts, when that's more
 * than GAP_DAYS — e.g. imported up to 31 July, file starts 1 September: 1 Aug – 31 Aug missing.
 */
export function importGap(last: string | null, rows: readonly ImportRow[]): { from: string; to: string } | null {
  const cov = rowsCoverage(rows);
  if (!last || !cov) return null;
  const days = Math.round((parseISO(cov.from).getTime() - parseISO(last).getTime()) / 86_400_000);
  if (days <= GAP_DAYS) return null;
  return { from: toISO(addDays(parseISO(last), 1)), to: toISO(addDays(parseISO(cov.from), -1)) };
}
