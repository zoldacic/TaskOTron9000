import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Todo } from '../models';

// "Leave out rows that already exist" when parsing an import, and the message after importing.
describe('TaskStore import: leave out existing rows', () => {
  let store: TaskStore;
  const parsed = [
    { key: 0, title: 'ICA KVANTUM', date: '2026-01-02', amount: -100, ok: true, catIds: [], mainId: null },
    { key: 1, title: 'ICA KVANTUM', date: '2026-01-03', amount: -100, ok: true, catIds: [], mainId: null },
  ];
  const saved: Todo = {
    id: 1, title: 'ICA KVANTUM', done: false, due: '2026-01-02', amount: -100, dateKind: 'transaction',
    mainId: 'm', catIds: [], bankAccountId: null, note: null, doneAt: null,
  };

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        parseImport: () => of(parsed), getTitleDefaults: () => of([]),
        commitImport: () => of(null), getTodos: () => of([saved]), getBankAccounts: () => of([]),
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'm', name: 'M' }]);
    store.subs.set([]);
    store.todos.set([saved]);
  });

  it('keeps existing rows by default', async () => {
    expect(await store.parseImport()).toEqual({ rows: 2, skipped: 0 });
    expect(store.importRows()!.length).toBe(2);
  });

  it('leaves them out when asked, and remembers the choice', async () => {
    store.setImportSkipDuplicates(true);
    expect(await store.parseImport()).toEqual({ rows: 1, skipped: 1 });
    expect(store.importRows()!.map((r) => r.key)).toEqual([1]);
    expect(localStorage.getItem('tot.importSkipDups')).toBe('1');
  });

  it('does not import without a bank account', async () => {
    await store.parseImport();
    store.setImportSelected([0, 1], true);
    expect(await store.commitImport()).toBe(false);
    expect(store.importRows()!.length).toBeGreaterThan(0);
  });

  it('says how many tasks were imported', async () => {
    store.importAccountId.set('b1');
    await store.parseImport();
    store.setImportSelected([0, 1], true);
    await store.commitImport();
    expect(store.flash()?.text).toBe('Imported 2 tasks.');
  });
});
