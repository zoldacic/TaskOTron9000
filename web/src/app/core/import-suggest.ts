/**
 * Category suggestions for bank-import rows, learned from tasks already saved.
 *
 * A saved title default only fills a row when its exact text occurs in the title, but card
 * transactions vary: "MAXI ICA STO/26-06-29", "LÅN 40508724", "WILLYS BASTA" vs "WILLYS SKELL".
 * This reduces a title to its merchant words and looks for earlier transactions of the same
 * merchant, so a new row can start with the categories the user gave those.
 *
 * Presentation-only, like duplicate detection: the client already holds every task.
 */

import { Todo } from '../models';

/** The categories suggested for a row, and how many earlier tasks they come from. */
export interface ImportSuggestion {
  mainId: string;
  catIds: string[];
  /** Earlier tasks that had exactly these categories. */
  count: number;
  /** One of those tasks' titles, to show where the suggestion came from. */
  example: string;
}

/**
 * The merchant words of a transaction title: lowercased, without the trailing card date
 * ("/26-06-29"), digits ("LÅN 40508724", "HOTELCOM7207") and punctuation, and without
 * one-letter words ("K*COOP.SE" → "coop se").
 */
export function merchantWords(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/\/\s*\d{2}-\d{2}-\d{2}\s*$/, ' ')
    .replace(/\d+/g, ' ')
    .replace(/[^\p{L}]+/gu, ' ')
    .split(' ')
    .filter((w) => w.length > 1);
}

/** One way of grouping titles, from the most to the least specific. */
interface Level {
  key: (words: string[]) => string | null;
  /** Earlier tasks needed before a suggestion is made at this level. */
  minCount: number;
}

const LEVELS: Level[] = [
  // The same merchant words: "MAXI ICA STO/26-06-29" ↔ "MAXI ICA STO/26-06-03".
  { key: (w) => (w.length ? w.join(' ') : null), minCount: 1 },
  // The same first two words: "ICA SUPERMAR HÖGDALEN" ↔ "ICA SUPERMAR/26-06-12".
  { key: (w) => (w.length > 2 ? w.slice(0, 2).join(' ') : null), minCount: 2 },
  // The same first word, of at least 3 letters: "WILLYS BASTA" ↔ "WILLYS SKELL".
  { key: (w) => (w.length > 1 && w[0].length >= 3 ? w[0] : null), minCount: 2 },
];

/** At a looser level, the most common categories must account for this share of the tasks. */
const AGREEMENT = 0.75;

/**
 * Builds a function that suggests categories for an import row's title, from the saved
 * transactions that have at least one subcategory (the ones the user actually sorted).
 */
export function buildImportSuggester(todos: readonly Todo[]): (title: string) => ImportSuggestion | null {
  const learned = todos
    .filter((t) => t.dateKind === 'transaction' && t.catIds.length > 0 && t.mainId)
    .sort((a, b) => b.id - a.id); // newest first: on a tie the latest choice wins
  // Per level: key → every learned task under it, newest first.
  const indexes = LEVELS.map((level) => {
    const map = new Map<string, Todo[]>();
    for (const t of learned) {
      const k = level.key(merchantWords(t.title));
      if (k) (map.get(k) ?? map.set(k, []).get(k)!).push(t);
    }
    return map;
  });

  return (title: string) => {
    const words = merchantWords(title);
    for (let i = 0; i < LEVELS.length; i++) {
      const k = LEVELS[i].key(words);
      const found = k ? indexes[i].get(k) : undefined;
      if (!found || found.length < LEVELS[i].minCount) continue;
      const best = mostCommon(found);
      // The exact merchant takes its most common choice; a looser match must clearly agree.
      if (i > 0 && best.count / found.length < AGREEMENT) return null;
      return best;
    }
    return null;
  };
}

/** The most common main + subcategories among `tasks` (newest first, so ties go to the latest). */
function mostCommon(tasks: readonly Todo[]): ImportSuggestion {
  const groups = new Map<string, ImportSuggestion>();
  for (const t of tasks) {
    const catIds = [...t.catIds].sort();
    const k = `${t.mainId}|${catIds.join(',')}`;
    const g = groups.get(k);
    if (g) g.count++;
    else groups.set(k, { mainId: t.mainId, catIds, count: 1, example: t.title });
  }
  let best: ImportSuggestion | null = null;
  for (const g of groups.values()) if (!best || g.count > best.count) best = g;
  return best!;
}
