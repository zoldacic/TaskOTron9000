import { dupSignature, duplicateRowKeys, repeatedRowKeys } from './import-dup';
import { ImportRow, Todo } from '../models';

function todo(p: Partial<Todo>): Todo {
  return {
    id: 1, title: 'ACME CORP', done: false, due: '2026-07-15', amount: -120.5, dateKind: 'transaction',
    mainId: 'money', catIds: [], bankAccountId: null, note: null, doneAt: null, ...p,
  };
}
function row(p: Partial<ImportRow>): ImportRow {
  return {
    key: 1, title: 'ACME CORP', date: '2026-07-15', amount: -120.5, ok: true,
    mainId: 'money', catIds: [], note: '', ...p,
  };
}

describe('dupSignature', () => {
  it('ignores case and surrounding/repeated whitespace in the title', () => {
    expect(dupSignature('  ACME   Corp ', -1, null)).toBe(dupSignature('acme corp', -1, null));
  });

  it('compares only the first 12 characters, as SEB\'s PDF statement cuts the text there', () => {
    expect(dupSignature('APOTEKET AVI/26-01-06', -135.15, '2026-01-07')).toBe(dupSignature('Apoteket Avi', -135.15, '2026-01-07'));
    expect(dupSignature('AKADEMIKERNAS  A-KASSA', -140, null)).toBe(dupSignature('AKADEMIKERNA', -140, null));
    expect(dupSignature('AIMO  AIMO P/26-03-22', -6, null)).toBe(dupSignature('Aimo Aimo P', -6, null));
    expect(dupSignature('MAX BURGERS /26-01-06', -99, null)).toBe(dupSignature('MAX BURGERS', -99, null));
    expect(dupSignature('MAXI ICA STO', -1, null)).not.toBe(dupSignature('MAXI ICA', -1, null));
  });

  it('ignores the purchase date SEB\'s CSV puts after a short name', () => {
    const pdf = dupSignature('TACOBAR', -360, '2026-12-09');
    expect(dupSignature('TACOBAR /26-12-05', -360, '2026-12-09')).toBe(pdf);
    expect(dupSignature('TACOBAR     /26-12-05', -360, '2026-12-09')).toBe(pdf);
    expect(dupSignature('OKQ8 /26-11-20', -1, null)).not.toBe(dupSignature('OKQ8 SOLB /26-11-20', -1, null));
  });

  it('compares amounts to the cent and keeps "no amount" distinct from zero', () => {
    expect(dupSignature('a', 120.5, null)).toBe(dupSignature('a', 120.5, null));
    expect(dupSignature('a', null, null)).not.toBe(dupSignature('a', 0, null));
  });
});

describe('duplicateRowKeys', () => {
  it('flags a row matching title, amount and date of a saved task', () => {
    expect([...duplicateRowKeys([row({})], [todo({})])]).toEqual([1]);
  });

  it('does not flag when any of the three differs', () => {
    const rows = [
      row({ key: 1, title: 'OTHER SHOP' }),
      row({ key: 2, amount: -120.51 }),
      row({ key: 3, date: '2026-07-16' }),
      row({ key: 4, date: null }),
    ];
    expect(duplicateRowKeys(rows, [todo({})]).size).toBe(0);
  });

  it('matches a dateless, amountless task', () => {
    const r = row({ key: 7, date: null, amount: null });
    const t = todo({ due: null, amount: null });
    expect([...duplicateRowKeys([r], [t])]).toEqual([7]);
  });

  it('returns an empty set when nothing is saved yet', () => {
    expect(duplicateRowKeys([row({})], []).size).toBe(0);
  });

  it('matches rows to saved tasks one to one: a second identical row is new', () => {
    const rows = [row({ key: 1 }), row({ key: 2 }), row({ key: 3, title: 'ELSEWHERE' })];
    expect([...duplicateRowKeys(rows, [todo({})])]).toEqual([1]);
  });

  it('two saved copies cover two rows, and a third identical row is new', () => {
    const rows = [row({ key: 1 }), row({ key: 2 }), row({ key: 3 })];
    expect([...duplicateRowKeys(rows, [todo({ id: 1 }), todo({ id: 2 })])]).toEqual([1, 2]);
  });
});

describe('repeatedRowKeys', () => {
  it('flags later rows that repeat an earlier row of the same preview, not the first one', () => {
    const rows = [row({ key: 1 }), row({ key: 2, title: 'OTHER' }), row({ key: 3 }), row({ key: 4, title: ' acme  corp ' })];
    expect([...repeatedRowKeys(rows)]).toEqual([3, 4]);
  });

  it('does not flag rows differing in date or amount', () => {
    const rows = [row({ key: 1 }), row({ key: 2, date: '2026-07-16' }), row({ key: 3, amount: -120 })];
    expect(repeatedRowKeys(rows).size).toBe(0);
  });
});
