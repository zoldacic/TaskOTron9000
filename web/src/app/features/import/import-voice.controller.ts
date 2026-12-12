import { Injectable, computed, inject, signal } from '@angular/core';
import { TaskStore } from '../../core/task.store';
import { SpeechService } from '../../core/speech.service';
import { ImportVoiceCommand, parseImportVoice } from '../../core/import-voice';
import { fmtMoney } from '../../core/money-util';
import { Lang } from '../../core/i18n/types';
import { ImportRow } from '../../models';
import { TranslationKey } from '../../core/i18n/en';

/** Recognition errors that will only repeat if we keep restarting — voice turns off instead. */
/** Guesses asked of the recogniser per phrase; the extra ones rescue misheard short names. */
const ALTERNATIVES = 5;

const FATAL = new Set(['not-allowed', 'service-not-allowed', 'audio-capture', 'language-not-supported', 'bad-grammar', 'network']);

interface Snapshot {
  rows: ImportRow[] | null;
  selected: ReadonlySet<number>;
  cursor: number | null;
}

export interface VoiceFeedback {
  text: string;
  tone: 'ok' | 'warn';
}

/**
 * Voice control for the bank-import preview. Listens in a loop — the browser ends each
 * recognition at a pause (and Android always does), so it restarts after every phrase until
 * turned off — and turns each phrase into a change to the "current" row.
 *
 * It works on the rows in the order the view shows them (sorted and filtered), handed in by
 * `setup`, so "next" and "row 5" mean what the user sees. While the "Assign categories" dialog
 * or a confirmation is open, phrases go to that instead. Nothing is saved to the server except
 * "remember" (a title default) and a confirmed "import".
 *
 * Root-provided so the dialogs (mounted in the app shell, outside the import view) can show
 * what was heard; the import view turns it off when it is destroyed.
 */
@Injectable({ providedIn: 'root' })
export class ImportVoiceController {
  private store = inject(TaskStore);
  private speech = inject(SpeechService);

  /** Voice mode is on (it may be between two phrases, so not necessarily listening). */
  readonly active = signal(false);
  readonly listening = signal(false);
  /** The phrase being heard right now, interim results included. */
  readonly interim = signal('');
  readonly lastHeard = signal<string | null>(null);
  readonly feedback = signal<VoiceFeedback | null>(null);
  readonly error = signal<string | null>(null);
  /** "Import N rows?" is waiting for a yes or no. */
  readonly confirmingImport = signal(false);
  private readonly cursorKey = signal<number | null>(null);

  private orderFn: () => ImportRow[] = () => [];
  private commitFn: () => Promise<number> = async () => 0;
  private undoStack: Snapshot[] = [];
  private heardFinal = '';
  /** The last non-empty thing heard in this phrase, interim or final. */
  private heardBest = '';
  private heardAlternatives: string[] = [];
  private restartTimer: ReturnType<typeof setTimeout> | null = null;

  /** The highlighted row: the cursor if it is still shown, else the first row. */
  readonly current = computed<ImportRow | null>(() => {
    const rows = this.orderFn();
    const key = this.cursorKey();
    return rows.find((r) => r.key === key) ?? rows[0] ?? null;
  });
  readonly currentKey = computed(() => (this.active() ? this.current()?.key ?? null : null));

  /** The row the category dialog was opened for by voice; null when voice didn't open it. */
  private dialogKey: number | null = null;

  get supported(): boolean {
    return this.speech.supported;
  }

  /** The rows as shown, and how to import (returns the number imported). */
  setup(order: () => ImportRow[], commit: () => Promise<number>): void {
    this.orderFn = order;
    this.commitFn = commit;
  }

  toggle(): void {
    if (this.active()) this.stop();
    else this.start();
  }

  start(): void {
    this.error.set(null);
    this.feedback.set(null);
    this.lastHeard.set(null);
    this.confirmingImport.set(false);
    this.undoStack = [];
    if (!this.speech.supported) {
      this.error.set(this.store.t('import.voice.unsupported'));
      return;
    }
    this.cursorKey.set(this.current()?.key ?? null);
    this.active.set(true);
    this.listen();
  }

  stop(): void {
    this.active.set(false);
    this.confirmingImport.set(false);
    if (this.restartTimer) clearTimeout(this.restartTimer);
    this.restartTimer = null;
    this.speech.abort();
    this.listening.set(false);
    this.interim.set('');
  }

