import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { TitleDefault } from '../models';
import { ruleKey } from './title-rules';

// Saving the "Remember" rules from the Manage categories page.
describe('TaskStore saved category rules', () => {
  let store: TaskStore;
  let saved: TitleDefault[];
  let calls: string[];
  const label = (match: string, amount: number | null) => (amount == null ? match : `${match} @${amount}`);

  beforeEach(() => {
    saved = [{ normalizedTitle: 'ica', mainId: 'mat', catIds: ['matvaror'], amount: null }];
    calls = [];
    const api = {
      getTitleDefaults: () => of(saved.map((d) => ({ ...d }))),
      putTitleDefault: (match: string, catIds: string[], mainId: string, amount: number | null = null) => {
        calls.push(`put ${label(match, amount)}`);
        const key = ruleKey({ normalizedTitle: match, amount });
        saved = [...saved.filter((d) => ruleKey(d) !== key), { normalizedTitle: match, mainId, catIds, amount }];
        return of(null);
      },
      deleteTitleDefault: (match: string, amount: number | null = null) => {
        calls.push(`delete ${label(match, amount)}`);
        const key = ruleKey({ normalizedTitle: match, amount });
        saved = saved.filter((d) => ruleKey(d) !== key);
        return of(null);
      },
    };
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    store.titleDefaults.set(saved);
  });

  const ica = { match: 'ica', amount: null };

  it('creates a rule, lower-cased and trimmed', async () => {
    expect(await store.saveTitleDefault(null, '  WILLYS ', null, 'mat', ['matvaror'])).toBeNull();
    expect(calls).toEqual(['put willys']);
    expect(store.titleDefaults().map((d) => d.normalizedTitle)).toEqual(['ica', 'willys']);
  });

  it('changes the categories of a rule in place', async () => {
    expect(await store.saveTitleDefault(ica, 'ica', null, 'mat', [])).toBeNull();
    expect(calls).toEqual(['put ica']);
    expect(store.titleDefaults()).toEqual([{ normalizedTitle: 'ica', mainId: 'mat', catIds: [], amount: null }]);
  });

  it('moves a rule when its text changes: new one first, then the old one goes', async () => {
    expect(await store.saveTitleDefault(ica, 'maxi ica', null, 'mat', ['matvaror'])).toBeNull();
    expect(calls).toEqual(['put maxi ica', 'delete ica']);
    expect(store.titleDefaults().map((d) => d.normalizedTitle)).toEqual(['maxi ica']);
  });

  it('refuses an empty text or one another rule already has', async () => {
    expect(await store.saveTitleDefault(null, '   ', null, 'mat', [])).toBe('Enter the text to look for in titles.');
    await store.saveTitleDefault(null, 'willys', null, 'mat', []);
    calls = [];
    expect(await store.saveTitleDefault({ match: 'willys', amount: null }, 'ICA', null, 'mat', [])).toContain('“ica”');
    expect(calls).toEqual([]);
  });

  it('keeps the same text as separate rules per amount', async () => {
    expect(await store.saveTitleDefault(null, 'Premie Förs.', -2500, 'spar', [])).toBeNull();
    expect(await store.saveTitleDefault(null, 'premie förs.', null, 'fors', [])).toBeNull();
    expect(store.titleDefaults().filter((d) => d.normalizedTitle === 'premie förs.').map((d) => d.amount))
      .toEqual([-2500, null]);
    // The same text and amount again is refused, naming the amount.
    expect(await store.saveTitleDefault(null, 'premie förs.', -2500, 'fors', [])).toContain('2,500.00');
  });

  it('moves a rule when only its amount changes', async () => {
    await store.saveTitleDefault(null, 'premie förs.', -140, 'fors', []);
    calls = [];
    expect(await store.saveTitleDefault({ match: 'premie förs.', amount: -140 }, 'premie förs.', -109, 'fors', [])).toBeNull();
    expect(calls).toEqual(['put premie förs. @-109', 'delete premie förs. @-140']);
  });

  it('asks before deleting, and deletes on confirm', async () => {
    store.askDeleteTitleDefault('ica');
    expect(store.confirm()?.message).toContain('ica');
    expect(calls).toEqual([]);
    await store.runConfirm();
    expect(calls).toEqual(['delete ica']);
    expect(store.titleDefaults()).toEqual([]);
  });

  it('deletes only the rule for that amount', async () => {
    await store.saveTitleDefault(null, 'ica', -50, 'mat', []);
    calls = [];
    store.askDeleteTitleDefault('ica', -50);
    expect(store.confirm()?.message).toContain('50.00');
    await store.runConfirm();
    expect(calls).toEqual(['delete ica @-50']);
    expect(store.titleDefaults().map((d) => d.amount)).toEqual([null]);
  });
});
