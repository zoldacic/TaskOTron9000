import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Budget, BudgetItem } from '../models';
import { BudgetLine, groupByMain, recalcItems } from './budget-util';

const item = (id: number, amount: number, mainId: string | null, catIds: string[] = [], quantity: number | null = null): BudgetItem =>
  ({ id, title: 'i' + id, amount, quantity, unitPrice: quantity === null ? null : 1, mainId, catIds, note: null, sortOrder: id });
const line = (mainId: string | null, subId: string | null, amount: number) => ({ mainId, subId, amount });

// A saved budget's amounts are worked out anew from its months, and changed only once approved.
describe('TaskStore budget recalculation', () => {
  let store: TaskStore;
  let sent: { id: number; amount: number }[] | null;
  let fail: boolean;
  const budget: Budget = { id: 'b', name: 'B', from: '2026-12-03', to: '2027-01-02', baselineMonths: ['2026-11'],
    items: [item(1, -100, 'home', ['food']), item(2, -200, 'home'), item(3, 5000, 'work', ['pay'])] };

  beforeEach(() => {
    localStorage.clear();
    sent = null; fail = false;
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: {
      getBudgetBaseline: () => of({ months: 1, lines: [line('home', 'food', -1234), line('home', null, -210), line('work', 'pay', 5630)] }),
      setBudgetAmounts: (_: string, a: { id: number; amount: number }[]) => { sent = a; return fail ? throwError(() => new Error()) : of(budget); },
      getBudget: () => of(budget), getBudgets: () => of([]), getBudgetComparison: () => of(null),
    } }] });
    store = TestBed.inject(TaskStore);
    store.activeBudget.set(budget);
  });

  it('shows only what would change, and saves only what is ticked', async () => {
    await store.openRecalc();
    expect(store.budgetRecalc()!.rows!.map((r) => [r.id, r.old, r.now])).toEqual([[1, -100, -1200], [3, 5000, 5600]]);
    expect(sent).toBeNull();
    store.toggleRecalcRow(3);
    await store.applyRecalc();
    expect(sent).toEqual([{ id: 1, amount: -1200 }]);
    expect(store.budgetRecalc()).toBeNull();
  });

  it('stays open when saving fails', async () => {
    fail = true;
    await store.openRecalc();
    await store.applyRecalc();
    expect(store.budgetRecalc()!.saving).toBe(false);
    expect(store.budgetError()).toBeTruthy();
  });

  it('keeps amounts the months can’t speak for', () => {
    const r = recalcItems([
      item(1, -1, 'home', ['food', 'rent']), item(2, -1, 'home', ['rent'], 3), item(3, -1, 'car'), item(4, -1, 'work'), item(5, -2, 'work'),
    ], { months: 1, lines: [line('home', 'food', -500), line('home', 'rent', -500), line('work', null, -500)] });
    expect(r).toEqual({ rows: [], kept: 5 });
  });

  it('puts lines under their category, in the app’s order', () => {
    const g = groupByMain([line(null, null, 1), line('work', 'pay', 1), line('home', 'rent', 1), line('home', 'food', 1), line('home', null, 1), line('gone', null, 2)],
      [{ id: 'home' }, { id: 'work' }], [{ id: 'food' }, { id: 'rent' }, { id: 'pay' }]);
    expect(g.map((x) => [x.mainId, x.lines.map((l) => l.subId)])).toEqual([['home', [null, 'food', 'rent']], ['work', ['pay']], [null, [null, null]]]);
  });

  it('ticks or clears a whole category', () => {
    const l = (key: string, on: boolean) => ({ key, on, amountStr: '1', edited: false }) as BudgetLine;
    store.budgetDialog.set({ id: null, name: '', from: '2026-12-03', length: 1, to: '2027-01-02', months: ['2026-11'], lines: [l('a', true), l('b', false), l('c', false)] });
    const on = () => store.budgetDialog()!.lines!.map((x) => x.on);
    store.toggleBudgetLines(['a', 'b']);
    expect(on()).toEqual([true, true, false]);
    store.toggleBudgetLines(['a', 'b']);
    expect(on()).toEqual([false, false, false]);
  });
});
