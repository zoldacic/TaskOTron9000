/**
 * Reads an SEB "Utskrift från internetbanken" PDF statement.
 *
 * The PDF has the same columns as SEB's CSV export (Bokföringsdatum, Valutadatum,
 * Verifikationsnummer, Text, Belopp, Saldo) and is turned into the same tab-separated
 * `date <tab> title <tab> amount` import lines. Two differences from the CSV matter:
 *  - the PDF cuts Text to its first 12 characters and collapses double spaces
 *    ("AKADEMIKERNAS  A-KASSA" becomes "Akademikerna", "APOTEKET AVI/26-01-06" becomes
 *    "Apoteket Avi"); duplicate detection and saved categories allow for that;
 *  - amounts are Swedish ("-2 500,00"), so they are rewritten as "-2500.00".
 * Text is upper-cased so the tasks read like the ones imported from SEB's CSV.
 */

/** True for a PDF file (it starts with "%PDF-"). */
export function isPdf(bytes: ArrayBuffer): boolean {
  const head = new Uint8Array(bytes.slice(0, 5));
  return String.fromCharCode(...head) === '%PDF-';
}

/** The column header row of an SEB statement, as rebuilt by pdfTextLines. */
const SEB_HEADER = /^Bokföringsdatum\tValutadatum\tVerifikationsnummer\tText\tBelopp\tSaldo$/i;

const MONEY = String.raw`-?\d{1,3}(?:[\s  ]?\d{3})*,\d{2}`;
const SEB_ROW = new RegExp(
  // The period's last transaction is marked "***" in front ("*** Periodens sista transaktion").
  String.raw`^(?:\*+\t)?(\d{4}-\d{2}-\d{2})\t(\d{4}-\d{2}-\d{2})\t\S+\t(.+)\t(${MONEY})\t(${MONEY})$`);

/** True when the statement text is an SEB statement (its column header row is present). */
export function isSebPdfText(lines: readonly string[]): boolean {
  return lines.some((l) => SEB_HEADER.test(l));
}

/**
 * Converts the text lines of an SEB statement PDF into import lines. Opening and carried-over
 * balances, page headers and footers don't have the row shape and are skipped.
 */
export function parseSebPdfLines(lines: readonly string[]): string[] {
  const rows: string[] = [];
  for (const line of lines) {
    const m = SEB_ROW.exec(line);
    if (!m) continue;
    const [, , valueDate, text, amount] = m;
    const title = text.replace(/\s+/g, ' ').trim().toUpperCase();
    rows.push(`${valueDate}\t${title}\t${swedishAmount(amount)}`);
  }
  return rows;
}

/** "-2 500,00" -> "-2500.00". */
function swedishAmount(s: string): string {
  return s.replace(/[\s  ]/g, '').replace(',', '.');
}

/**
 * Extracts a PDF's text as lines: the pieces of text on the same height of a page are joined
 * left to right with tabs, so a statement's columns become tab-separated fields.
 * pdf.js (a large library) is only loaded when a PDF is actually chosen.
 */
export async function pdfTextLines(bytes: ArrayBuffer): Promise<string[]> {
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes) });
  const doc = await task.promise;
  const lines: string[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const rows = new Map<number, { x: number; s: string }[]>();
      for (const item of content.items) {
        if (!('str' in item) || !item.str.trim()) continue;
        const y = Math.round(item.transform[5]);
        const row = rows.get(y) ?? [];
        row.push({ x: item.transform[4], s: item.str.trim() });
        rows.set(y, row);
      }
      // Top of the page first (PDF y grows upwards).
      for (const y of [...rows.keys()].sort((a, b) => b - a)) {
        lines.push(rows.get(y)!.sort((a, b) => a.x - b.x).map((c) => c.s).join('\t'));
      }
      page.cleanup();
    }
  } finally {
    void task.destroy(); // also stops the worker
  }
  return lines;
}
