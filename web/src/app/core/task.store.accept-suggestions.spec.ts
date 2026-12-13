import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { TitleDefault, Todo } from '../models';

// "Accept suggested": keep learned categories and remember them per text, with undo.
describe('TaskStore acceptSuggestions', () => {
  let store: TaskStore;
  let rules: TitleDefault[];
  const parsed = [
    { key: 0, title: 'MAXI ICA STO/26-12-01', date: '2026-12-01', amount: -300, ok: true, catIds: [], mainId: null },
    { key: 1, title: 'MAXI ICA STO/26-12-05', date: '2026-12-05', amount: -120, ok: true, catIds: [], mainId: null },
    { key: 2, title: 'NEVER SEEN', date: '2026-12-03', amount: -50, ok: true, catIds: [], mainId: null },
  ];
  const earlier: Todo = {
    id: 7, title: 'MAXI ICA STO/26-06-03', done: false, due: '2026-06-03', amount: -250, dateKind: 'transaction',
    mainId: 'mat', catIds: ['matvaror'], bankAccountId: null, note: null, doneAt: null,
  };
  const api = {
    parseImport: () => of(parsed),
    getTitleDefaults: () => of([...rules]),
    putTitleDefault: vi.fn((match: string, catIds: string[], mainId: string | null) => {
      rules = rules.filter((r) => r.normalizedTitle !== match).concat({ normalizedTitle: match, catIds, mainId, amount: null });
      return of(rules[rules.length - 1]);
    }),
    deleteTitleDefault: vi.fn((match: string) => { rules = rules.filter((r) => r.normalizedTitle !== match); return of(undefined); }),
  };

  beforeEach(async () => {
    localStorage.clear();
    rules = [];
    api.putTitleDefault.mockClear();
    api.deleteTitleDefault.mockClear();
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'mat', name: 'Mat' }, { id: 'ovrigt', name: 'Övrigt' }]);
    store.subs.set([{ id: 'matvaror', mainId: 'mat', name: 'Matvaror', taskCount: 1 }]);
    store.todos.set([earlier]);
    store.setImportMain('ovrigt');
    await store.parseImport();
  });

  const row = (key: number) => store.importRows()!.find((r) => r.key === key)!;

  it('remembers one rule per text and marks the rows as saved', async () => {
    expect(await store.acceptSuggestions([0, 1, 2])).toBe(1);
    expect(api.putTitleDefault).toHaveBeenCalledTimes(1);
    expect(api.putTitleDefault).toHaveBeenCalledWith('maxi ica sto', ['matvaror'], 'mat');
    expect(row(0)).toMatchObject({ origin: 'saved', mainId: 'mat', catIds: ['matvaror'], suggestion: undefined });
    expect(row(1).origin).toBe('saved');
    expect(row(2).origin).toBeUndefined(); // not a suggestion: untouched
    expect(store.flash()?.text).toBe('Remembered categories for 1 text.');
  });

  it('undo removes the rule and brings back the suggestion marks', async () => {
    await store.acceptSuggestions([0, 1]);
    await store.undoFlash();
    expect(api.deleteTitleDefault).toHaveBeenCalledWith('maxi ica sto');
    expect(rules).toEqual([]);
    expect(row(0).origin).toBe('suggested');
    expect(row(1).suggestion).toBeDefined();
  });

  it('skips a text whose rows were given different suggestions', async () => {
    store.importRows.update((rs) => rs!.map((r) => r.key === 1 ? { ...r, mainId: 'ovrigt', catIds: [] } : r));
    expect(await store.acceptSuggestions([0, 1])).toBe(0);
    expect(api.putTitleDefault).not.toHaveBeenCalled();
    expect(row(0).origin).toBe('suggested');
  });
});
