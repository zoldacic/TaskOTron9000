import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';

// "Delete selected" in the import preview asks before dropping rows.
describe('TaskStore confirm before deleting import rows', () => {
  let store: TaskStore;
  const parsed = [0, 1, 2].map((key) => ({ key, title: `ROW ${key}`, date: '2026-01-02', amount: -10, ok: true, catIds: [], mainId: null }));

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [{ provide: ApiService, useValue: { parseImport: () => of(parsed), getTitleDefaults: () => of([]) } }],
    });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'm', name: 'M' }]);
    store.subs.set([]);
    await store.parseImport();
  });

  it('removes nothing until confirmed, then removes the rows', async () => {
    store.confirmRemoveImportRows([0, 2]);
    expect(store.confirm()?.title).toContain('2');
    expect(store.importRows()!.length).toBe(3);
    await store.runConfirm();
    expect(store.importRows()!.map((r) => r.key)).toEqual([1]);
  });

  it('cancelling keeps the rows', () => {
    store.confirmRemoveImportRows([1]);
    store.confirm.set(null);
    expect(store.importRows()!.length).toBe(3);
  });

  it('asks nothing when no row is selected', () => {
    store.confirmRemoveImportRows([]);
    expect(store.confirm()).toBeNull();
  });
});
