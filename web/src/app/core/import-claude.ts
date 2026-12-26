import { ImportRow } from '../models';
import { groupTitle } from './import-groups';

/** A statement text Claude can be asked about, and the preview rows that carry it. */
export interface ClaudeText {
  text: string;
  keys: number[];
  /** Whether it is sent; the user can change it. */
  on: boolean;
}

/** The server takes this many texts per request (ImportSuggester.MaxTitles). */
export const CLAUDE_BATCH = 40;

/** Payments that often name a private person, so they start unticked. */
const MAY_NAME_A_PERSON = /swish|överf|overf|betalning till|insättning/i;

/** The text as it is sent: no purchase date, and no account, card or phone numbers. */
export function textForClaude(title: string): string {
  return groupTitle(groupTitle(title).replace(/\+?\d(?:[ -]?\d){4,}/g, ' '));
}

/** The distinct texts of rows nothing has categorised yet: no saved rule, suggestion or choice. */
export function textsForClaude(rows: readonly ImportRow[]): ClaudeText[] {
  const map = new Map<string, ClaudeText>();
  for (const r of rows) {
    if (!r.ok || r.origin) continue;
    const text = textForClaude(r.title);
    if (!/\p{L}{2}/u.test(text)) continue;
    const found = map.get(text.toLowerCase());
    if (found) found.keys.push(r.key);
    else map.set(text.toLowerCase(), { text, keys: [r.key], on: !MAY_NAME_A_PERSON.test(r.title) });
  }
  return [...map.values()];
}
