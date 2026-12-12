import { TitleDefault } from '../models';

/**
 * Matching saved categories ("Remember" rules) on the client, mirroring the server's
 * ImportParser: a rule applies when its text occurs in the title and, if it is limited to an
 * amount, the amount is exactly that. The longest text wins; for the same text, the rule
 * limited to this amount beats the one for any amount.
 */

/** Two amounts are the same to the cent (null only equals null). */
export function sameAmount(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  return Math.round(a * 100) === Math.round(b * 100);
}

/** Whether the rule applies to a row or task with this title and amount. */
export function ruleApplies(rule: TitleDefault, title: string, amount: number | null | undefined): boolean {
  if (!rule.normalizedTitle || !title.trim().toLowerCase().includes(rule.normalizedTitle)) return false;
  return rule.amount == null || sameAmount(rule.amount, amount);
}

/** The rule that would fill this title and amount, or null. */
export function bestRule(rules: readonly TitleDefault[], title: string, amount: number | null | undefined): TitleDefault | null {
  return rules
    .filter((r) => ruleApplies(r, title, amount))
    .sort((a, b) => b.normalizedTitle.length - a.normalizedTitle.length || Number(b.amount != null) - Number(a.amount != null))[0] ?? null;
}

/** Identity of a rule: its text plus the amount it is limited to. */
export function ruleKey(rule: Pick<TitleDefault, 'normalizedTitle' | 'amount'>): string {
  return `${rule.normalizedTitle}|${rule.amount == null ? '' : rule.amount.toFixed(2)}`;
}

/** "-2500", "−2 500,50", "+109.5" -> number; empty -> null; anything else -> NaN. */
export function parseRuleAmount(s: string): number | null {
  const t = s.trim().replace(/[\s\u00a0\u202f]/g, '').replace('−', '-').replace(',', '.');
  if (t === '') return null;
  return /^[+-]?\d+(\.\d{1,2})?$/.test(t) ? Number(t) : NaN;
}
