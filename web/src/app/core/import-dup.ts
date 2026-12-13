/**
 * Spots import preview rows that would re-create a task already saved.
 *
 * Presentation-only (like the smart lists): the client already holds every task,
 * so the warning is derived here rather than asked of the server.
 */

import { ImportRow, Todo } from '../models';

/**
 * Identity used to compare a row with a saved task: title + amount + date.
 * Titles are compared case-insensitively with collapsed whitespace, amounts to
 * the cent, dates as their ISO strings.
 */
/** How much of a title SEB's PDF statement keeps. */
const TITLE_CHARS = 12;

export function dupSignature(title: string, amount: number | null, date: string | null): string {
  // Only the first 12 characters count: SEB's PDF statement cuts the text there (and collapses
  // double spaces), so "APOTEKET AVI/26-01-06" from the CSV and "Apoteket Avi" from the PDF
  // are the same transaction.
  const t = title.trim().toLowerCase().slice(0, TITLE_CHARS).replace(/\s+/g, ' ').trim();
  return `${t}|${amount == null ? '' : amount.toFixed(2)}|${date ?? ''}`;
}

/**
 * Keys of the preview rows a saved task already covers (same title, amount and date). Counted
 * one to one: two identical parking fees on one day with only one saved means one duplicate and
 * one new row, so a real second transaction isn't mistaken for a copy. Earlier rows are matched first.
 */
export function duplicateRowKeys(rows: readonly ImportRow[], todos: readonly Todo[]): Set<number> {
  const saved = new Map<string, number>();
  for (const t of todos) {
    const sig = dupSignature(t.title, t.amount, t.due);
    saved.set(sig, (saved.get(sig) ?? 0) + 1);
  }
  const keys = new Set<number>();
  for (const r of rows) {
    const sig = dupSignature(r.title, r.amount, r.date);
    const left = saved.get(sig) ?? 0;
    if (left > 0) { keys.add(r.key); saved.set(sig, left - 1); }
  }
  return keys;
}

/**
 * Keys of the preview rows that repeat an earlier row of the same preview — same title, amount
 * and date. Happens when two overlapping statement files are loaded into one import; the first
 * occurrence is left unflagged, so importing it still brings the transaction in once.
 */
export function repeatedRowKeys(rows: readonly ImportRow[]): Set<number> {
  const seen = new Set<string>();
  const keys = new Set<number>();
  for (const r of rows) {
    const sig = dupSignature(r.title, r.amount, r.date);
    if (seen.has(sig)) keys.add(r.key);
    else seen.add(sig);
  }
  return keys;
}
