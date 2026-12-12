import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ImportVoiceController } from './import-voice.controller';
import { TaskStore } from '../../core/task.store';
import { SpeechService } from '../../core/speech.service';
import { ImportRow, Main, Sub } from '../../models';

// A stand-in for TaskStore holding just the import state the controller touches, with the
// same row semantics as the real methods. No HTTP, no microphone.
function fakeStore() {
  const mains: Main[] = [{ id: 'fordon', name: 'Fordon' }, { id: 'hem', name: 'Hem' }];
  const subs: Sub[] = [
    { id: 'tankning', mainId: 'fordon', name: 'Tankning', taskCount: 0 },
    { id: 'el', mainId: 'hem', name: 'El', taskCount: 0 },
    { id: 'larm', mainId: 'hem', name: 'Larm', taskCount: 0 },
  ];
  const row = (key: number, title: string, amount: number | null): ImportRow =>
    ({ key, title, date: '2026-07-01', amount, ok: true, mainId: 'fordon', catIds: [], note: '' });
  const s = {
    mains: signal(mains),
    subs: signal(subs),
    importRows: signal<ImportRow[] | null>([
      row(1, 'SHELL', -500), row(2, 'ICA', -842.5), row(3, 'SHELL', -300), row(4, 'NO AMOUNT', null),
    ]),
    importSelected: signal<ReadonlySet<number>>(new Set()),
    importMainId: signal<string | null>('fordon'),
    dupCount: 0,
    importSelectedDuplicates: () => s.dupCount,
    voiceLang: signal<'en' | 'sv'>('sv'),
    remembered: [] as { title: string; mainId: string; catIds: string[] }[],
    // Echo the key and params, so assertions can see what was said without the dictionaries.
    t: (key: string, p?: Record<string, string | number>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    firstMainId: () => 'fordon',
    mainName: (id: string | null) => mains.find((m) => m.id === id)?.name ?? '',
    subName: (id: string) => subs.find((x) => x.id === id)?.name ?? '',
    setVoiceLang: (l: 'en' | 'sv') => s.voiceLang.set(l),
    voiceErrorMessage: (code: string) => `error ${code}`,
    setImportRowCats(keys: Iterable<number>, mainId: string, catIds: string[]) {
      const set = new Set(keys);
      s.importRows.set(s.importRows()!.map((r) => (set.has(r.key) ? { ...r, mainId, catIds } : r)));
    },
    setImportSelected(keys: Iterable<number>, on: boolean) {
      const next = new Set(s.importSelected());
      for (const k of keys) { if (on) next.add(k); else next.delete(k); }
      s.importSelected.set(next);
    },
    removeImportRows(keys: Iterable<number>) {
      const drop = new Set(keys);
      s.importRows.set(s.importRows()!.filter((r) => !drop.has(r.key)));
    },
    setImportRowNote(key: number, note: string) {
      s.importRows.set(s.importRows()!.map((r) => (r.key === key ? { ...r, note } : r)));
    },
    splitImportRow(key: number, a: number) {
      const rows = s.importRows()!;
      const orig = rows.find((r) => r.key === key)!;
      const b = Math.round((orig.amount! - a) * 100) / 100;
      const keyB = Math.max(...rows.map((r) => r.key)) + 1;
      s.importRows.set(rows.flatMap((r) => (r.key === key ? [{ ...r, amount: a }, { ...r, key: keyB, amount: b }] : [r])));
      return { keyB, a, b };
    },
    async rememberImportDefault(title: string, mainId: string, catIds: string[]) {
      s.remembered.push({ title, mainId, catIds });
    },

    // The "Assign categories" dialog and the confirm question, as the real store behaves.
    confirm: signal<{ run: () => void | Promise<void> } | null>(null),
    importCat: signal<{ key: number; title: string; match: string; mainId: string; catIds: string[]; note: string; applyAll: boolean; remember: boolean } | null>(null),
    openImportCat(key: number) {
      const r = s.importRows()!.find((x) => x.key === key)!;
      s.importCat.set({ key, title: r.title, match: r.title, mainId: r.mainId!, catIds: [...r.catIds], note: r.note, applyAll: false, remember: false });
    },
    setImportCatMain(mainId: string) { s.importCat.update((c) => c && { ...c, mainId }); },
    setImportCatNote(note: string) { s.importCat.update((c) => c && { ...c, note }); },
    setImportCatFlag(k: 'applyAll' | 'remember', v: boolean) { s.importCat.update((c) => c && { ...c, [k]: v }); },
    toggleImportCat(id: string) {
      const c = s.importCat()!;
      const has = c.catIds.includes(id);
      const catIds = has ? c.catIds.filter((x) => x !== id) : [...c.catIds, id];
      s.importCat.set({ ...c, catIds });
      const owner = subs.find((x) => x.id === id)!.mainId;
      if (!has && catIds.length === 1 && owner !== c.mainId) {
        s.confirm.set({ run: () => s.importCat.update((cur) => cur && { ...cur, mainId: owner }) });
      }
    },
    async saveImportCat() {
      const c = s.importCat()!;
      const apply = () => { s.setImportRowCats([c.key], s.importCat()!.mainId, s.importCat()!.catIds); s.importCat.set(null); };
      const mainHasSubs = subs.some((x) => x.mainId === c.mainId);
      if (mainHasSubs && !c.catIds.some((id) => subs.find((x) => x.id === id)?.mainId === c.mainId)) {
        s.confirm.set({ run: apply });
        return;
      }
      apply();
    },
    cancelConfirm() { s.confirm.set(null); },
    async runConfirm() { const c = s.confirm(); s.confirm.set(null); await c?.run(); },
  };
  return s;
}

describe('ImportVoiceController', () => {
  let store: ReturnType<typeof fakeStore>;
  let voice: ImportVoiceController;
  let imported: number;

  beforeEach(() => {
    store = fakeStore();
    imported = 0;
    TestBed.configureTestingModule({
      providers: [
        ImportVoiceController,
        { provide: TaskStore, useValue: store },
        { provide: SpeechService, useValue: { supported: false, start: () => false, stop() {}, abort() {} } },
      ],
    });
    voice = TestBed.inject(ImportVoiceController);
    voice.setup(() => store.importRows() ?? [], async () => {
      imported = store.importSelected().size;
      store.importRows.set(null);
      return imported;
    });
  });

  const row = (key: number) => store.importRows()!.find((r) => r.key === key)!;

  it('starts on the first row, sets a category, ticks the row and moves on', async () => {
    expect(voice.current()?.key).toBe(1);
    await voice.handle('el');
    expect(row(1)).toMatchObject({ mainId: 'hem', catIds: ['el'] });
    expect(store.importSelected().has(1)).toBe(true);
    expect(voice.current()?.key).toBe(2);
    expect(voice.feedback()?.text).toContain('Hem › El');
  });

  it('adds a subcategory with "också" and stays on the row', async () => {
    await voice.handle('el');
    await voice.handle('tillbaka');
    await voice.handle('också larm');
    expect(row(1).catIds).toEqual(['el', 'larm']);
    expect(voice.current()?.key).toBe(1);
  });

  it('applies to every row with the same title and remembers when asked', async () => {
    await voice.handle('tankning för alla kom ihåg');
    expect(row(1).catIds).toEqual(['tankning']);
    expect(row(3).catIds).toEqual(['tankning']);
    expect(row(2).catIds).toEqual([]);
    expect(store.remembered).toEqual([{ title: 'SHELL', mainId: 'fordon', catIds: ['tankning'] }]);
  });

  it('moves by number, by title and step by step', async () => {
    await voice.handle('rad 3');
    expect(voice.current()?.key).toBe(3);
    await voice.handle('gå till ica');
    expect(voice.current()?.key).toBe(2);
    await voice.handle('nästa');
    expect(voice.current()?.key).toBe(3);
    await voice.handle('rad 9');
    expect(voice.feedback()?.tone).toBe('warn');
    expect(voice.current()?.key).toBe(3);
  });

  it('splits with the row’s sign, and refuses too large an amount', async () => {
    await voice.handle('rad 2');
    await voice.handle('dela 300 kronor');
    expect(row(2).amount).toBe(-300);
    expect(row(5).amount).toBe(-542.5);
    await voice.handle('dela 5000');
    expect(voice.feedback()?.text).toContain('splitInvalid');
    // The split pushed the rows below it down one, so find this one by name.
    await voice.handle('gå till no amount');
    await voice.handle('dela 10');
    expect(voice.feedback()?.text).toContain('splitNoAmount');
  });

  it('skips, removes and takes notes', async () => {
    await voice.handle('markera');
    expect(store.importSelected().has(1)).toBe(true);
    await voice.handle('tillbaka');
    await voice.handle('hoppa över');
    expect(store.importSelected().has(1)).toBe(false);
    expect(voice.current()?.key).toBe(2);
    await voice.handle('anteckning Julklapp');
    expect(row(2).note).toBe('Julklapp');
    await voice.handle('ta bort');
    expect(store.importRows()!.some((r) => r.key === 2)).toBe(false);
    expect(voice.current()?.key).toBe(3);
  });

  it('undoes the last change', async () => {
    await voice.handle('el');
    await voice.handle('ångra');
    expect(row(1).catIds).toEqual([]);
    expect(store.importSelected().size).toBe(0);
    expect(voice.current()?.key).toBe(1);
    await voice.handle('ångra');
    expect(voice.feedback()?.text).toContain('nothingToUndo');
  });

  it('imports only after a yes', async () => {
    await voice.handle('importera');
    expect(voice.feedback()?.text).toContain('nothingSelected');

    await voice.handle('el');
    await voice.handle('importera');
    expect(voice.confirmingImport()).toBe(true);
    await voice.handle('nej');
    expect(imported).toBe(0);

    await voice.handle('importera');
    await voice.handle('ja');
    expect(imported).toBe(1);
  });

  it('names rows that already exist in the import question', async () => {
    store.dupCount = 1;
    await voice.handle('el');
    await voice.handle('importera');
    expect(voice.feedback()).toEqual({ text: expect.stringContaining('confirmImportDup {"count":1,"dups":1}'), tone: 'warn' });
    await voice.handle('ja');
    expect(imported).toBe(1);
  });

  it('runs a different command instead of importing when the answer is not yes', async () => {
    await voice.handle('el');
    await voice.handle('importera');
    await voice.handle('tillbaka');
    expect(voice.confirmingImport()).toBe(false);
    expect(imported).toBe(0);
    expect(voice.current()?.key).toBe(1);
  });

  describe('the category dialog', () => {
    it('opens for the highlighted row, toggles by name and saves to the next row', async () => {
      await voice.handle('rad 2');
      await voice.handle('redigera kategorier');
      expect(store.importCat()?.key).toBe(2);
      await voice.handle('tankning');
      expect(store.importCat()?.catIds).toEqual(['tankning']);
      expect(voice.feedback()?.text).toContain('Fordon › Tankning');
      await voice.handle('tankning'); // again: unticks, like a second click
      expect(store.importCat()?.catIds).toEqual([]);
      await voice.handle('tankning');
      await voice.handle('spara');
      expect(store.importCat()).toBeNull();
      expect(row(2).catIds).toEqual(['tankning']);
      expect(store.importSelected().has(2)).toBe(true);
      expect(voice.current()?.key).toBe(3);
    });

    it('answers the "switch main category?" question by voice', async () => {
      await voice.handle('kategorier');
      await voice.handle('el'); // a Hem sub while the row's main is Fordon
      expect(store.confirm()).not.toBeNull();
      await voice.handle('nästa'); // not an answer: the question stays
      expect(voice.feedback()?.text).toContain('confirmWaiting');
      await voice.handle('ja');
      expect(store.confirm()).toBeNull();
      expect(store.importCat()?.mainId).toBe('hem');
    });

    it('sets the main category when one is named', async () => {
      await voice.handle('kategorier');
      await voice.handle('hem el');
      expect(store.confirm()).toBeNull();
      expect(store.importCat()).toMatchObject({ mainId: 'hem', catIds: ['el'] });
    });

    it('asks before saving without a subcategory, and saves on yes', async () => {
      await voice.handle('kategorier');
      await voice.handle('klar');
      expect(store.confirm()).not.toBeNull();
      await voice.handle('ja');
      expect(store.importCat()).toBeNull();
      expect(voice.current()?.key).toBe(2);
    });

    it('closes on "avbryt" without changing the row or leaving an undo step', async () => {
      await voice.handle('kategorier');
      await voice.handle('tankning');
      await voice.handle('avbryt');
      expect(store.importCat()).toBeNull();
      expect(row(1).catIds).toEqual([]);
      await voice.handle('ångra');
      expect(voice.feedback()?.text).toContain('nothingToUndo');
    });

    it('can be undone after saving', async () => {
      await voice.handle('kategorier');
      await voice.handle('tankning');
      await voice.handle('spara');
      await voice.handle('ångra');
      expect(row(1).catIds).toEqual([]);
      expect(voice.current()?.key).toBe(1);
    });

    it('takes flags and a note, and explains what it understands', async () => {
      await voice.handle('kategorier');
      await voice.handle('kom ihåg');
      await voice.handle('för alla');
      await voice.handle('anteckning Jul');
      expect(store.importCat()).toMatchObject({ remember: true, applyAll: true, note: 'Jul' });
      await voice.handle('banan');
      expect(voice.feedback()?.text).toContain('dialogUnknown');
    });
  });

  it('falls back to the recogniser’s next guess when the best one means nothing', async () => {
    await voice.handle('Mel', ['el', 'Mell']);
    expect(row(1).catIds).toEqual(['el']);
    expect(voice.lastHeard()).toBe('el');
  });

  it('keeps the best guess when it already means something', async () => {
    await voice.handle('larm', ['el']);
    expect(row(1).catIds).toEqual(['larm']);
  });

  it('scrolls without moving the highlight or dropping the import question', async () => {
    await voice.handle('el');
    await voice.handle('importera');
    await voice.handle('scrolla ner');
    expect(voice.current()?.key).toBe(2);
    expect(voice.confirmingImport()).toBe(true);
    await voice.handle('ja');
    expect(imported).toBe(1);
  });

  it('says when it did not understand', async () => {
    await voice.handle('banana split');
    expect(voice.feedback()).toEqual({ text: expect.stringContaining('unknown'), tone: 'warn' });
  });

  it('reports an unsupported browser instead of turning on', () => {
    voice.start();
    expect(voice.active()).toBe(false);
    expect(voice.error()).toBe('import.voice.unsupported');
  });
});
