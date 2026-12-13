import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Todo } from '../models';

// The Undo button in the bottom message, after deleting tasks, removing preview rows or importing.
describe('TaskStore undo', () => {
  let store: TaskStore;
  let calls: { restored: Todo[][]; bulkDeleted: number[][] };
  let server: Todo[];
  const todo = (id: number): Todo => ({
    id, title: `T${id}`, done: id === 2, due: '2026-01-02', amount: -5, dateKind: 'transaction',
    mainId: 'm', catIds: ['s'], bankAccountId: null, note: null, doneAt: id === 2 ? '2026-01-03' : null,
  });
  const parsed = [0, 1, 2].map((key) => ({ key, title: `ROW ${key}`, date: '2026-01-02', amount: -10, ok: true, catIds: [], mainId: null }));

  beforeEach(() => {
    localStorage.clear();
    server = [todo(1), todo(2), todo(3)];
    calls = { restored: [], bulkDeleted: [] };
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        getTodos: () => of([...server]),
        getBankAccounts: () => of([]),
        getTitleDefaults: () => of([]),
        parseImport: () => of(parsed),
        deleteTodo: (id: number) => { server = server.filter((t) => t.id !== id); return of(undefined); },
        bulkDeleteTodos: (ids: number[]) => {
          calls.bulkDeleted.push(ids); server = server.filter((t) => !ids.includes(t.id)); return of({ deleted: ids.length });
        },
        restoreTodos: (ts: Todo[]) => { calls.restored.push(ts); server = [...server, ...ts]; return of({ restored: ts.length }); },
        commitImport: () => { const made = [todo(10), todo(11)]; server = [...server, ...made]; return of(made); },
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'm', name: 'M' }]);
    store.subs.set([{ id: 's', mainId: 'm', name: 'S', taskCount: 0 }]);
    store.todos.set([...server]);
  });

  it('puts deleted tasks back unchanged', async () => {
    store.selectedIds.set(new Set([1, 2]));
    await store.removeSelected();
    expect(store.flash()?.text).toBe('Deleted 2 tasks.');
    expect(store.todos().map((t) => t.id)).toEqual([3]);
    await store.undoFlash();
    expect(calls.restored).toEqual([[todo(1), todo(2)]]);
    expect(store.todos().map((t) => t.id).sort()).toEqual([1, 2, 3]);
    expect(store.flash()?.text).toBe('Undone.');
  });

  it('offers undo after deleting a single task too', async () => {
    await store.remove(3);
    expect(store.flash()?.text).toBe('Deleted 1 task.');
    await store.undoFlash();
    expect(calls.restored).toEqual([[todo(3)]]);
  });

  it('brings back removed preview rows and their selection', async () => {
    await store.parseImport();
    store.setImportSelected([0, 1], true);
    store.removeImportRows([1]);
    expect(store.importRows()!.map((r) => r.key)).toEqual([0, 2]);
    await store.undoFlash();
    expect(store.importRows()!.map((r) => r.key)).toEqual([0, 1, 2]);
    expect([...store.importSelected()].sort()).toEqual([0, 1]);
  });

  it('undoing an import deletes the new tasks and restores the preview', async () => {
    store.importText.set('the file');
    store.importAccountId.set('b1');
    await store.parseImport();
    store.setImportSelected([0, 1, 2], true);
    await store.commitImport();
    expect(store.importRows()).toBeNull();
    await store.undoFlash();
    expect(calls.bulkDeleted).toEqual([[10, 11]]);
    expect(store.importText()).toBe('the file');
    expect(store.importRows()!.length).toBe(3);
    expect(store.todos().map((t) => t.id)).toEqual([1, 2, 3]);
  });
});
