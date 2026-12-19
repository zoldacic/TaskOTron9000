import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { Categories } from '../models';

// Adding a subcategory right in the import row's categorise dialog: created, then selected.
describe('TaskStore new subcategory while categorising an import row', () => {
  let store: TaskStore;
  let cats: Categories;
  const api = {
    parseImport: () => of([{ key: 0, title: 'ICA KVANTUM', date: '2026-12-01', amount: -250, ok: true, catIds: [], mainId: null }]),
    getTitleDefaults: () => of([]),
    getCategories: () => of(structuredClone(cats)),
    addSub: vi.fn((mainId: string, name: string) => {
      const sub = { id: 's' + (cats.subs.length + 1), mainId, name, taskCount: 0 };
      cats.subs.push(sub);
      return of(sub);
    }),
  };

  beforeEach(async () => {
    localStorage.clear();
    api.addSub.mockClear();
    cats = { mains: [{ id: 'mat', name: 'Mat' }], subs: [{ id: 's1', mainId: 'mat', name: 'Lunch', taskCount: 0 }] };
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    await store.refreshCategories();
    store.setImportMain('mat');
    await store.parseImport();
    store.openImportCat(0);
  });

  it('creates it under that main and selects it for the row', async () => {
    expect(await store.addImportSub('mat', '  Matbutik ')).toBe(true);
    expect(api.addSub).toHaveBeenCalledWith('mat', 'Matbutik');
    expect(store.subsOf('mat').map((s) => s.name)).toContain('Matbutik');
    expect(store.importCat()?.catIds).toEqual(['s2']);
  });

  it('selects an existing one with the same name instead of making a twin', async () => {
    expect(await store.addImportSub('mat', 'lunch')).toBe(true);
    expect(api.addSub).not.toHaveBeenCalled();
    expect(store.importCat()?.catIds).toEqual(['s1']);
  });

  it('ignores a blank name and says so when the server fails', async () => {
    expect(await store.addImportSub('mat', '  ')).toBe(false);
    api.addSub.mockReturnValueOnce(throwError(() => new Error('down')));
    const notify = vi.spyOn(store, 'notify');
    expect(await store.addImportSub('mat', 'Kiosk')).toBe(false);
    expect(notify).toHaveBeenCalledWith('Could not add the subcategory.');
    expect(store.importCat()?.catIds).toEqual([]);
  });
});
