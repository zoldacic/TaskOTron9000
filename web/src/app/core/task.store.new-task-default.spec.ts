import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Categories, NewTaskDefault } from '../models';

// The default category for new manual tasks: used when no category is open in the sidebar,
// set and cleared with the star, and ignored once its category is gone.
describe('TaskStore new-task default', () => {
  let store: TaskStore;
  let saved: NewTaskDefault;
  let cats: Categories;
  const api = {
    getCategories: () => of(structuredClone(cats)),
    getNewTaskDefault: () => of({ ...saved }),
    putNewTaskDefault: vi.fn((v: NewTaskDefault) => { saved = { ...v }; return of({ ...v }); }),
  };

  beforeEach(async () => {
    saved = { mainId: null, subId: null };
    cats = {
      mains: [{ id: 'work', name: 'Work' }, { id: 'home', name: 'Home' }],
      subs: [
        { id: 'wr', mainId: 'work', name: 'Reports', taskCount: 0 },
        { id: 'hc', mainId: 'home', name: 'Chores', taskCount: 0 },
      ],
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    await store.refreshCategories();
    await store.refreshNewTaskDefault();
  });

  it('without a default, a new task starts in the first main with no sub', () => {
    store.openNew();
    expect(store.taskDialog()).toMatchObject({ mainId: 'work', catIds: [] });
  });

  it('starts a new task in the chosen sub, or the chosen main alone', async () => {
    await store.toggleNewTaskDefault('home', 'hc');
    expect(saved).toEqual({ mainId: 'home', subId: 'hc' });
    store.openNew();
    expect(store.taskDialog()).toMatchObject({ mainId: 'home', catIds: ['hc'] });

    await store.toggleNewTaskDefault('home', null);
    store.openNew();
    expect(store.taskDialog()).toMatchObject({ mainId: 'home', catIds: [] });
  });

  it('a category open in the sidebar wins over the default', async () => {
    await store.toggleNewTaskDefault('home', 'hc');
    store.pickFilter('wr');
    store.openNew();
    expect(store.taskDialog()).toMatchObject({ mainId: 'work', catIds: ['wr'] });
  });

  it('starring the current default again clears it', async () => {
    await store.toggleNewTaskDefault('home', 'hc');
    expect(store.isNewTaskDefault('home', 'hc')).toBe(true);
    await store.toggleNewTaskDefault('home', 'hc');
    expect(saved).toEqual({ mainId: null, subId: null });
    expect(store.isNewTaskDefault('home', 'hc')).toBe(false);
  });

  it('a deleted sub falls back to its main, a deleted main to no default', async () => {
    await store.toggleNewTaskDefault('home', 'hc');
    cats.subs = cats.subs.filter((s) => s.id !== 'hc');
    await store.refreshCategories();
    expect(store.newTaskDefault()).toEqual({ mainId: 'home', subId: null });

    cats.mains = cats.mains.filter((m) => m.id !== 'home');
    await store.refreshCategories();
    expect(store.newTaskDefault()).toEqual({ mainId: null, subId: null });
    store.openNew();
    expect(store.taskDialog()).toMatchObject({ mainId: 'work', catIds: [] });
  });
});
