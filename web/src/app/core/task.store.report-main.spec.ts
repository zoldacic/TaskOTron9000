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

  it('does nothing for a main without subs', () => {
    store.repToggleMain('empty');
    expect(store.repSel()).toBeNull();
    expect(asked).toEqual([]);
  });
});
