import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Todo } from '../models';

// The task dialog's "Apply to all" with "only tasks where the amount is exactly …".
describe('TaskStore apply to all limited to one amount', () => {
  let store: TaskStore;
  let bulk: unknown[][];
  const task = (id: number, amount: number | null): Todo => ({
    id, title: 'PREMIE FÖRS.', done: false, due: '2026-01-02', amount, dateKind: 'transaction',
    mainId: 'fors', catIds: [], bankAccountId: null, note: null, doneAt: null,
  });
  const todos = [task(1, -2500), task(2, -2500), task(3, -109), task(4, null)];

  beforeEach(() => {
    localStorage.clear();
    bulk = [];
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        getTodos: () => of(todos),
        updateTodo: () => of(todos[0]),
        bulkCategorizeTodos: (...a: unknown[]) => { bulk.push(a); return of({ updated: 0 }); },
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'spar', name: 'Sparande' }, { id: 'fors', name: 'Försäkringar' }]);
    store.subs.set([]);
    store.todos.set(todos);
    store.filter.set('all');
  });

  it('counts and recategorises only tasks with the same amount', async () => {
    store.openEdit(1);
    store.updateDialog({ mainId: 'spar', applyAll: true, onlyAmount: true });
    expect(store.draftMatchCount()).toBe(2);
    await store.saveTask();
    expect(bulk).toEqual([[[1, 2], 'spar', []]]);
  });

  it('without the option, reaches every task with the text', () => {
    store.openEdit(1);
    store.updateDialog({ applyAll: true, onlyAmount: false });
    expect(store.draftMatchCount()).toBe(4);
  });

  it('uses the amount typed in the dialog, and ignores the option when it is empty', () => {
    store.openEdit(1);
    store.updateDialog({ applyAll: true, onlyAmount: true, amountStr: '-109' });
    expect(store.draftMatchCount()).toBe(1);
    store.updateDialog({ amountStr: '' });
    expect(store.draftAmount()).toBeNull();
    expect(store.draftMatchCount()).toBe(4);
  });
});
