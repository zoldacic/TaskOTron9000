import { TestBed } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { ImportClaudeSuggestion } from '../models';
import { ApiService } from './api.service';
import { textForClaude } from './import-claude';
import { TaskStore } from './task.store';

// "Ask Claude": categories for the preview rows nothing else could place.
describe('TaskStore ask Claude about import rows', () => {
  let store: TaskStore;
  const row = (key: number, title: string) => ({ key, title, date: '2026-12-01', amount: -100, ok: true, catIds: [], mainId: null });
  const api = {
    parseImport: () => of([
      row(0, 'OKQ8 SOLNA/26-12-01'), row(1, 'OKQ8 SOLNA/26-12-05'), row(2, 'Swish Anna Ek 0701234567'), row(3, 'XYZZY'),
    ]),
    getTitleDefaults: () => of([]),
    getAskStatus: () => of({ configured: true, model: 'm' }),
    suggestImport: vi.fn(),
  };
  const okq8: ImportClaudeSuggestion = { title: 'OKQ8 SOLNA', mainId: 'bil', catIds: ['tank', 'gone'], merchant: 'Bensinstation' };

  beforeEach(async () => {
    localStorage.clear();
    api.suggestImport.mockReset().mockReturnValue(of([okq8]));
    TestBed.configureTestingModule({ providers: [{ provide: ApiService, useValue: api }] });
    store = TestBed.inject(TaskStore);
    store.mains.set([{ id: 'ovrigt', name: 'Övrigt' }, { id: 'bil', name: 'Bil' }]);
    store.subs.set([{ id: 'tank', mainId: 'bil', name: 'Tankning', taskCount: 0 }]);
    store.setImportMain('ovrigt');
    await store.parseImport();
    store.openImportClaude();
  });

  const find = (key: number) => store.importRows()!.find((r) => r.key === key)!;

  it('leaves out dates and long numbers', () => {
    expect(textForClaude('Swish Anna 070-123 45 67')).toBe('Swish Anna');
    expect(textForClaude('ICA 1234 NACKA/26-12-01')).toBe('ICA 1234 NACKA');
  });

  it('lists each text once, with possible private payments unticked', () => {
    expect(store.importClaude()!.texts).toEqual([
      { text: 'OKQ8 SOLNA', keys: [0, 1], on: true },
      { text: 'Swish Anna Ek', keys: [2], on: false },
      { text: 'XYZZY', keys: [3], on: true },
    ]);
  });

  it('sends only the ticked texts and marks the answers as suggestions', async () => {
    await store.sendImportClaude();
    expect(api.suggestImport.mock.calls).toEqual([[['OKQ8 SOLNA', 'XYZZY']]]);
    for (const key of [0, 1]) {
      expect(find(key)).toMatchObject({
        origin: 'suggested', mainId: 'bil', catIds: ['tank'], mainFromBatch: false, suggestion: { merchant: 'Bensinstation' },
      });
    }
    expect(find(3)).toMatchObject({ mainId: 'ovrigt', mainFromBatch: true });
    expect(store.importClaude()).toBeNull();
    expect(store.flash()?.text).toBe('Claude suggested categories for 1 of 2 texts.');
  });

  it('keeps the dialog open with a message when it fails', async () => {
    api.suggestImport.mockReturnValue(throwError(() => new Error('502')));
    await store.sendImportClaude();
    expect(store.importClaude()).toMatchObject({ busy: false, failed: true });
    expect(find(0).origin).toBeUndefined();
  });

  it('cancelling while waiting stops the request and changes nothing', async () => {
    const answer = new Subject<ImportClaudeSuggestion[]>();
    api.suggestImport.mockReturnValue(answer);
    const sending = store.sendImportClaude();
    expect(store.importClaude()!.busy).toBe(true);
    store.cancelImportClaude();
    await sending;
    expect(answer.observed).toBe(false);
    expect(store.importClaude()).toBeNull();
    expect(find(0).origin).toBeUndefined();
  });
});
