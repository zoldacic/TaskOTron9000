import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { addMonths, applyBills, copyLines, findBills, nextName, nextPeriod } from './budget-bills';
import { BudgetLine, linesToItems, recalcItems } from './budget-util';
import { ApiService } from './api.service';
import { TaskStore } from './task.store';
import { Budget, BudgetItem, BudgetWrite, Todo } from '../models';

const todo = (due: string, amount: number, mainId: string, ...catIds: string[]) => ({ due, amount, mainId, catIds }) as Todo;
const item = (id: number, amount: number, mainId: string | null, catIds: string[] = [], more: Partial<BudgetItem> = {}): BudgetItem =>
  ({ id, title: 'i' + id, amount, quantity: null, unitPrice: null, mainId, catIds, note: null, sortOrder: id, ...more });
const line = (mainId: string, subId: string | null, amountStr: string, more: Partial<BudgetLine> = {}): BudgetLine =>
  ({ key: `${mainId}|${subId ?? ''}`, mainId, subId, income: false, mean: -Number(amountStr), amountStr, on: true, edited: false, ...more });
const TODAY = '2026-12-20';
const JAN = { from: '2027-01-03', to: '2027-02-02' };
const water = ['2026-04-30', '2026-06-30', '2026-08-31', '2026-10-30'].map((d) => todo(d, -900, 'home', 'water'));

describe('bills that don’t come every month', () => {
  it('foresees a bill that comes at even intervals', () => {
    expect(findBills(water, { from: '2026-12-03', to: '2027-01-02' }, TODAY))
      .toEqual([{ mainId: 'home', subId: 'water', kind: 'due', every: 2, date: '2026-12-30', amount: 900, perMonth: 450 }]);
    expect(findBills(water, JAN, TODAY)).toMatchObject([{ kind: 'later', date: '2027-02-28', amount: 900 }]);
    expect(findBills(water, { from: '2027-01-03', to: '2027-07-02' }, TODAY)).toMatchObject([{ kind: 'due', amount: 2700 }]);
  });

  it('knows a yearly bill from two payments, and offers one paid a year ago', () => {
    const yearly = [todo('2025-01-10', -2000, 'ins', 'car'), todo('2026-01-12', -2100, 'ins', 'car')];
    expect(findBills(yearly, JAN, TODAY)).toMatchObject([{ kind: 'due', every: 12, amount: 2100, perMonth: 175 }]);
    expect(findBills([yearly[1]], JAN, TODAY)).toMatchObject([{ kind: 'lastYear', date: '2026-01-12', amount: 2100 }]);
  });

  it('leaves out what is monthly, uneven, has stopped, or is everyday shopping', () => {
    const none = (...t: Todo[]) => expect(findBills(t, JAN, TODAY)).toEqual([]);
    none(...['2026-08-05', '2026-09-05', '2026-10-05', '2026-11-05'].map((d) => todo(d, -900, 'home', 'rent')));
    none(...['2026-02-05', '2026-04-05', '2026-09-05', '2026-11-05'].map((d) => todo(d, -900, 'home', 'x')));
    none(...[-900, -90, -900, -900].map((a, i) => todo(water[i].due!, a, 'home', 'x')));
    none(...['2025-10-05', '2025-12-05', '2026-02-05', '2026-04-05'].map((d) => todo(d, -900, 'home', 'x')));
    none(...Array.from({ length: 20 }, (_, i) => todo(`2026-01-${10 + i}`, -200, 'food', 'x')));
    none(...water.map((t) => ({ ...t, amount: 900 })));
  });

  it('plans a bill in full, leaves out one that comes later, and keeps changes made by hand', () => {
    const due = findBills(water, { from: '2026-12-03', to: '2027-01-02' }, TODAY), later = findBills(water, JAN, TODAY);
    const w = line('home', 'water', '400'), r = line('home', 'rent', '5000');
    expect(applyBills([w, r], due).map((l) => [l.amountStr, l.on])).toEqual([['900', true], ['5000', true]]);
    expect(applyBills([w], later)).toMatchObject([{ amountStr: '500', on: false }]); // 450 a month, rounded
    expect(applyBills([r], due)).toMatchObject([{ key: 'home|rent' }, { key: 'home|water', amountStr: '900', on: true }]);
    const mine = { ...w, amountStr: '7', edited: true };
    expect(applyBills([mine], due)).toMatchObject([{ amountStr: '7', bill: due[0] }]);
    expect(applyBills([], due, [mine])).toMatchObject([{ amountStr: '7' }]);
    expect(applyBills([{ ...w, key: 'item:4' }], due)).toEqual([{ ...w, key: 'item:4' }]);
  });

  it('recalculates a bill that comes in the period to all of it', () => {
    const bills = findBills(water, { from: '2026-12-03', to: '2027-01-02' }, TODAY);
    const base = { months: 1, lines: [{ mainId: 'home', subId: 'water', amount: -400 }] };
    expect(recalcItems([item(1, -400, 'home', ['water'])], base, bills).rows).toMatchObject([{ old: -400, now: -900 }]);
  });
});