  /** Change the spoken language; the recogniser's language is fixed per phrase, so restart it. */
  setLang(lang: Lang): void {
    this.store.setVoiceLang(lang);
    if (this.active()) {
      this.speech.abort();
      this.listening.set(false);
      this.listen();
    }
  }

  private listen(): void {
    if (!this.active()) return;
    this.heardFinal = '';
    this.heardBest = '';
    this.heardAlternatives = [];
    this.interim.set('');
    const started = this.speech.start(this.store.voiceLang(), {
      onTranscript: (text, final, alternatives) => {
        // Chrome on Android often shows a short word as an interim guess ("el") and then sends
        // an EMPTY final result. Never let an empty chunk wipe out what was already heard.
        const said = text.trim() || alternatives[0]?.trim() || '';
        if (said) {
          this.heardBest = said;
          this.interim.set(said);
        }
        if (alternatives.length) this.heardAlternatives = alternatives;
        if (final && said) this.heardFinal = said;
      },
      onError: (code) => {
        // Speech was heard but no word made out: say so, or a short word fails in silence.
        if (code === 'no-match') this.say('import.voice.res.noMatch', {}, 'warn');
        if (!FATAL.has(code)) return; // 'no-speech', 'aborted', 'no-match': just listen again
        this.error.set(this.store.voiceErrorMessage(code));
        this.stop();
      },
      onEnd: () => {
        this.listening.set(false);
        const heard = this.heardFinal || this.heardBest;
        this.interim.set('');
        if (heard && this.active()) void this.handle(heard, this.heardAlternatives.filter((a) => a !== heard));
        if (this.active()) this.restartTimer = setTimeout(() => this.listen(), 150);
      },
    }, ALTERNATIVES);
    this.listening.set(started);
    if (!started) {
      this.error.set(this.store.voiceErrorMessage('generic'));
      this.stop();
    }
  }

  // ---- commands ----

  /**
   * Runs one phrase. `alternatives` are the recogniser's other guesses: when the best guess
   * means nothing, the first one that does is used instead ("L" → "El"). Public so it can be
   * driven without a microphone (and by specs).
   */
  async handle(heard: string, alternatives: string[] = []): Promise<void> {
    const parse = (s: string) => parseImportVoice(s, this.store.mains(), this.store.subs());
    let text = heard;
    let cmd = parse(heard);
    for (const alt of alternatives) {
      if (cmd.kind !== 'unknown') break;
      const c = parse(alt);
      if (c.kind !== 'unknown') { text = alt; cmd = c; }
    }
    this.lastHeard.set(text);

    // An open question or dialog gets the phrase first, like it gets the mouse.
    if (this.store.confirm()) return this.answerConfirm(cmd);
    if (this.store.importCat()) return this.inDialog(cmd, text);
    this.dialogKey = null; // closed by hand since voice opened it

    // Scrolling to look before answering keeps the import question open.
    if (this.confirmingImport() && cmd.kind !== 'scroll') {
      this.confirmingImport.set(false);
      if (cmd.kind === 'yes') return this.runImport();
      if (cmd.kind === 'no') return this.say('import.voice.res.importCancelled', {}, 'warn');
      // Anything else cancels the question and runs as a command of its own.
    }

    switch (cmd.kind) {
      case 'stop': return this.stop();
      case 'scroll': return this.scroll(cmd.dir);
      case 'undo': return this.undo();
      case 'import': return this.askImport();
      case 'yes':
      case 'no':
      case 'save':
      case 'unknown': return this.say('import.voice.res.unknown', { text }, 'warn');
    }
    if (this.orderFn().length === 0) return this.say('import.voice.res.noRows', {}, 'warn');
    switch (cmd.kind) {
      case 'openCats': return this.openDialog();
      case 'next': return this.moveBy(1);
      case 'prev': return this.moveBy(-1);
      case 'first': return this.moveTo(0);
      case 'last': return this.moveTo(this.orderFn().length - 1);
      case 'goto': return this.goto(cmd.row);
      case 'find': return this.find(cmd.text);
      default: return this.onRow(cmd);
    }
  }

