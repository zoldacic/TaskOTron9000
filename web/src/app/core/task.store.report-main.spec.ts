import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';

// One selection of subs for the whole report; the charts can split it by main or by sub.
describe('TaskStore report: category selection', () => {
  let store: TaskStore;
  let asked: (string[] | null)[];

  beforeEach(() => {
    localStorage.clear();
    asked = [];
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        getReport: (_f: string, _t: string, cats: string[] | null) => { asked.push(cats); return of(null); },
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'car', name: 'Car' }, { id: 'fun', name: 'Fun' }, { id: 'empty', name: 'Empty' }]);
    store.subs.set([
      { id: 'fuel', mainId: 'car', name: 'Fuel', taskCount: 0 },
      { id: 'park', mainId: 'car', name: 'Parking', taskCount: 0 },
      { id: 'books', mainId: 'fun', name: 'Books', taskCount: 0 },
    ]);
    store.repMode.set('sub');
  });

  it('selects only that main’s subs after None, and reloads the report', () => {
    store.repNone();
    store.repToggleMain('car');
    expect(store.repSel()).toEqual(['fuel', 'park']);
    expect(asked.at(-1)).toEqual(['fuel', 'park']);
    expect(store.repMainState('car')).toBe('all');
    expect(store.repMainState('fun')).toBe('none');
  });

  it('clears them when all are selected, leaving the rest', () => {
    expect(store.repMainState('car')).toBe('all'); // null = everything
    store.repToggleMain('car');
    expect(store.repSel()).toEqual(['books', '__none__']);
  });

  it('completes a partial selection without repeating a sub', () => {
    store.repNone();
    store.repToggle('park');
    expect(store.repMainState('car')).toBe('some');
    store.repToggleMain('car');
    expect([...store.repSel()!].sort()).toEqual(['fuel', 'park']);
  });

  it('counts the same subs whichever way the charts are split', () => {
    store.repNone();
    store.repToggleMain('car');
    store.repToggle('park');
    store.setRepMode('main');
    expect(asked.at(-1)).toEqual(['fuel']);
    store.setRepMode('sub');
    expect(asked.at(-1)).toEqual(['fuel']);
    expect(store.repMainState('car')).toBe('some');
  });

  it('sums the selection up in a few words', () => {
    expect(store.repSelSummary()).toBe('All categories');
    store.repToggle('park');
    expect(store.repSelSummary()).toBe('Car 1/2, Fun, Uncategorized');
    store.repToggle('park');
    expect(store.repSelSummary()).toBe('All categories'); // everything ticked by hand again
    store.repNone();
    expect(store.repSelSummary()).toBe('None selected');
  });

  it('does nothing for a main without subs', () => {
    store.repToggleMain('empty');
    expect(store.repSel()).toBeNull();
    expect(asked).toEqual([]);
  });
});
