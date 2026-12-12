import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Todo } from '../models';

// The import preview's category sources: saved default, learned suggestion, batch default.
describe('TaskStore import categories', () => {
  let store: TaskStore;
  const parsed = [
    { key: 0, title: 'MAXI ICA STO/26-12-01', date: '2026-12-01', amount: -300, ok: true, catIds: [], mainId: null },
    { key: 1, title: 'SECTOR ALARM', date: '2026-12-02', amount: -400, ok: true, catIds: ['larm'], mainId: 'hem' },
    { key: 2, title: 'NEVER SEEN', date: '2026-12-03', amount: -50, ok: true, catIds: [], mainId: null },
  ];
  const earlier: Todo = {
    id: 7, title: 'MAXI ICA STO/26-06-03', done: false, due: '2026-06-03', amount: -250, dateKind: 'transaction',
    mainId: 'mat', catIds: ['matvaror'], bankAccountId: null, note: null, doneAt: null,
  };

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: { parseImport: () => of(parsed) } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'mat', name: 'Mat' }, { id: 'hem', name: 'Hem' }, { id: 'ovrigt', name: 'Övrigt' }]);
    store.subs.set([
      { id: 'matvaror', mainId: 'mat', name: 'Matvaror', taskCount: 1 },
      { id: 'larm', mainId: 'hem', name: 'Larm', taskCount: 0 },
    ]);
    store.todos.set([earlier]);
    store.setImportMain('ovrigt');
    await store.parseImport();
  });

  const row = (key: number) => store.importRows()!.find((r) => r.key === key)!;

  it('fills a row from earlier transactions of the same merchant, marked as a suggestion', () => {
    expect(row(0)).toMatchObject({ mainId: 'mat', catIds: ['matvaror'], origin: 'suggested', mainFromBatch: false,
      suggestion: { count: 1, example: 'MAXI ICA STO/26-06-03' } });
  });

  it('keeps a saved title default ahead of any suggestion, and uses the batch default otherwise', () => {
    expect(row(1)).toMatchObject({ mainId: 'hem', catIds: ['larm'], origin: 'saved' });
    expect(row(2)).toMatchObject({ mainId: 'ovrigt', catIds: [], mainFromBatch: true });
    expect(row(2).origin).toBeUndefined();
  });

  it('changing the batch category moves only rows still on it', () => {
    store.setImportMain('hem');
    expect(row(0).mainId).toBe('mat');
    expect(row(1).mainId).toBe('hem');
    expect(row(2).mainId).toBe('hem');
    store.setImportMain('mat');
    expect(row(1).mainId).toBe('hem');
  });

  it('a row the user sets keeps its category when the batch category changes', () => {
    store.setImportRowCats([2], 'hem', ['larm']);
    expect(row(2)).toMatchObject({ origin: 'manual', mainFromBatch: false, suggestion: undefined });
    store.setImportMain('mat');
    expect(row(2).mainId).toBe('hem');
  });

  it('a user change replaces the suggestion mark', () => {
    store.setImportRowCats([0], 'hem', []);
    expect(row(0).origin).toBe('manual');
    expect(row(0).suggestion).toBeUndefined();
  });

  it('counts selected rows that already exist', () => {
    store.todos.set([earlier, { ...earlier, id: 8, title: 'NEVER SEEN', due: '2026-12-03', amount: -50 }]);
    expect(store.importSelectedDuplicates()).toBe(0);
    store.setImportSelected([2, 0], true);
    expect(store.importSelectedDuplicates()).toBe(1);
  });
});