  private async onRow(cmd: ImportVoiceCommand): Promise<void> {
    const row = this.current();
    if (!row) return this.say('import.voice.res.noRows', {}, 'warn');
    const title = row.title;

    switch (cmd.kind) {
      case 'category': {
        this.snapshot();
        const catIds = cmd.add ? [...new Set([...row.catIds, ...cmd.subIds])] : cmd.subIds;
        const mainId = cmd.add ? row.mainId ?? cmd.mainId : cmd.mainId;
        const norm = title.trim().toLowerCase();
        const keys = cmd.applyAll
          ? (this.store.importRows() ?? []).filter((r) => r.title.trim().toLowerCase() === norm).map((r) => r.key)
          : [row.key];
        // Picking the next row first: a filter may hide this one once it is categorised.
        const next = cmd.add ? row.key : this.keyAfter(row.key);
        this.store.setImportRowCats(keys, mainId, catIds);
        this.store.setImportSelected(keys.filter((k) => this.isOk(k)), true);
        const cats = this.catsLabel(mainId, catIds);
        let msg = keys.length > 1
          ? this.store.t('import.voice.res.categoryAll', { count: keys.length, title, cats })
          : this.store.t('import.voice.res.category', { title, cats });
        if (cmd.remember) {
          await this.store.rememberImportDefault(title, mainId, catIds);
          msg += this.store.t('import.voice.res.rememberSuffix');
        }
        this.cursorKey.set(next);
        return this.feedback.set({ text: msg, tone: 'ok' });
      }
      case 'remember': {
        const mainId = row.mainId ?? this.store.importMainId() ?? this.store.firstMainId();
        await this.store.rememberImportDefault(title, mainId, row.catIds);
        return this.say('import.voice.res.remembered', { title, cats: this.catsLabel(mainId, row.catIds) });
      }
      case 'applyAll': {
        this.snapshot();
        const mainId = row.mainId ?? this.store.importMainId() ?? this.store.firstMainId();
        const norm = title.trim().toLowerCase();
        const keys = (this.store.importRows() ?? []).filter((r) => r.title.trim().toLowerCase() === norm).map((r) => r.key);
        this.store.setImportRowCats(keys, mainId, row.catIds);
        this.store.setImportSelected(keys.filter((k) => this.isOk(k)), true);
        return this.say('import.voice.res.categoryAll', { count: keys.length, title, cats: this.catsLabel(mainId, row.catIds) });
      }
      case 'select': {
        this.snapshot();
        const next = this.keyAfter(row.key);
        if (row.ok) this.store.setImportSelected([row.key], true);
        this.cursorKey.set(next);
        return this.say('import.voice.res.selected', { title });
      }
      case 'skip': {
        this.snapshot();
        const next = this.keyAfter(row.key);
        this.store.setImportSelected([row.key], false);
        this.cursorKey.set(next);
        return this.say('import.voice.res.skipped', { title });
      }
      case 'remove': {
        this.snapshot();
        const rows = this.orderFn();
        const i = rows.findIndex((r) => r.key === row.key);
        const neighbour = rows[i + 1] ?? rows[i - 1] ?? null;
        this.store.removeImportRows([row.key]);
        this.cursorKey.set(neighbour?.key ?? null);
        return this.say('import.voice.res.removed', { title });
      }
      case 'split': {
        if (row.amount == null) return this.say('import.voice.res.splitNoAmount', {}, 'warn');
        // The spoken amount is a size; it takes the row's sign (an expense splits into expenses).
        const a = Math.sign(row.amount) * cmd.amount;
        if (cmd.amount >= Math.abs(row.amount)) {
          return this.say('import.voice.res.splitInvalid', { amount: fmtMoney(a) }, 'warn');
        }
        this.snapshot();
        const res = this.store.splitImportRow(row.key, a);
        if (!res) return;
        return this.say('import.voice.res.split', { title, a: fmtMoney(res.a), b: fmtMoney(res.b) });
      }
      case 'note': {
        this.snapshot();
        this.store.setImportRowNote(row.key, cmd.text);
        return cmd.text
          ? this.say('import.voice.res.note', { title, text: cmd.text })
          : this.say('import.voice.res.noteCleared', { title });
      }
    }
  }

  // ---- the "Assign categories" dialog ----

  private openDialog(): void {
    const row = this.current();
    if (!row) return this.say('import.voice.res.noRows', {}, 'warn');
    this.snapshot(); // so "ångra" after saving puts the row back as it was
    this.dialogKey = row.key;
    this.store.openImportCat(row.key);
    this.say('import.voice.res.dialogOpened', { title: row.title });
  }

