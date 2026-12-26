import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';

// The checkbox by a main category in the sub-category report: all of its subs in one tap.
describe('TaskStore report: toggle a whole main category', () => {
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

  it('keeps "None" when switching view and back', () => {
    store.repNone();
    store.setRepMode('main');
    expect(store.repSel()).toEqual([]);
    store.setRepMode('sub');
    expect(store.repSel()).toEqual([]);
    expect(asked.at(-1)).toEqual([]);
  });

  it('opens a chosen main as its subs, and "all" stays all', () => {
    store.setRepMode('main');
    expect(store.repSel()).toBeNull();
    store.repNone();
    store.repToggle('car');
    store.setRepMode('sub');
    expect(store.repSel()).toEqual(['fuel', 'park']);
  });

  it('restores a partial selection of subs after a look at the mains', () => {
    store.repNone();
    store.repToggle('park');
    store.setRepMode('main');
    expect(store.repSel()).toEqual(['car']);
    store.setRepMode('sub');
    expect(store.repSel()).toEqual(['park']);
  });

  it('follows a change made in the other view instead of restoring', () => {
    store.repNone();
    store.repToggle('park');
    store.setRepMode('main');
    store.repToggle('fun');
    store.setRepMode('sub');
    expect(store.repSel()).toEqual(['fuel', 'park', 'books']);
  });

  it('does nothing for a main without subs', () => {
    store.repToggleMain('empty');
    expect(store.repSel()).toBeNull();
    expect(asked).toEqual([]);
  });
});
