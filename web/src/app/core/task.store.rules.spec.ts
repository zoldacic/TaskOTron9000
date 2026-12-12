import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { TitleDefault } from '../models';

// Saving the "Remember" rules from the Manage categories page.
describe('TaskStore saved category rules', () => {
  let store: TaskStore;
  let saved: TitleDefault[];
  let calls: string[];

  beforeEach(() => {
    saved = [{ normalizedTitle: 'ica', mainId: 'mat', catIds: ['matvaror'] }];
    calls = [];
    const api = {
      getTitleDefaults: () => of(saved.map((d) => ({ ...d }))),
      putTitleDefault: (match: string, catIds: string[], mainId: string) => {
        calls.push(`put ${match}`);
        saved = [...saved.filter((d) => d.normalizedTitle !== match), { normalizedTitle: match, mainId, catIds }];
        return of(null);
      },
      deleteTitleDefault: (match: string) => {
        calls.push(`delete ${match}`);
        saved = saved.filter((d) => d.normalizedTitle !== match);
        return of(null);
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    store.titleDefaults.set(saved);
  });

  it('creates a rule, lower-cased and trimmed', async () => {
    expect(await store.saveTitleDefault(null, '  WILLYS ', 'mat', ['matvaror'])).toBeNull();
    expect(calls).toEqual(['put willys']);
    expect(store.titleDefaults().map((d) => d.normalizedTitle)).toEqual(['ica', 'willys']);
  });

  it('changes the categories of a rule in place', async () => {
    expect(await store.saveTitleDefault('ica', 'ica', 'mat', [])).toBeNull();
    expect(calls).toEqual(['put ica']);
    expect(store.titleDefaults()).toEqual([{ normalizedTitle: 'ica', mainId: 'mat', catIds: [] }]);
  });

  it('moves a rule when its text changes: new one first, then the old one goes', async () => {
    expect(await store.saveTitleDefault('ica', 'maxi ica', 'mat', ['matvaror'])).toBeNull();
    expect(calls).toEqual(['put maxi ica', 'delete ica']);
    expect(store.titleDefaults().map((d) => d.normalizedTitle)).toEqual(['maxi ica']);
  });

  it('refuses an empty text or one another rule already has', async () => {
    expect(await store.saveTitleDefault(null, '   ', 'mat', [])).toBe('Enter the text to look for in titles.');
    await store.saveTitleDefault(null, 'willys', 'mat', []);
    calls = [];
    expect(await store.saveTitleDefault('willys', 'ICA', 'mat', [])).toContain('“ica”');
    expect(calls).toEqual([]);
  });

  it('asks before deleting, and deletes on confirm', async () => {
    store.askDeleteTitleDefault('ica');
    expect(store.confirm()?.message).toContain('ica');
    expect(calls).toEqual([]);
    await store.runConfirm();
    expect(calls).toEqual(['delete ica']);
    expect(store.titleDefaults()).toEqual([]);
  });
});
