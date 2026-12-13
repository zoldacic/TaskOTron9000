import { TitleAlias } from '../models';
import { groupTitle } from './import-groups';

/**
 * Readable names for bank texts ("46730396076" → "Mamma"). Display only: the task keeps the
 * bank's text. An alias applies when its text occurs in the title (case-insensitive), or, when
 * it is a phone number, when the title holds the same number however it is written: SEB writes
 * Swish numbers as "46730396076", a person types "073-039 60 76". The longest match wins.
 */

/** Phone-number-looking runs in a text: digits, optionally with + spaces - ( ). */
const PHONE_RUN = /\+?\(?\d[\d\s\-()]{4,}\d/g;

/** A number written as a Swedish phone number, as digits with country code ("46730396076"); null if it isn't one. */
export function phoneKey(s: string): string | null {
  const t = s.trim();
  if (!/^\+?[\d\s\-()]+$/.test(t)) return null;
  if (/^\d{2,4}-\d{2}-\d{2}$/.test(t)) return null; // a date, not a number to call
  let d = t.replace(/\D/g, '');
  if (d.length < 9) return null; // shorter runs are dates, loan or reference numbers
  if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('0')) d = '46' + d.slice(1);
  return d;
}

/** The phone numbers in a title, normalised like `phoneKey`. */
export function phonesIn(title: string): string[] {
  return (title.match(PHONE_RUN) ?? []).map((m) => phoneKey(m)).filter((k): k is string => k !== null);
}

/** Does this alias apply to the title? */
export function aliasApplies(a: TitleAlias, title: string): boolean {
  const phone = phoneKey(a.match);
  if (phone) return phonesIn(title).includes(phone);
  const m = a.match.trim().toLowerCase();
  return m !== '' && title.toLowerCase().includes(m);
}

/** The alias for a title (longest matching text wins), or null. */
export function findAlias(aliases: readonly TitleAlias[], title: string): TitleAlias | null {
  let best: TitleAlias | null = null;
  for (const a of aliases) {
    if (aliasApplies(a, title) && (!best || a.match.trim().length > best.match.trim().length)) best = a;
  }
  return best;
}

/** What to suggest naming for a title: its phone number if it has one, else its text without a purchase date. */
export function aliasSuggestion(title: string): string {
  const run = (title.match(PHONE_RUN) ?? []).find((m) => phoneKey(m));
  return run ? run.trim() : groupTitle(title);
}
