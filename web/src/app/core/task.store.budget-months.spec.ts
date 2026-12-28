import { TestBed } from '@angular/core/testing';
import { of, Subject } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { BudgetBaseline, BudgetWrite, Todo } from '../models';
import { budgetEnd, budgetLength, budgetMonthOf, moneyMonths, roundForPlan } from './budget-util';

const todo = (due: string | null, amount: number | null) => ({ due, amount }) as Todo;

// A new budget is filled with the mean of the chosen months, and can be changed before saving.
describe('TaskStore budget from earlier months', () => {
  let store: TaskStore;
  let answers: Subject<BudgetBaseline>[];
  let asked: string[][];
  let written: BudgetWrite | null;
  const baseline: BudgetBaseline = { months: 1, lines: [
    { mainId: 'home', subId: 'food', amount: -4000.5 },
    { mainId: 'home', subId: null, amount: -9000 },
    { mainId: 'work', subId: 'pay', amount: 30000 },
  ] };
  const settle = () => new Promise((r) => setTimeout(r));
  const answer = async (b = baseline, i = answers.length - 1) => { answers[i].next(b); answers[i].complete(); await settle(); };
  const line = (key: string) => store.budgetDialog()!.lines!.find((l) => l.key === key)!;

  beforeEach(() => {
    localStorage.clear();
    answers = []; asked = []; written = null;
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        getBudgetBaseline: (m: string[]) => { asked.push(m); const s = new Subject<BudgetBaseline>(); answers.push(s); return s; },
        addBudget: (b: BudgetWrite) => { written = b; return of({ ...b, id: 'bg1', items: [] }); },
        updateBudget: (_id: string, b: BudgetWrite) => { written = b; return of({ ...b, id: 'bg1', items: [] }); },
        getBudgets: () => of([]),
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'home', name: 'Home' }, { id: 'work', name: 'Work' }]);
    store.subs.set([
      { id: 'food', mainId: 'home', name: 'Food', taskCount: 0 }, { id: 'pay', mainId: 'work', name: 'Pay', taskCount: 0 },
    ]);
  });

  it('lists past months that have money, newest first', () => {
    expect(moneyMonths([
      todo('2026-10-03', -5), todo('2026-11-01', 5), todo('2026-11-30', -5), todo('2027-01-02', -5), todo('2026-09-01', null), todo(null, 1),
    ], '2026-12-28', 1)).toEqual([{ month: '2026-11', count: 2 }, { month: '2026-10', count: 1 }]);
  });

  it('starts the months on the budget’s own day', () => {
    expect(['2026-12-02', '2026-12-03', '2027-01-02'].map((d) => budgetMonthOf(d, 3))).toEqual(['2026-11', '2026-12', '2026-12']);
    expect(['2027-02-27', '2027-02-28', '2027-03-30', '2027-03-31'].map((d) => budgetMonthOf(d, 31))).toEqual(['2027-01', '2027-02', '2027-02', '2027-03']);
    store.todos.set([todo('2026-06-02', -1), todo('2026-06-03', -1)]);
    store.openNewBudget();
    const d = store.budgetDialog()!;
    expect([d.from.slice(8), d.to.slice(8)]).toEqual(['03', '02']);
    expect(store.budgetMonths().map((m) => m.month)).toEqual(['2026-06', '2026-05']);
    store.updateBudgetDialog({ from: '2026-12-01' });
    expect(store.budgetMonths().map((m) => m.month)).toEqual(['2026-06']);
  });

  it('covers whole months from the start date', () => {
    expect([budgetEnd('2026-12-03', 1), budgetEnd('2026-12-03', 3), budgetEnd('2027-01-31', 1), budgetEnd('2027-01-31', 2), budgetEnd('2027-01-01', 1), budgetEnd('', 1)])
      .toEqual(['2027-01-02', '2027-03-02', '2027-02-27', '2027-03-30', '2027-01-31', '']);
    expect([budgetLength('2026-12-03', '2027-01-02'), budgetLength('2026-12-03', '2027-01-03'), budgetLength('2026-01-01', '2026-12-31'), budgetLength('2026-12-03', '2026-12-10')])
      .toEqual([1, 1, 12, 1]);
    store.openNewBudget();
    store.updateBudgetDialog({ from: '2026-12-05', length: 2 });
    expect(store.budgetDialog()!.to).toBe('2027-02-04');
    store.updateBudgetDialog({ from: '2027-01-03' });
    expect(store.budgetDialog()!.to).toBe('2027-03-02');
    store.updateBudgetDialog({ name: 'x', from: '' });
    expect(store.budgetDraftInvalid()).toBe(true);
  });

  it('rounds suggestions to amounts someone would plan', () => {
    expect([3, 76.67, 102.67, 412.67, 2377.67, 19294.25].map(roundForPlan)).toEqual([100, 100, 100, 400, 2400, 19300]);
  });

  it('keeps the rounded means as the budget when nothing is changed', async () => {
    store.openNewBudget();
    store.updateBudgetDialog({ name: 'January' });
    store.toggleBudgetMonth('2026-11');
    store.toggleBudgetMonth('2026-10');
    expect(asked.at(-1)).toEqual(['2026-10', '2026-11']);
    expect(store.budgetDraftInvalid()).toBe(true); // still being worked out
    await answer();
    expect(store.budgetDialog()!.lines!.map((l) => l.key)).toEqual(['work|pay', 'home|', 'home|food']);
    await store.saveBudget();
    expect(written?.baselineMonths).toEqual(['2026-10', '2026-11']);
    expect(written?.items?.map((i) => [i.title, i.amount, i.mainId, i.catIds])).toEqual([
      ['Pay', 30000, 'work', ['pay']], ['Home', -9000, 'home', []], ['Food', -4000, 'home', ['food']],
    ]);
  });

  it('saves changed amounts without needing a sign, and leaves unticked lines out', async () => {
    store.openNewBudget();
    store.updateBudgetDialog({ name: 'January' });
    store.toggleBudgetMonth('2026-11');
    await answer();
    store.updateBudgetLine('home|food', { amountStr: '3 500,50' });
    store.updateBudgetLine('home|', { on: false });
    await store.saveBudget();
    expect(written?.items?.map((i) => i.amount)).toEqual([30000, -3500.5]);
  });

  it('will not save a ticked line without a number', async () => {
    store.openNewBudget();
    store.updateBudgetDialog({ name: 'January' });
    store.toggleBudgetMonth('2026-11');
    await answer();
    store.updateBudgetLine('home|food', { amountStr: '' });
    expect(store.budgetDraftInvalid()).toBe(true);
    store.updateBudgetLine('home|food', { on: false });
    expect(store.budgetDraftInvalid()).toBe(false);
  });

  it('keeps hand-made changes, and drops a late answer, when the months change', async () => {
    store.openNewBudget();
    store.toggleBudgetMonth('2026-11');
    await answer();
    store.updateBudgetLine('home|food', { amountStr: '1' });
    store.toggleBudgetMonth('2026-10');
    store.toggleBudgetMonth('2026-09');
    await answer({ months: 1, lines: [{ mainId: 'home', subId: 'food', amount: -2 }, { mainId: 'home', subId: null, amount: -7 }] });
    await answer(baseline, 1); // the older request answers last
    expect(line('home|food').amountStr).toBe('1');
    expect(line('home|').amountStr).toBe('100');
    expect(store.budgetSuggesting()).toBe(false);
  });

  it('changes only the months of a budget that already has items', async () => {
    store.budgets.set([{ id: 'bg1', name: 'B', from: '2027-01-01', to: '2027-01-31', itemCount: 2, plannedTotal: 0, baselineMonths: [] }]);
    store.openEditBudget('bg1');
    store.toggleBudgetMonth('2026-11');
    expect(asked).toEqual([]);
    await store.saveBudget();
    expect(written).toEqual({ name: 'B', from: '2027-01-01', to: '2027-01-31', baselineMonths: ['2026-11'] });
  });
});
