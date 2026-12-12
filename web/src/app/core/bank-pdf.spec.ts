import { isPdf, isSebPdfText, parseSebPdfLines } from './bank-pdf';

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
