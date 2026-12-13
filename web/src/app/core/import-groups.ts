import { ImportRow } from '../models';

/**
 * Groups import preview rows by their text, so a year's statement (hundreds of rows, a few dozen
 * merchants) can be categorised merchant by merchant. Presentation-only, like the other preview helpers.
 */

/** One text and the preview rows that carry it. */
export interface ImportGroup {
  /** Lower-case identity of the text. */
  key: string;
  /** The text as shown (first row's, without a card purchase's "/yy-mm-dd" suffix). */
  title: string;
  rows: ImportRow[];
  /** Sum of the rows' amounts; null when none has one. */
  total: number | null;
  /** The main and subcategories every row shares; null/[] with `mixed` when they differ. */
  mainId: string | null;
  catIds: string[];
  mixed: boolean;
}

/**
 * The text a row is grouped under: collapsed spaces, and without the "/26-01-06" purchase date
 * SEB's CSV appends to card purchases, so every visit to the same shop lands in one group.
 */
export function groupTitle(title: string): string {
  return title.replace(/\s*\/\d{2}-\d{2}-\d{2}\s*$/, '').replace(/\s+/g, ' ').trim();
}

/** Groups in order of most rows first, then by text. */
export function groupImportRows(rows: readonly ImportRow[]): ImportGroup[] {
  const map = new Map<string, ImportGroup>();
  for (const r of rows) {
    const title = groupTitle(r.title);
    const key = title.toLowerCase();
    let g = map.get(key);
    if (!g) {
      g = { key, title, rows: [], total: null, mainId: r.mainId, catIds: [...r.catIds], mixed: false };
      map.set(key, g);
    }
    g.rows.push(r);
    if (r.amount != null) g.total = Math.round(((g.total ?? 0) + r.amount) * 100) / 100;
    if (!g.mixed && (r.mainId !== g.mainId || !sameSet(r.catIds, g.catIds))) {
      g.mixed = true; g.mainId = null; g.catIds = [];
    }
  }
  return [...map.values()].sort((a, b) => b.rows.length - a.rows.length || a.title.localeCompare(b.title, 'sv'));
}

function sameSet(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