  /** A phrase while the dialog is open: names tick and untick, "spara" saves, "avbryt" closes. */
  private async inDialog(cmd: ImportVoiceCommand, text: string): Promise<void> {
    switch (cmd.kind) {
      case 'category': {
        // A named main picks the required main category; a sub on its own leaves it alone.
        if (cmd.mainSaid) this.store.setImportCatMain(cmd.mainId);
        // Toggles, like a click: saying a ticked one again unticks it. This may ask whether to
        // switch the main category to match — answered with "ja" / "nej" below.
        for (const id of cmd.subIds) this.store.toggleImportCat(id);
        if (cmd.remember) this.store.setImportCatFlag('remember', true);
        if (cmd.applyAll) this.store.setImportCatFlag('applyAll', true);
        return this.sayDialogState();
      }
      case 'remember':
        this.store.setImportCatFlag('remember', true);
        return this.say('import.voice.res.dialogRemember', { match: this.store.importCat()?.match ?? '' });
      case 'applyAll':
        this.store.setImportCatFlag('applyAll', true);
        return this.say('import.voice.res.dialogApplyAll', { match: this.store.importCat()?.match ?? '' });
      case 'note':
        this.store.setImportCatNote(cmd.text);
        return this.sayDialogState();
      case 'save':
      case 'yes':
        await this.store.saveImportCat();
        // Still open means a question came up ("no subcategory chosen — save anyway?").
        if (this.store.importCat()) return this.say('import.voice.res.confirmWaiting');
        return this.afterDialogSaved();
      case 'no':
        this.store.importCat.set(null);
        if (this.dialogKey !== null) this.undoStack.pop(); // nothing changed, nothing to undo
        this.dialogKey = null;
        return this.say('import.voice.res.dialogCancelled', {}, 'warn');
      case 'stop':
        return this.stop();
      case 'scroll':
        return this.scroll(cmd.dir);
      default:
        return this.say('import.voice.res.dialogUnknown', { text }, 'warn');
    }
  }

  /** A yes/no question is open (from the dialog): answer it, nothing else. */
  private async answerConfirm(cmd: ImportVoiceCommand): Promise<void> {
    if (cmd.kind === 'stop') return this.stop();
    if (cmd.kind !== 'yes' && cmd.kind !== 'no' && cmd.kind !== 'save') {
      return this.say('import.voice.res.confirmWaiting', {}, 'warn');
    }
    const dialogWasOpen = this.store.importCat() !== null;
    if (cmd.kind === 'no') this.store.cancelConfirm();
    else await this.store.runConfirm();
    if (this.store.importCat()) return this.sayDialogState();
    if (dialogWasOpen) return this.afterDialogSaved();
    this.say('import.voice.res.answered');
  }

  /** The dialog saved: tick the row like a spoken category does, and move to the next row. */
  private afterDialogSaved(): void {
    const key = this.dialogKey ?? this.current()?.key ?? null;
    this.dialogKey = null;
    const row = (this.store.importRows() ?? []).find((r) => r.key === key);
    if (!row) return;
    if (row.ok) this.store.setImportSelected([row.key], true);
    this.cursorKey.set(this.keyAfter(row.key));
    const mainId = row.mainId ?? this.store.firstMainId();
    this.say('import.voice.res.category', { title: row.title, cats: this.catsLabel(mainId, row.catIds) });
  }

  /** "Nu: Fordon › Tankning" — what the open dialog would save. */
  private sayDialogState(): void {
    const c = this.store.importCat();
    if (!c) return;
    this.say('import.voice.res.dialogNow', { cats: this.catsLabel(c.mainId, c.catIds) });
  }

  // ---- scrolling ----

  /**
   * Scrolls about two thirds of a screen: the open dialog if there is one, else whatever
   * scrolls the preview list (the column on a desktop, the page on a phone).
   */
  private scroll(dir: 1 | -1): void {
    const el = this.scrollTarget();
    if (el) el.scrollBy({ top: dir * Math.round(el.clientHeight * 0.66), behavior: 'smooth' });
    this.say(dir > 0 ? 'import.voice.res.scrolledDown' : 'import.voice.res.scrolledUp');
  }