describe('the next period', () => {
  it('follows on, as long', () => {
    expect(nextPeriod({ from: '2026-12-03', to: '2027-01-02' }, 1)).toEqual(JAN);
    expect(nextPeriod({ from: '2027-01-01', to: '2027-03-31' }, 3)).toEqual({ from: '2027-04-01', to: '2027-06-30' });
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
  });

  it('moves the month and year in the name along', () => {
    const n = (name: string, from = '2026-12-03', next = '2027-01-03') => nextName(name, from, next);
    expect(['Dec 26', 'december 2026', 'December', 'DEC 2026', 'Mat 26', 'Resa', 'Decor'].map((x) => n(x)))
      .toEqual(['Jan 27', 'januari 2027', 'Januari', 'JAN 2027', 'Mat 27', 'Resa', 'Decor']);
    expect(n('May 26', '2026-05-03', '2026-06-03')).toBe('June 26');
    expect(n('Maj 26', '2026-05-03', '2026-06-03')).toBe('Juni 26');
  });

  const items = [item(1, -1000, 'home', ['food']), item(2, -300, 'home', ['x'], { quantity: 3, unitPrice: -100, note: 'n' }),
    item(3, -50, 'home', ['dup']), item(4, -60, 'home', ['dup']), item(5, -200, 'home')];
  const DEC = { from: '2026-12-03', to: '2027-01-02' };

  it('copies the items with what they came to', () => {
    const lines = copyLines(items, [todo('2026-12-05', -1200, 'home', 'food'), todo('2026-12-02', -1, 'home', 'food'),
      todo('2026-12-09', -70, 'home', 'other'), todo('2026-12-09', -9, 'home')], DEC);
    expect(lines.map((l) => [l.key, l.amountStr, l.actual])).toEqual([
      ['home|food', '1000', -1200], ['item:2', '300', 0], ['item:3', '50', null], ['item:4', '60', null], ['home|', '200', -79]]);
    const out = linesToItems([lines[1], { ...lines[1], amountStr: '400' }], (l) => l.item!.title);
    expect(out).toEqual([
      { title: 'i2', amount: -300, quantity: 3, unitPrice: -100, mainId: 'home', catIds: ['x'], note: 'n' },
      { title: 'i2', amount: -400, quantity: null, unitPrice: null, mainId: 'home', catIds: ['x'], note: 'n' }]);
  });

  it('tells a sub planned under several mains apart by them', () => {
    const lines = copyLines([item(1, -10, 'home', ['misc']), item(2, -20, 'other', ['misc'])],
      [todo('2026-12-05', -7, 'home', 'misc'), todo('2026-12-05', -8, 'other', 'misc')], DEC);
    expect(lines.map((l) => l.actual)).toEqual([-7, -8]);
  });

  it('is looked over in the dialog, and saved as a budget of its own', async () => {
    localStorage.clear();
    let written: BudgetWrite | null = null, asked = 0;
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: {
      getBudgetBaseline: () => { asked++; return of({ months: 1, lines: [] }); },
      addBudget: (b: BudgetWrite) => { written = b; return of({ ...b, id: 'new', items: [] }); }, getBudgets: () => of([]),
    } }] });
    const store = TestBed.inject(TaskStore);
    store.activeBudget.set({ id: 'b', name: 'Dec 26', ...DEC, items, baselineMonths: ['2026-11'] } as Budget);
    store.openNextBudget();
    expect(store.budgetDialog()).toMatchObject({ id: null, name: 'Jan 27', ...JAN, length: 1, months: ['2026-11'] });
    store.updateBudgetLine('home|food', { amountStr: '1100' });
    store.updateBudgetLine('item:3', { on: false });
    store.updateBudgetDialog({ from: '2027-01-04' }); // changes stay
    await store.saveBudget();
    expect(asked).toBe(0);
    expect(written).toMatchObject({ name: 'Jan 27', from: '2027-01-04', baselineMonths: ['2026-11'] });
    expect(written!.items!.map((i) => [i.title, i.amount])).toEqual([['i1', -1100], ['i2', -300], ['i4', -60], ['i5', -200]]);
  });
});
