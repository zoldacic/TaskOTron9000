import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { TitleDefault } from '../models';

// The categorise dialog's "only when the amount is exactly …" option.
describe('TaskStore import category limited to one amount', () => {
  let store: TaskStore;
  let puts: unknown[][];
  let deletes: unknown[][];
  let defaults: TitleDefault[];
  const parsed = [
    { key: 0, title: 'PREMIE FÖRS.', date: '2026-01-02', amount: -2500, ok: true, catIds: [], mainId: null },
    { key: 1, title: 'PREMIE FÖRS.', date: '2026-01-02', amount: -2500, ok: true, catIds: [], mainId: null },
    { key: 2, title: 'PREMIE FÖRS.', date: '2026-01-02', amount: -109, ok: true, catIds: [], mainId: null },
  ];

  beforeEach(async () => {
    localStorage.clear();
    puts = []; deletes = [];
    defaults = [];
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        parseImport: () => of(parsed),
        getTitleDefaults: () => of(defaults),
        putTitleDefault: (...a: unknown[]) => { puts.push(a); return of(null); },
        deleteTitleDefault: (...a: unknown[]) => { deletes.push(a); return of(null); },
      } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'spar', name: 'Sparande' }, { id: 'fors', name: 'Försäkringar' }]);
    store.subs.set([]);
    store.setImportMain('fors');
    await store.parseImport();
  });

  const main = (key: number) => store.importRows()!.find((r) => r.key === key)!.mainId;

  it('applies to all rows with the same text and amount, and remembers the amount', async () => {
    store.openImportCat(0);
    store.importCat.set({ ...store.importCat()!, mainId: 'spar', applyAll: true, remember: true, onlyAmount: true });
    await store.saveImportCat();
    expect([main(0), main(1), main(2)]).toEqual(['spar', 'spar', 'fors']);
    expect(puts).toEqual([['premie förs.', [], 'spar', -2500]]);
  });

  it('without the option, applies to every row with the text and remembers it for any amount', async () => {
    store.openImportCat(0);
    store.importCat.set({ ...store.importCat()!, mainId: 'spar', applyAll: true, remember: true, onlyAmount: false });
    await store.saveImportCat();
    expect([main(0), main(1), main(2)]).toEqual(['spar', 'spar', 'spar']);
    expect(puts).toEqual([['premie förs.', [], 'spar', null]]);
  });

  it('re-opening a row filled by an amount rule keeps the amount option on', () => {
    store.titleDefaults.set([{ normalizedTitle: 'premie förs.', mainId: 'spar', catIds: [], amount: -2500 }]);
    store.openImportCat(0);
    expect(store.importCat()).toMatchObject({ remember: true, onlyAmount: true, amount: -2500 });
    store.openImportCat(2);
    expect(store.importCat()).toMatchObject({ remember: false, onlyAmount: false, amount: -109 });
  });
});

describe('TaskStore import category dialog opened for a group', () => {
  it('starts with Apply to all on and the group text as the match', async () => {
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: {
        parseImport: () => of([{ key: 0, title: 'ICA/26-01-02', date: '2026-01-02', amount: -1, ok: true, catIds: [], mainId: null }]),
        getTitleDefaults: () => of([]),
      } }],
    });
    const store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'mat', name: 'Mat' }]);
    await store.parseImport();
    store.openImportCat(0, { applyAll: true, match: 'ICA' });
    expect(store.importCat()).toMatchObject({ applyAll: true, match: 'ICA', title: 'ICA/26-01-02' });
  });
});
