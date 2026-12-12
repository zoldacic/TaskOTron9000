import { buildImportSuggester, merchantWords } from './import-suggest';
import { Todo } from '../models';

let nextId = 1;
function tx(title: string, mainId: string, catIds: string[], p: Partial<Todo> = {}): Todo {
  return {
    id: nextId++, title, done: false, due: '2026-06-01', amount: -100, dateKind: 'transaction',
    mainId, catIds, bankAccountId: null, note: null, doneAt: null, ...p,
  };
}

describe('merchantWords', () => {
  it('drops the card date, digits, punctuation and one-letter words', () => {
    expect(merchantWords('MAXI ICA STO/26-06-29')).toEqual(['maxi', 'ica', 'sto']);
    expect(merchantWords('LÅN 40508724')).toEqual(['lån']);
    expect(merchantWords('HOTELCOM7207/26-06-25')).toEqual(['hotelcom']);
    expect(merchantWords('K*COOP.SE')).toEqual(['coop', 'se']);
    expect(merchantWords('FRISK&SVETTI')).toEqual(['frisk', 'svetti']);
    expect(merchantWords('46701030235')).toEqual([]);
  });
});

describe('buildImportSuggester', () => {
  beforeEach(() => { nextId = 1; });

  it('suggests what earlier transactions of the same merchant got', () => {
    const s = buildImportSuggester([tx('MAXI ICA STO/26-06-03', 'mat', ['matvaror'])]);
    expect(s('MAXI ICA STO/26-12-01')).toEqual({ mainId: 'mat', catIds: ['matvaror'], count: 1, example: 'MAXI ICA STO/26-06-03' });
    expect(s('LÅN 1')).toBeNull();
  });

  it('ignores reference numbers', () => {
    const s = buildImportSuggester([tx('LÅN 40508724', 'hem', ['lan']), tx('LÅN 42528528', 'hem', ['lan'])]);
    expect(s('LÅN 99999999')).toMatchObject({ mainId: 'hem', catIds: ['lan'], count: 2 });
  });

  it('takes the most common choice, and the latest on a tie', () => {
    const s = buildImportSuggester([
      tx('SHELL', 'fordon', ['tankning']), tx('SHELL', 'fordon', ['tankning']), tx('SHELL', 'mat', ['snabbmat']),
    ]);
    expect(s('SHELL')).toMatchObject({ mainId: 'fordon', count: 2 });
    const tie = buildImportSuggester([tx('FORDONSSKATT', 'fordon', ['moped']), tx('FORDONSSKATT', 'fordon', ['sharan'])]);
    expect(tie('FORDONSSKATT')).toMatchObject({ catIds: ['sharan'] });
  });

  it('falls back to the first word when branches differ, needing two agreeing tasks', () => {
    const one = buildImportSuggester([tx('WILLYS SKELL/26-06-07', 'mat', ['matvaror'])]);
    expect(one('WILLYS BASTA/26-06-26')).toBeNull();
    const two = buildImportSuggester([tx('WILLYS SKELL/26-06-07', 'mat', ['matvaror']), tx('WILLYS BASTA', 'mat', ['matvaror'])]);
    expect(two('WILLYS HÖGDAL/26-12-01')).toMatchObject({ mainId: 'mat', count: 2 });
  });

  it('makes no loose suggestion when earlier tasks disagree', () => {
    const s = buildImportSuggester([
      tx('ICA SUPERMAR', 'mat', ['matvaror']), tx('ICA KVANTUM', 'mat', ['matvaror']), tx('ICA BANKEN', 'bank', ['avgift']),
    ]);
    expect(s('ICA NÄRA FOO')).toBeNull(); // 2 of 3 agree: below 75%
  });

  it('learns only from sorted transactions', () => {
    const s = buildImportSuggester([
      tx('SPOTIFY', 'noje', []), // no subcategory: never sorted
      tx('SPOTIFY', 'noje', ['musik'], { dateKind: 'due' }), // not a transaction
    ]);
    expect(s('SPOTIFY')).toBeNull();
  });

  it('compares subcategories regardless of their order', () => {
    const s = buildImportSuggester([tx('X SHOP', 'hem', ['b', 'a']), tx('X SHOP', 'hem', ['a', 'b'])]);
    expect(s('X SHOP')).toMatchObject({ catIds: ['a', 'b'], count: 2 });
  });
});
