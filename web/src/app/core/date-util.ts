// Faithful port of the prototype's date helpers (Tasks.dc.html:611-636).
// Change from prototype: "now" is the real current day, not the fixed 2026-07-17.
// Labels are locale-aware: month/weekday names come from Intl, Today/Tomorrow from the dict.

import { Lang } from './i18n/types';
import { en, TranslationKey } from './i18n/en';
import { sv } from './i18n/sv';

const DICT: Record<Lang, Record<TranslationKey, string>> = { en, sv };
const localeOf = (lang: Lang) => (lang === 'sv' ? 'sv-SE' : 'en-US');
const monthDay = (d: Date, lang: Lang) =>
  new Intl.DateTimeFormat(localeOf(lang), { month: 'short', day: 'numeric' }).format(d);
const weekday = (d: Date, lang: Lang) =>
  new Intl.DateTimeFormat(localeOf(lang), { weekday: 'long' }).format(d);

/** A day as "Nov 3". */
export const fmtDay = (d: Date, lang: Lang): string => monthDay(d, lang);

/** A yyyy-MM month as "Nov 2026". */
export const fmtMonth = (month: string, lang: Lang): string =>
  new Intl.DateTimeFormat(localeOf(lang), { month: 'short', year: 'numeric' }).format(parseISO(month + '-01'));

/** Local midnight of today. */
export function startOfToday(): Date {
  const n = new Date();
  return new Date(n.getFullYear(), n.getMonth(), n.getDate());
}

export function parseISO(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function toISO(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function diffDays(iso: string): number {
  return Math.round((parseISO(iso).getTime() - startOfToday().getTime()) / 86400000);
}

export function dueLabel(iso: string, lang: Lang = 'en'): string {
  const n = diffDays(iso), d = parseISO(iso);
  if (n < 0) return monthDay(d, lang);
  if (n === 0) return DICT[lang]['date.today'];
  if (n === 1) return DICT[lang]['date.tomorrow'];
  if (n <= 6) return weekday(d, lang);
  return monthDay(d, lang);
}

/**
 * A day an occurrence was due, for ticking it off afterwards: Today, Yesterday, then
 * "Wed, Dec 16". A day ahead (ticked early) reads as dueLabel.
 */
export function pastDayLabel(iso: string, lang: Lang = 'en'): string {
  const n = diffDays(iso);
  if (n >= 0) return dueLabel(iso, lang);
  if (n === -1) return DICT[lang]['date.yesterday'];
  return new Intl.DateTimeFormat(localeOf(lang), { weekday: 'short', month: 'short', day: 'numeric' }).format(parseISO(iso));
}

export type DueTone = 'muted' | 'over' | 'today';

export function dueTone(iso: string, done: boolean): DueTone {
  if (done) return 'muted';
  const n = diffDays(iso);
  if (n < 0) return 'over';
  if (n === 0) return 'today';
  return 'muted';
}

/**
 * A date typed by hand -> ISO yyyy-MM-dd, or null when it isn't a real date. Accepts
 * "2026-12-13", "2026-1-5", "20261213" and "2026/12/13" / "2026.12.13".
 */
export function parseTypedDate(s: string): string | null {
  const t = s.trim();
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(t) ?? /^(\d{4})(\d{2})(\d{2})$/.exec(t);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(y, mo - 1, d);
  if (date.getFullYear() !== y || date.getMonth() !== mo - 1 || date.getDate() !== d) return null;
  return toISO(date);
}
