import { isOkq8PdfText, isPdf, isSebPdfText, parseOkq8PdfLines, parseSebPdfLines } from './bank-pdf';
import { parseOkq8Csv } from './bank-import';
import { dupSignature } from './import-dup';

// Lines as pdfTextLines rebuilds them from an SEB statement page (made-up rows).
const PAGE = [
  'Utskrift från internetbanken',
  'Privatkonto 1234 00 000 00 / SEK',
  'Bokföringsdatum\tValutadatum\tVerifikationsnummer\tText\tBelopp\tSaldo',
  'Ingående saldo\t36 371,09',
  '2026-01-02\t2025-12-31\t5484863614\tMaxi Ica Sto\t-663,75\t35 707,34',
  '2026-01-02\t2026-01-02\t5882305150\tPremie Förs.\t-2 500,00\t33 207,34',
  '2026-01-20\t2026-01-20\t8901949887L\tBarnbdr\t1 400,00\t34 607,34',
  '2026-01-23\t2026-01-23\t5490990543L\tLön\t38 082,12\t72 689,46',
  'Saldo från föregående',
  'sida',
  'Sida\t1(33)',
];

describe('SEB statement PDF', () => {
  it('recognises the PDF signature', () => {
    expect(isPdf(new TextEncoder().encode('%PDF-1.7\n...').buffer)).toBe(true);
    expect(isPdf(new TextEncoder().encode('Bokföringsdatum;Valutadatum').buffer)).toBe(false);
  });

  it('recognises an SEB statement by its column header row', () => {
    expect(isSebPdfText(PAGE)).toBe(true);
    expect(isSebPdfText(['Some other bank', 'Datum\tText\tBelopp'])).toBe(false);
  });

  it('turns each transaction into a value-date / title / amount import line', () => {
    expect(parseSebPdfLines(PAGE)).toEqual([
      '2025-12-31\tMAXI ICA STO\t-663.75',
      '2026-01-02\tPREMIE FÖRS.\t-2500.00',
      '2026-01-20\tBARNBDR\t1400.00',
      '2026-01-23\tLÖN\t38082.12',
    ]);
  });

  it('reads the period\'s last transaction, which SEB marks with ***', () => {
    expect(parseSebPdfLines(['***\t2026-12-10\t2026-12-10\t5484991577\tStreaming\t-39,00\t674,96']))
      .toEqual(['2026-12-10\tSTREAMING\t-39.00']);
  });

  it('skips balances, page headers and footers', () => {
    expect(parseSebPdfLines(['Ingående saldo\t36 371,09', 'Sida\t1(33)', 'Utskriven 2026-12-12 16:59'])).toEqual([]);
  });

  it('accepts non-breaking spaces as thousands separators and joins split text', () => {
    expect(parseSebPdfLines(['2026-02-01\t2026-02-01\t1\tSpar\tHus\t-3\u00a0000,00\t1\u202f000,00']))
      .toEqual(['2026-02-01\tSPAR HUS\t-3000.00']);
  });
});

// An OKQ8 invoice as pdfTextLines rebuilds it (made-up rows in the real layout).
const INVOICE = [
  'OK-Q8 Bank AB, Box 502, 774 27 Avesta',
  'Ingående saldo skuld\tInbetalningar\tKöp/transaktioner mm\tUtgående saldo skuld',
  '1 000,00\t-900,00\t1 516,50\t1 616,50',
  'Periodens händelser och inbetalningar',
  'Ingående saldo skuld\t1 000,00',
  'Kortnr **** **** **** 1234 NAMN - Köp/transaktioner mm, på OKQ8\t1)',
  'Datum Tid\tBeskrivning\tArtikel\tKvantitet\tÁ-pris\tMoms\tBelopp\tSumma',
  '251116\tSTORSTAD NORR\tD GOEASY\t62,50\t17,60\t220,00\t1 100,00\t1 100,00',
  '251201\tSTORSTAD NORR\tDUBBELT UPP!\t0,00\t0,00\t0,00\t-200,00\t-200,00',
  '251201\tSTORSTAD NORR\tTRAFIKPROD\t1,00\t95,00\t17,50\t87,50',
  'TILLBEHÖR\t1,00\t39,00\t7,80\t39,00',
  'TILLBEHÖR\t1,00\t35,00\t4,90\t24,50\t151,00',
  'Total\t979,94',
  'Kortnr **** **** **** 1234 NAMN - Köp/transaktioner mm, övrigt',
  'Datum\tBeskrivning\tSumma',
  '251112\tMAXI ICA STORMARKNAD SKEL, STORSTAD\t431,00',
  '251113\tBURGARE I STORSTAD,\t100,00',
  'STORSTAD',
  'Forts. nästa sida',
  'Datum\tBeskrivning\tSumma',
  '251229\tMCDSTORSTADNORR, STORSTAD\t-104,50',
  'Total\t497,56',
  'Konto 12345678001 - Övriga händelser',
  '251127\tINBETALNING\t-900,00',
  '251210\tAVIAVGIFT\t39,00',
  'Total\t-861,00',
  'Utgående saldo skuld\t1 616,50',
];

describe('OKQ8 invoice PDF', () => {
  it('is told apart from an SEB statement', () => {
    expect(isOkq8PdfText(INVOICE)).toBe(true);
    expect(isSebPdfText(INVOICE)).toBe(false);
    expect(isOkq8PdfText(PAGE)).toBe(false);
  });

  it('writes its rows the way OKQ8\'s CSV has them, with purchases as money out', () => {
    expect(parseOkq8PdfLines(INVOICE)).toEqual([
      '2025-11-16\tOKQ8 Storstad Norr\t-1100.00',
      '2025-12-01\tOKQ8 Storstad Norr\t200.00',
      '2025-12-01\tOKQ8 Storstad Norr\t-151.00', // three articles, one purchase
      '2025-11-12\tMaxi Ica Stormarknad Skel\t-431.00',
      '2025-11-13\tBurgare I Storstad\t-100.00',
      '2025-12-29\tMcDstorstadnorr\t104.50',
      '2025-11-27\tBg Inbetalning\t900.00',
      '2025-12-10\tAviavgift\t-39.00',
    ]);
  });

  it('gives nothing when a row is missing, as the balances then don\'t add up', () => {
    expect(parseOkq8PdfLines(INVOICE.filter((l) => !l.includes('MAXI ICA')))).toBeNull();
    expect(parseOkq8PdfLines(INVOICE.filter((l) => !l.startsWith('Utgående saldo skuld\t1')))).toBeNull();
  });

  it('gives rows that count as duplicates of the same transactions from the CSV', () => {
    const csv = parseOkq8Csv('16.11.2025;Köp;OKQ8 Storstad Norr, Storstad;;?1 100,00;SEK;;SEK;-\n'
      + '27.11.2025;Köp;Bg Inbetalning;900,00;;SEK;;SEK;-');
    const sig = (l: string) => { const [d, t, a] = l.split('\t'); return dupSignature(t, Number(a), d); };
    const pdf = parseOkq8PdfLines(INVOICE)!.map(sig);
    expect(csv.map(sig).every((s) => pdf.includes(s))).toBe(true);
  });
});
