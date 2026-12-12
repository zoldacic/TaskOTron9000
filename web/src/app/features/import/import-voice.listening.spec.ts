import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ImportVoiceController } from './import-voice.controller';
import { TaskStore } from '../../core/task.store';
import { SpeechHandlers, SpeechService } from '../../core/speech.service';
import { ImportRow } from '../../models';

// Drives the listening loop the way the browser does — interim chunks, a final chunk, then the
// end of the phrase — to cover what the recogniser actually sends on Android.
describe('ImportVoiceController listening', () => {
  let handlers: SpeechHandlers | null;
  let starts: number;
  let rows: ReturnType<typeof signal<ImportRow[] | null>>;
  let voice: ImportVoiceController;

  beforeEach(() => {
    vi.useFakeTimers();
    handlers = null;
    starts = 0;
    rows = signal<ImportRow[] | null>([
      { key: 1, title: 'VATTENFALL', date: '2026-07-01', amount: -900, ok: true, mainId: 'hem', catIds: [], note: '' },
      { key: 2, title: 'ICA', date: '2026-07-02', amount: -200, ok: true, mainId: 'hem', catIds: [], note: '' },
    ]);
    const store = {
      mains: signal([{ id: 'hem', name: 'Hem' }, { id: 'mat', name: 'Mat' }]),
      subs: signal([{ id: 'el', mainId: 'hem', name: 'El', taskCount: 0 }]),
      importRows: rows,
      importSelected: signal<ReadonlySet<number>>(new Set()),
      importMainId: signal('hem'),
      voiceLang: signal('sv'),
      confirm: signal(null),
      importCat: signal(null),
      t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
      firstMainId: () => 'hem',
      mainName: (id: string) => ({ hem: 'Hem', mat: 'Mat' })[id] ?? '',
      subName: (id: string) => (id === 'el' ? 'El' : ''),
      voiceErrorMessage: (c: string) => `error ${c}`,
      setImportRowCats(keys: Iterable<number>, mainId: string, catIds: string[]) {
        const set = new Set(keys);
        rows.set(rows()!.map((r) => (set.has(r.key) ? { ...r, mainId, catIds } : r)));
      },
      setImportSelected() {},
    };
    const speech = {
      supported: true,
      start: (_lang: string, h: SpeechHandlers) => { handlers = h; starts++; return true; },
      stop() {},
      abort() { handlers = null; },
    };
    TestBed.configureTestingModule({
      providers: [{ provide: TaskStore, useValue: store }, { provide: SpeechService, useValue: speech }],
    });
    voice = TestBed.inject(ImportVoiceController);
    voice.setup(() => rows() ?? [], async () => 0);
    voice.start();
  });

  afterEach(() => {
    voice.stop();
    vi.useRealTimers();
  });

  /** One phrase: the chunks the recogniser sends, then its end. */
  async function phrase(...chunks: [text: string, final: boolean, alts?: string[]][]) {
    const h = handlers!;
    for (const [text, final, alts] of chunks) h.onTranscript(text, final, alts ?? []);
    h.onEnd();
    await Promise.resolve();
  }

  it('keeps a short word heard as an interim guess when the final result comes back empty', async () => {
    await phrase(['el', false], ['', true]);
    expect(rows()![0].catIds).toEqual(['el']);
    expect(voice.lastHeard()).toBe('el');
  });

  it('uses a lower guess when the best one is empty', async () => {
    await phrase(['', true, ['mat']]);
    expect(rows()![0].mainId).toBe('mat');
  });

  it('prefers the final result over earlier interim guesses', async () => {
    await phrase(['hen', false], ['hem', true]);
    expect(rows()![0]).toMatchObject({ mainId: 'hem', catIds: [] });
    expect(voice.lastHeard()).toBe('hem');
  });

  it('says so when speech was heard but no word made out, and keeps listening', async () => {
    handlers!.onError('no-match');
    handlers!.onEnd();
    expect(voice.feedback()).toEqual({ text: expect.stringContaining('noMatch'), tone: 'warn' });
    vi.advanceTimersByTime(200);
    expect(starts).toBe(2);
    expect(voice.active()).toBe(true);
  });

  it('listens again quietly after silence', async () => {
    handlers!.onError('no-speech');
    handlers!.onEnd();
    expect(voice.feedback()).toBeNull();
    vi.advanceTimersByTime(200);
    expect(starts).toBe(2);
  });

  it('turns off on a blocked microphone instead of retrying forever', () => {
    handlers!.onError('not-allowed');
    expect(voice.active()).toBe(false);
    expect(voice.error()).toBe('error not-allowed');
  });
});
