import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { TaskStore } from './task.store';
import { ApiService } from './api.service';
import { TitleAlias } from '../models';

// Readable names: the dialog's prefill, saving (incl. changing the text), and delete with undo.
describe('TaskStore aliases', () => {
  let store: TaskStore;
  let saved: TitleAlias[];
  const api = {
    getTitleAliases: () => of(saved.map((a) => ({ ...a }))),
    putTitleAlias: vi.fn((match: string, name: string) => {
      const m = match.trim().toLowerCase();
      saved = saved.filter((a) => a.match !== m).concat({ match: m, name: name.trim() });
      return of({ match: m, name });
    }),
    deleteTitleAlias: vi.fn((match: string) => { saved = saved.filter((a) => a.match !== match); return of(undefined); }),
  };

  beforeEach(async () => {
    saved = [];
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    await store.refreshTitleAliases();
  });

  it('prefills a phone number, or the text without its purchase date', () => {
    store.openAlias({ title: '46704200216' });
    expect(store.aliasDialog()).toMatchObject({ original: null, match: '46704200216', name: '' });
    store.openAlias({ title: 'MAXI ICA STO/26-06-03' });
    expect(store.aliasDialog()?.match).toBe('MAXI ICA STO');
  });

  it('saves a name, shows it for the title, and edits it when opened again', async () => {
    store.openAlias({ title: '46704200216' });
    store.patchAlias({ match: '070-420 02 16', name: 'Mamma' });
    await store.saveAlias();
    expect(store.aliasDialog()).toBeNull();
    expect(store.aliasOf('46704200216')).toBe('Mamma');
    store.openAlias({ title: '46704200216' });
    expect(store.aliasDialog()).toMatchObject({ original: '070-420 02 16', name: 'Mamma' });
  });

  it('changing the text replaces the old alias', async () => {
    saved = [{ match: 'ok-q8', name: 'OKQ8' }];
    await store.refreshTitleAliases();
    store.openAlias({ alias: store.titleAliases()[0] });
    store.patchAlias({ match: 'ok-q8 bank' });
    await store.saveAlias();
    expect(saved).toEqual([{ match: 'ok-q8 bank', name: 'OKQ8' }]);
  });

  it('refuses a text that already has a name', async () => {
    saved = [{ match: 'ica', name: 'Food' }];
    await store.refreshTitleAliases();
    store.openAlias();
    store.patchAlias({ match: 'ICA', name: 'Other' });
    await store.saveAlias();
    expect(store.aliasDialog()?.error).toContain('ICA');
    expect(saved).toEqual([{ match: 'ica', name: 'Food' }]);
  });

  it('delete can be undone', async () => {
    saved = [{ match: 'ica', name: 'Food' }];
    await store.refreshTitleAliases();
    await store.deleteAlias(store.titleAliases()[0]);
    expect(store.aliasOf('ICA NARA')).toBeNull();
    await store.undoFlash();
    expect(store.aliasOf('ICA NARA')).toBe('Food');
  });
});
