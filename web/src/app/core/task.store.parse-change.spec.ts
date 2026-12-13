import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';

// Parse is offered only when it would change the preview.
describe('TaskStore parseWouldChange', () => {
  let store: TaskStore;
  const parsed = [{ key: 0, title: 'ICA', date: '2026-12-01', amount: -1, ok: true, catIds: [], mainId: null }];

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: { parseImport: () => of(parsed) } }] });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'm', name: 'M' }]);
  });

  it('is off without text, on with text and no preview', () => {
    expect(store.parseWouldChange()).toBe(false);
    store.importText.set('2026-12-01 ICA -1');
    expect(store.parseWouldChange()).toBe(true);
  });

  it('is off once the text is parsed, and on again when the text or the duplicates choice changes', async () => {
    store.importText.set('2026-12-01 ICA -1');
    await store.parseImport();
    expect(store.parseWouldChange()).toBe(false);
    store.importText.set('2026-12-01 ICA -1\n2026-12-02 COOP -2');
    expect(store.parseWouldChange()).toBe(true);
    await store.parseImport();
    store.setImportSkipDuplicates(true);
    expect(store.parseWouldChange()).toBe(true);
  });

  it('is on again after the preview is cleared', async () => {
    store.importText.set('2026-12-01 ICA -1');
    await store.parseImport();
    store.importRows.set(null);
    expect(store.parseWouldChange()).toBe(true);
  });
});
