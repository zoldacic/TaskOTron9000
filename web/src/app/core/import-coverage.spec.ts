import { importGap, lastImportedDate, rowsCoverage } from './import-coverage';
import { ImportRow, Todo } from '../models';

const todo = (due: string, bankAccountId: string | null, dateKind: 'due' | 'transaction' = 'transaction'): Todo => ({
  id: 1, title: 'X', done: false, due, amount: -1, dateKind, mainId: 'm', catIds: [], bankAccountId, note: null, doneAt: null,
});
const row = (key: number, date: string | null, ok = true): ImportRow =>
  ({ key, title: 'X', date, amount: -1, ok, catIds: [], mainId: null, note: '' });

describe('lastImportedDate', () => {
  const todos = [todo('2026-07-31', 'seb'), todo('2026-06-01', 'seb'), todo('2026-12-01', 'other'), todo('2026-12-24', 'seb', 'due')];
  it('takes the latest transaction of that account only', () => {
    expect(lastImportedDate(todos, 'seb')).toBe('2026-07-31');
    expect(lastImportedDate(todos, null)).toBeNull();
  });
});

describe('rowsCoverage', () => {
  it('spans the importable rows', () => {
    expect(rowsCoverage([row(1, '2026-09-10'), row(2, '2026-09-01'), row(3, '2025-01-01', false)])).toEqual({ from: '2026-09-01', to: '2026-09-10' });
    expect(rowsCoverage([])).toBeNull();
  });
});

describe('importGap', () => {
  it('reports the missing days when the file starts well after the last import', () => {
    expect(importGap('2026-07-31', [row(1, '2026-09-01'), row(2, '2026-09-30')])).toEqual({ from: '2026-08-01', to: '2026-08-31' });
  });
  it('ignores short pauses, overlaps and accounts with nothing imported', () => {
    expect(importGap('2026-07-31', [row(1, '2026-08-10')])).toBeNull();
    expect(importGap('2026-07-31', [row(1, '2026-07-01')])).toBeNull();
    expect(importGap(null, [row(1, '2026-09-01')])).toBeNull();
  });
});
