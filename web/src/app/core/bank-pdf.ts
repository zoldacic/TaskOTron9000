/**
 * Reads the banks' PDF statements: SEB's "Utskrift från internetbanken" and OKQ8's monthly
 * invoice ("Kontoutdrag", see parseOkq8PdfLines).
 *
 * The SEB PDF has the same columns as SEB's CSV export (Bokföringsdatum, Valutadatum,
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

/** OKQ8's section headings: purchases at its own stations list each article, the others don't. */
const OKQ8_STATIONS = /^Kortnr .*Köp\/transaktioner mm, på OKQ8/;
const OKQ8_OTHER = /^(?:Kortnr .*Köp\/transaktioner mm, övrigt|Konto \d+ - Övriga händelser)/;
const OKQ8_DATE = /^(\d{2})(\d{2})(\d{2})$/;
const IS_MONEY = new RegExp(`^${MONEY}$`);
const OKQ8_OPENING = 'Ingående saldo skuld';
const OKQ8_CLOSING = 'Utgående saldo skuld';

/** True when the statement text is an OKQ8 card invoice. */
export function isOkq8PdfText(lines: readonly string[]): boolean {
  return lines.some((l) => l.startsWith('OK-Q8 Bank AB'))
    && lines.some((l) => l.startsWith('Periodens händelser och inbetalningar'));
}

/**
 * Converts the text lines of an OKQ8 card invoice into import lines, or returns null when the rows
 * don't add up to the change in debt the invoice itself states (something was then misread).
 *
 * OKQ8 only offers its CSV for recent months, so the same transaction can come from either. The
 * rows are therefore written the way its CSV has them, which is what lets duplicates be found:
 *  - stations get "OKQ8 " in front ("STORSTAD NORR" is "OKQ8 Storstad Norr" there), a payment is
 *    "Bg Inbetalning", the ", <city>" is dropped and words start with a capital;
 *  - the invoice counts debt, so purchases are positive there and get their sign turned;
 *  - several articles under one date are one purchase, with its total in the Summa column.
 */
export function parseOkq8PdfLines(lines: readonly string[]): string[] | null {
  const rows: string[] = [];
  let section: 'stations' | 'other' | null = null;
  let open: { date: string; title: string } | null = null; // a purchase whose total is still to come
  let sum = 0;
  let opening: number | null = null;
  let closing: number | null = null;
  const add = (date: string, title: string, amount: string) => {
    const cents = Math.round(Number(swedishAmount(amount)) * 100);
    sum += cents;
    if (cents !== 0) rows.push(`${date}\t${title}\t${(-cents / 100).toFixed(2)}`);
  };

  for (const line of lines) {
    if (OKQ8_STATIONS.test(line)) { section = 'stations'; continue; }
    if (OKQ8_OTHER.test(line)) { section = 'other'; continue; }
    const cols = line.split('\t');
    const last = cols[cols.length - 1];
    if (IS_MONEY.test(last)) {
      // The front page shows both balances too, but there the amounts stand on a line of their own.
      if (cols.includes(OKQ8_OPENING)) { opening = Math.round(Number(swedishAmount(last)) * 100); continue; }
      if (cols.includes(OKQ8_CLOSING)) { closing = Math.round(Number(swedishAmount(last)) * 100); continue; }
    }
    if (!section) continue;

    const d = OKQ8_DATE.exec(cols[0]);
    if (d && cols.length >= 3) {
      if (open) return null; // the purchase before never got its total
      const date = `20${d[1]}-${d[2]}-${d[3]}`;
      const title = okq8Title(cols[1], section === 'stations');
      if (section === 'other') {
        if (!IS_MONEY.test(last)) return null;
        add(date, title, last);
      } else if (cols.length === 8) add(date, title, last); // … Belopp, Summa
      else open = { date, title }; // more articles follow; the last one carries the Summa
    } else if (open && cols.length === 6 && IS_MONEY.test(last)) {
      add(open.date, open.title, last);
      open = null;
    }
  }
  return !open && opening !== null && closing !== null && opening + sum === closing ? rows : null;
}

/** "MAXI ICA STORMARKNAD SKEL, STORSTAD" -> "Maxi Ica Stormarknad Skel", as in OKQ8's CSV. */
function okq8Title(text: string, station: boolean): string {
  const name = text.split(',')[0].replace(/\s+/g, ' ').trim();
  if (name === 'INBETALNING') return 'Bg Inbetalning';
  const title = name.toLowerCase().replace(/(^| )(\p{L})/gu, (_, sp: string, c: string) => sp + c.toUpperCase())
    .replace(/^Mcd/, 'McD');
  return station ? `OKQ8 ${title}` : title;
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
