import { TestBed } from '@angular/core/testing';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Todo } from '../models';

const todo = (id: number, due: string, amount: number, mainId: string, ...catIds: string[]) => ({ id, due, amount, mainId, catIds }) as Todo;

// A row of a budget's comparison lists the transactions behind its actual figure.
describe('TaskStore budget comparison details', () => {
  let store: TaskStore;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: {} }] });
    store = TestBed.inject(TaskStore);
    store.subs.set([
      { id: 'food', mainId: 'home', name: 'Food', taskCount: 0 }, { id: 'rent', mainId: 'home', name: 'Rent', taskCount: 0 },
    ]);
    store.todos.set([
      todo(1, '2027-01-01', -10, 'home', 'food'), todo(2, '2027-01-31', -20, 'home', 'rent', 'food'),
      todo(3, '2027-02-01', -30, 'home', 'food'), todo(4, '2027-01-15', -40, 'work'),
    ]);
    store.activeBudget.set({ id: 'b', name: 'B', from: '2027-01-01', to: '2027-01-31', items: [], baselineMonths: [] });
    // Neither the report's period nor its selection matters here.
    store.repSel.set([]);
  });

  const open = (groupBy: 'main' | 'sub', id: string) => {
    const row = { id, name: id, planned: 0, actual: 0, diff: 0, usual: null, expected: null, paceDiff: null };
    store.budgetCompare.set({ groupBy, planned: 0, actual: 0, diff: 0, rows: [row], today: null, expected: null, paceDiff: null });
    store.openBudgetDrill(row);
    return store.repDrillRows().map((t) => t.id);
  };

  it('lists a main’s transactions in the budget’s period', () => expect(open('main', 'home')).toEqual([2, 1]));
  it('counts a transaction under its first sub only', () => {
    expect(open('sub', 'food')).toEqual([1]);
    expect(open('sub', 'rent')).toEqual([2]);
    expect(open('sub', '__none__')).toEqual([4]);
  });
});