  private scrollTarget(): Element | null {
    if (typeof document === 'undefined') return null;
    const dialog = document.querySelector('app-import-cat-dialog .dialog');
    if (dialog) return dialog;
    let el: Element | null = document.querySelector('app-import-view .trow');
    while (el && el !== document.body) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight) return el;
      el = el.parentElement;
    }
    return document.scrollingElement;
  }

  // ---- moving ----

  private moveBy(step: number): void {
    const rows = this.orderFn();
    const cur = this.current();
    const i = cur ? rows.findIndex((r) => r.key === cur.key) : -1;
    const j = i + step;
    if (j >= rows.length) return this.say('import.voice.res.endOfList', {}, 'warn');
    this.moveTo(Math.max(0, j));
  }

  private moveTo(index: number): void {
    const row = this.orderFn()[index];
    if (!row) return;
    this.cursorKey.set(row.key);
    this.say('import.voice.res.moved', { n: index + 1, title: row.title });
  }

  private goto(n: number): void {
    if (n < 1 || n > this.orderFn().length) return this.say('import.voice.res.noRow', { n }, 'warn');
    this.moveTo(n - 1);
  }

  /** The next row whose title contains the words, searching on from the current one. */
  private find(text: string): void {
    const rows = this.orderFn();
    const q = text.trim().toLowerCase();
    const cur = this.current();
    const start = cur ? rows.findIndex((r) => r.key === cur.key) + 1 : 0;
    const ordered = [...rows.slice(start), ...rows.slice(0, start)];
    const hit = ordered.find((r) => r.title.toLowerCase().includes(q))
      // The recogniser rarely gets a merchant's spacing right ("city power" vs "CITYPOWER").
      ?? ordered.find((r) => r.title.toLowerCase().replace(/\s+/g, '').includes(q.replace(/\s+/g, '')));
    if (!hit) return this.say('import.voice.res.notFound', { text }, 'warn');
    this.moveTo(rows.indexOf(hit));
  }

  private keyAfter(key: number): number {
    const rows = this.orderFn();
    const i = rows.findIndex((r) => r.key === key);
    return rows[i + 1]?.key ?? key;
  }

  // ---- import, undo ----

  private askImport(): void {
    const n = this.selectedCount();
    if (n === 0) return this.say('import.voice.res.nothingSelected', {}, 'warn');
    this.confirmingImport.set(true);
    // Rows a saved task already covers would come in twice: say so in the same question.
    const dups = this.store.importSelectedDuplicates();
    if (dups > 0) this.say('import.voice.res.confirmImportDup', { count: n, dups }, 'warn');
    else this.say('import.voice.res.confirmImport', { count: n });
  }

  private async runImport(): Promise<void> {
    const n = await this.commitFn();
    this.undoStack = []; // saved tasks can't be un-imported from here
    this.say('import.voice.res.imported', { count: n });
    if ((this.store.importRows() ?? []).length === 0) this.stop();
  }

  private snapshot(): void {
    this.undoStack.push({
      rows: this.store.importRows(),
      selected: this.store.importSelected(),
      cursor: this.current()?.key ?? null,
    });
    if (this.undoStack.length > 30) this.undoStack.shift();
  }

  private undo(): void {
    const s = this.undoStack.pop();
    if (!s) return this.say('import.voice.res.nothingToUndo', {}, 'warn');
    this.store.importRows.set(s.rows);
    this.store.importSelected.set(s.selected);
    this.cursorKey.set(s.cursor);
    this.say('import.voice.res.undone');
  }

  // ---- helpers ----

  private selectedCount(): number {
    const sel = this.store.importSelected();
    return (this.store.importRows() ?? []).filter((r) => r.ok && sel.has(r.key)).length;
  }

  private isOk(key: number): boolean {
    return (this.store.importRows() ?? []).some((r) => r.key === key && r.ok);
  }

  /** "Fordon › Tankning, Moped" */
  private catsLabel(mainId: string | null, catIds: string[]): string {
    const subs = catIds.map((id) => this.store.subName(id)).filter(Boolean).join(', ');
    const main = this.store.mainName(mainId);
    return subs ? `${main} › ${subs}` : main;
  }

  private say(key: TranslationKey, params: Record<string, string | number> = {}, tone: 'ok' | 'warn' = 'ok'): void {
    this.feedback.set({ text: this.store.t(key, params), tone });
  }
}
