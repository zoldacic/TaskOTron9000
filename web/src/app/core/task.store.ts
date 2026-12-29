import { Injectable, computed, effect, inject, signal } from '@angular/core';
import { Subject, firstValueFrom, takeUntil } from 'rxjs';
import { ApiService } from './api.service';
import {
  AskEvent, AskMessage, BankAccount, Budget, BudgetCompare, BudgetCompareRow, BudgetItemWrite, BudgetSummary, BudgetWrite,
  Categories, DateKind, ImportClaudeSuggestion, ImportCommitRow, Instance, Instances, ImportRow, Main, NewTaskDefault, Recurrence,
  Report, ReportCategory, ReportPeriod, ReportSettings, SavedQuery, SavedReport, Sub, TaskQuery, TitleAlias, TitleDefault, Todo,
} from '../models';
import { matches, sortTodos, isComing, isDoneToday, isDoneYesterday, isDueToday, isOverdue, Filter } from './todo-util';
import { emptyQuery, isEmptyQuery, matchesQuery } from './task-query';
import { BankFileType, accountIsAtBank } from './bank-import';
import { duplicateRowKeys, repeatedRowKeys } from './import-dup';
import { buildImportSuggester } from './import-suggest';
import { CLAUDE_BATCH, ClaudeText, textsForClaude } from './import-claude';
import { lastImportedDate } from './import-coverage';
import { groupTitle } from './import-groups';
import { aliasApplies, aliasSuggestion, findAlias } from './title-alias';
import { fmtMoney } from './money-util';
import { bestRule, ruleKey, sameAmount } from './title-rules';
import { drillCategory } from './report-drill';
import { applyBills, copyLines, findBills, nextName, nextPeriod } from './budget-bills';
import {
  BUDGET_START_DAY, BudgetLine, RecalcRow, recalcItems, budgetEnd, budgetLength, budgetMonthOf, itemAmount, lineAmount, linesToItems, moneyMonths, parseNum, plannedIn, plannedOut, plannedTotal, toBudgetLines,
} from './budget-util';
import { toISO, addDays, startOfToday, diffDays, pastDayLabel } from './date-util';
import { parseVoiceCommand } from './voice-command';
import { addRepeatTime, nextRepeatAlarm } from './alarm-util';
import { TodaySlot, todaySlots } from './today-slots';
import { SpeechService } from './speech.service';
import { I18nService } from './i18n/i18n.service';
import { TranslationKey } from './i18n/en';
import { Lang, TParams } from './i18n/types';

export interface TaskDraft {
  id: number | null;
  title: string;
  due: string | null;
  mainId: string; // required single main category
  catIds: string[];
  amountStr: string;
  dateKind: DateKind;
  bankAccountId: string | null;
  note: string;
  /** How often the task comes back. Only "do it by" tasks repeat. */
  recurrence: Recurrence;
  /** When the alarm rings, local yyyy-MM-ddTHH:mm; null = none. Only "do it by" tasks have one. */
  alarmAt: string | null;
  /** A daily task's times of day (HH:mm, sorted): it comes back at each. Empty = once a day. */
  repeatTimes: string[];
  /** When set (edit only), also apply this main + subs to every task whose title contains `match`. */
  applyAll: boolean;
  /** Substring "Apply to all" matches on (case-insensitive). Defaults to the full title. */
  match: string;
  /** "Apply to all" reaches only tasks whose amount is exactly this task's amount. */
  onlyAmount: boolean;
}
export interface CatDraft {
  kind: 'main' | 'sub';
  id: string;
  value: string;
}
export interface MoveSubDraft {
  id: string; // the sub being moved
  name: string; // sub name (display)
  fromMainId: string; // its current main
  toMainId: string; // chosen target main
  /** Tasks filed under `fromMainId` that use this sub — the set the reassign would realign. */
  affected: number;
  /** When set (and affected > 0), also change those tasks' + import defaults' main to the target. */
  reassign: boolean;
}
export interface ImportCatDraft {
  key: number;
  title: string;
  /** Substring "Apply to all" matches on (case-insensitive). Defaults to the full title. */
  match: string;
  mainId: string; // required single main category (radio behaviour)
  catIds: string[];
  note: string;
  applyAll: boolean;
  remember: boolean;
  /** The row's amount (null for rows without one). */
  amount: number | null;
  /** "Apply to all" and "Remember" only for rows with exactly this amount. */
  onlyAmount: boolean;
}
export interface ImportSplitDraft {
  key: number; // the original row being split
  title: string; // original title (display only)
  total: number; // original amount; part 2 is derived as total − part 1
  aTitle: string;
  aAmount: string; // kept as a string so the input edits freely (blank, '-', '.')
  bTitle: string;
}
/** A category whose transactions are listed: a report bar, or a row of a budget's comparison. */
export type ReportDrill = ReportCategory & {
  budget?: { from: string; to: string; mode: 'main' | 'sub'; row: BudgetCompareRow };
};
const BUDGET_VIEW_KEY = 'tot.budgetView';
function readBudgetView(): 'numbers' | 'progress' {
  try { return localStorage.getItem(BUDGET_VIEW_KEY) === 'progress' ? 'progress' : 'numbers'; } catch { return 'numbers'; }
}

export interface BudgetDraft {
  id: string | null;
  name: string;
  from: string; // ISO yyyy-MM-dd
  length: number; // whole months from `from`
  to: string; // follows from the two above
  months: string[]; // earlier months to measure against, yyyy-MM
  /** Suggested lines to fill the budget with; null when it already has items. */
  lines: BudgetLine[] | null;
  /** The next period of another budget: its items as lines, used instead of the months' means. */
  copy?: { lines: BudgetLine[]; name: string; running: boolean };
}
export interface BudgetItemDraft {
  id: number | null;
  title: string;
  /** Kept as strings so the inputs edit freely (blank, '-', '.'); parsed on save. */
  amountStr: string;
  qtyStr: string;
  priceStr: string;
  mainId: string | null; // optional, unlike a task's
  catIds: string[];
  note: string;
}
export interface Confirm {
  title: string;
  message: string;
  confirmLabel: string;
  /** Confirm-button style. 'danger' (default) is red, reserved for destructive/warning actions;
   *  'primary' is the neutral light button for non-destructive choices. */
  confirmKind?: 'danger' | 'primary';
  run: () => void | Promise<void>;
}

const SMART: Filter[] = ['all', 'today', 'upcoming', 'done'];
/** Wording of the Excel export, sent as export.label.<key> — the keys ReportExport.cs reads. */
const EXPORT_LABELS = [
  'sheetSummary', 'sheetMonths', 'sheetTransactions', 'title', 'period', 'grouping', 'groupMain', 'groupSub',
  'generated', 'moneyIn', 'moneyOut', 'net', 'count', 'category', 'spent', 'income', 'month', 'cumulative',
  'chartByCategory', 'chartShare', 'chartPerMonth', 'chartBalance', 'date', 'colTitle', 'amount',
  'mainCategory', 'subcategories', 'bankAccount', 'note', 'done', 'yes', 'uncategorized', 'empty',
] as const;
const RECURRENCE_KEYS = {
  none: 'recurrence.none', daily: 'recurrence.daily', weekly: 'recurrence.weekly', monthly: 'recurrence.monthly',
  quarterly: 'recurrence.quarterly', yearly: 'recurrence.yearly',
} as const;
/** Marks an import row's categories as chosen by the user (dialog or voice). */
const SET_BY_USER = { origin: 'manual', mainFromBatch: false, suggestion: undefined } as const;
const isSmart = (f: Filter) => SMART.includes(f);

/** SpeechRecognition error codes we have something useful to say about. */
const VOICE_ERROR_KEYS: Record<string, TranslationKey> = {
  'not-allowed': 'voice.error.notAllowed',
  'service-not-allowed': 'voice.error.notAllowed',
  'no-speech': 'voice.error.noSpeech',
  'audio-capture': 'voice.error.audioCapture',
  'network': 'voice.error.network',
  'language-not-supported': 'voice.error.language',
  'bad-grammar': 'voice.error.language',
};

// Which language is *spoken* — deliberately separate from the UI language, because the
// tasks are Swedish whichever language the app itself is read in.
const VOICE_LANG_KEY = 'tot.voiceLang';
function readStoredVoiceLang(): Lang | null {
  try {
    const v = localStorage.getItem(VOICE_LANG_KEY);
    return v === 'en' || v === 'sv' ? v : null;
  } catch { return null; }
}
function writeStoredVoiceLang(lang: Lang): void {
  try { localStorage.setItem(VOICE_LANG_KEY, lang); } catch { /* storage may be unavailable */ }
}

const IMPORT_MAIN_KEY = 'tot.importMain';
function readStoredImportMain(): string | null {
  try { return localStorage.getItem(IMPORT_MAIN_KEY); } catch { return null; }
}
function writeStoredImportMain(mainId: string | null): void {
  try {
    if (mainId) localStorage.setItem(IMPORT_MAIN_KEY, mainId);
    else localStorage.removeItem(IMPORT_MAIN_KEY);
  } catch { /* storage may be unavailable */ }
}

const IMPORT_ACCOUNT_KEY = 'tot.importAccount';
function readStoredImportAccount(): string | null {
  try { return localStorage.getItem(IMPORT_ACCOUNT_KEY); } catch { return null; }
}
function writeStoredImportAccount(id: string | null): void {
  try {
    if (id) localStorage.setItem(IMPORT_ACCOUNT_KEY, id);
    else localStorage.removeItem(IMPORT_ACCOUNT_KEY);
  } catch { /* storage may be unavailable */ }
}

const IMPORT_SKIP_DUPS_KEY = 'tot.importSkipDups';
function readStoredSkipDups(): boolean {
  try { return localStorage.getItem(IMPORT_SKIP_DUPS_KEY) === '1'; } catch { return false; }
}

const SAMPLE_IMPORT = [
  '2026-07-15\tACME CORP PAYROLL\t+4200.00',
  '2026-07-14\tWHOLE FOODS MARKET\t-76.20',
  '2026-07-13\tSHELL FUEL 22817\t-52.40',
  '2026-07-12\tNETFLIX.COM\t-15.99',
  '2026-07-11\tTRANSFER FROM SAVINGS\t+500.00',
  '2026-07-10\tCITY POWER & LIGHT\t-84.50',
  '2026-07-08\tSTARBUCKS #4471\t-6.75',
  '2026-07-06\tAPARTMENT RENT\t-1650.00',
].join('\n');

@Injectable({ providedIn: 'root' })
export class TaskStore {
  private api = inject(ApiService);
  private i18n = inject(I18nService);
  private speech = inject(SpeechService);

  // ---- i18n facade (every component already injects `store`, so templates use store.t(...)) ----
  readonly lang = this.i18n.lang;
  setLang = (l: Parameters<I18nService['setLang']>[0]): void => this.i18n.setLang(l);
  t = (key: TranslationKey, params?: TParams): string => this.i18n.t(key, params);

  // ---- data ----
  readonly todos = signal<Todo[]>([]);
  readonly mains = signal<Main[]>([]);
  readonly subs = signal<Sub[]>([]);
  readonly titleDefaults = signal<TitleDefault[]>([]);
  /** Readable names for bank texts and phone numbers (display only). */
  readonly titleAliases = signal<TitleAlias[]>([]);
  /** As saved on the server; read it through newTaskDefault, which drops deleted categories. */
  private readonly savedNewTaskDefault = signal<NewTaskDefault>({ mainId: null, subId: null });
  /** The category a new manual task starts in, when no category is open in the sidebar. */
  readonly newTaskDefault = computed<NewTaskDefault>(() => {
    const { mainId, subId } = this.savedNewTaskDefault();
    if (!mainId || !this.mains().some((m) => m.id === mainId)) return { mainId: null, subId: null };
    return { mainId, subId: subId && this.subs().some((s) => s.id === subId && s.mainId === mainId) ? subId : null };
  });
  /** The alias being created (original null) or changed. */
  readonly aliasDialog = signal<{ original: string | null; match: string; name: string; error: string | null } | null>(null);
  // One lookup per alias list, caching each title's name: rows ask for it on every render.
  private readonly aliasLookup = computed(() => {
    const list = this.titleAliases();
    const cache = new Map<string, string | null>();
    return (title: string): string | null => {
      if (!list.length) return null;
      let v = cache.get(title);
      if (v === undefined) cache.set(title, v = findAlias(list, title)?.name ?? null);
      return v;
    };
  });
  readonly bankAccounts = signal<BankAccount[]>([]);
  readonly savedQueries = signal<SavedQuery[]>([]);

  // ---- budgets ----
  // Planned money. It lives in its own table server-side, so nothing here ever reaches
  // `todos`, the smart lists, the report or import — only `budgetCompare` reads both, read-only.
  readonly budgets = signal<BudgetSummary[]>([]);
  readonly activeBudget = signal<Budget | null>(null);
  readonly budgetCompare = signal<BudgetCompare | null>(null);
  readonly budgetCompareMode = signal<'main' | 'sub'>('main');
  /** Whether a budget's comparison is shown as figures or as bars; remembered on this device. */
  readonly budgetView = signal<'numbers' | 'progress'>(readBudgetView());
  readonly budgetDialog = signal<BudgetDraft | null>(null);
  readonly budgetItemDialog = signal<BudgetItemDraft | null>(null);
  readonly budgetError = signal<string | null>(null);
  readonly budgetMainsOpen = signal<ReadonlySet<string>>(new Set()); // categories unfolded in the budget dialog; '' = none
  /** New amounts for the open budget, to approve; rows are null while they are worked out. */
  readonly budgetRecalc = signal<{ rows: RecalcRow[] | null; kept: number; saving: boolean } | null>(null);
  readonly budgetSuggesting = signal(false); // the chosen months are being worked out
  readonly budgetSuggestMonths = signal(1); // how many months the period in the dialog covers
  private budgetSuggestRun = 0;

  // ---- view state ----
  readonly filter = signal<Filter>('all');
  // Mobile navigation drawer: off-canvas on narrow screens, always-visible on wide ones (CSS-driven).
  readonly sidebarOpen = signal(false);
  toggleSidebar(): void { this.sidebarOpen.update((v) => !v); }
  closeSidebar(): void { this.sidebarOpen.set(false); }

  // ---- querying ----
  // activeQuery non-null => the composable query drives visibleTodos, overriding `filter`.
  readonly activeQuery = signal<TaskQuery | null>(null);
  readonly queryDraft = signal<TaskQuery>(emptyQuery());
  readonly queryPanelOpen = signal(false);
  readonly appliedQueryId = signal<string | null>(null); // which saved query is applied (sidebar highlight)
  readonly saveQueryName = signal<string | null>(null); // non-null => "name this query" dialog open
  readonly saveQueryError = signal<string | null>(null);
  readonly layout = signal<'list' | 'grouped'>('list');
  readonly selectedMain = signal<string | null>(null);
  readonly newMain = signal('');
  readonly newSub = signal('');
  readonly catError = signal<string | null>(null); // e.g. main-in-use on delete

  // ---- selection (multi-select for bulk actions) ----
  readonly selecting = signal(false);
  readonly selectedIds = signal<Set<number>>(new Set());

  // ---- dialogs ----
  readonly taskDialog = signal<TaskDraft | null>(null);
  readonly expandedMains = signal<Set<string>>(new Set());
  readonly catDialog = signal<CatDraft | null>(null);
  readonly moveSubDialog = signal<MoveSubDraft | null>(null);
  readonly importCat = signal<ImportCatDraft | null>(null);
  readonly importSplit = signal<ImportSplitDraft | null>(null);
  /** "Ask Claude" dialog: the texts to send, and how sending them is going. */
  readonly importClaude = signal<{ texts: ClaudeText[]; busy: boolean; failed: boolean } | null>(null);
  private readonly claudeCancelled = new Subject<void>();
  readonly confirm = signal<Confirm | null>(null);

  // ---- import ----
  readonly importText = signal('');
  // last choice remembered across sessions (validated on load)
  readonly importAccountId = signal<string | null>(readStoredImportAccount());
  // batch default main for imported tasks; last choice remembered across sessions (validated on load)
  readonly importMainId = signal<string | null>(readStoredImportMain());
  readonly importRows = signal<ImportRow[] | null>(null);
  /** The bank whose file is being imported; null for text typed or pasted by hand. */
  readonly importBank = signal<BankFileType | null>(null);
  /** The accounts this import may go to: with a bank's file loaded, only that bank's (by name). */
  readonly importAccountChoices = computed(() => {
    const bank = this.importBank();
    return bank ? this.bankAccounts().filter((a) => accountIsAtBank(a.name, bank)) : this.bankAccounts();
  });
  // The file decides the account until nothing of it is left, neither its text nor its preview.
  private readonly releaseImportBank = effect(() => {
    if (!this.importText().trim() && this.importRows() === null) this.importBank.set(null);
  });
  /** What the open preview was parsed from, so Parse can tell whether it would change anything. */
  private readonly parsedFrom = signal<{ text: string; skip: boolean } | null>(null);
  /**
   * Would Parse do anything? Yes when there is text and no preview, or when the text (or the
   * "leave out existing rows" choice) changed since the preview was made. Otherwise it would only
   * rebuild the same preview and throw away the changes made to it.
   */
  readonly parseWouldChange = computed(() => {
    if (!this.importText().trim()) return false;
    if (this.importRows() === null) return true;
    const p = this.parsedFrom();
    return !p || p.text !== this.importText() || p.skip !== this.importSkipDuplicates();
  });
  // Keys of the preview rows the user has picked to import; the rest are left in place to keep working on.
  readonly importSelected = signal<ReadonlySet<number>>(new Set());
  /** Parse leaves out rows a saved task already covers. Remembered across sessions. */
  readonly importSkipDuplicates = signal<boolean>(readStoredSkipDups());
  /**
   * A short message shown at the bottom of the screen for a few seconds (e.g. "Imported 12 tasks"),
   * optionally with an Undo button that reverses what was just done.
   */
  readonly flash = signal<{ text: string; undo?: () => Promise<void> | void } | null>(null);
  // Keys of the preview rows a saved task already covers (same title, amount and date).
  readonly importDuplicates = computed(() => duplicateRowKeys(this.importRows() ?? [], this.todos()));
  /** Rows that repeat an earlier row of the same preview (e.g. two overlapping files loaded). */
  /** The latest transaction already imported to the chosen bank account (null: none yet). */
  readonly importedUpTo = computed(() => lastImportedDate(this.todos(), this.importAccountId()));
  readonly importRepeats = computed(() => repeatedRowKeys(this.importRows() ?? []));
  /** Selected rows a saved task already covers — importing them would create a second copy. */
  readonly importSelectedDuplicates = computed(() => {
    const dups = this.importDuplicates();
    return (this.importRows() ?? []).filter((r) => r.ok && dups.has(r.key) && this.importSelected().has(r.key)).length;
  });

  // ---- bank accounts ----
  readonly newBankAccount = signal('');
  readonly bankAccountError = signal<string | null>(null);

  // ---- ask claude ----
  // The conversation lives here, not on the server — every question re-sends it.
  readonly askMessages = signal<AskMessage[]>([]);
  readonly askInput = signal('');
  readonly askBusy = signal(false);
  readonly askError = signal<string | null>(null);
  // null until the status check answers; false means no API key on the server.
  readonly askConfigured = signal<boolean | null>(null);
  private askAbort: AbortController | null = null;

  // ---- voice capture ----
  // Speaking never writes anything: it fills in the normal task dialog and the user saves.
  readonly voiceOpen = signal(false);
  readonly voiceListening = signal(false);
  readonly voiceTranscript = signal(''); // live, interim results included
  readonly voiceError = signal<string | null>(null); // already translated, like askError
  /** The language being spoken. Starts from the UI language, then remembers your choice. */
  readonly voiceLang = signal<Lang>(readStoredVoiceLang() ?? this.i18n.lang());
  /** The transcript behind the open draft, shown as "Heard: …" in the task dialog. */
  readonly voiceHeard = signal<string | null>(null);

  // ---- reports ----
  readonly repStart = signal('2026-07-01');
  readonly repEnd = signal('2026-07-31');
  /** Which quick range the dates came from; 'custom' once a date is picked by hand. */
  readonly repPeriod = signal<ReportPeriod>('custom');
  // How the charts split the selected tasks. It doesn't affect what is selected.
  readonly repMode = signal<'main' | 'sub'>('main');
  /** The sub ids that count, plus '__none__' for tasks without a sub; null = all. */
  readonly repSel = signal<string[] | null>(null);
  /** The selection list is folded away until opened, so the charts are in view. */
  readonly repSelOpen = signal(false);
  /** Mains in that list showing their subs. */
  readonly repMainsOpen = signal<ReadonlySet<string>>(new Set());
  readonly repExporting = signal(false);
  readonly repExportError = signal<string | null>(null);
  // Time-series chart style; purely presentational, so switching needs no reload.
  readonly repChart = signal<'bars' | 'line' | 'cumulative'>('bars');
  // Category-breakdown chart style; also purely presentational.
  readonly repCatChart = signal<'bars' | 'donut'>('bars');
  readonly report = signal<Report | null>(null);
  // Non-null => the "what's in this bar" dialog is open for that breakdown row.
  // Opened from a budget it carries that budget's row and period, used instead of the report's.
  readonly repDrill = signal<ReportDrill | null>(null);

  // Saved reports keep the settings above under a name, never the figures.
  readonly savedReports = signal<SavedReport[]>([]);
  readonly repSavedId = signal<string | null>(null); // the saved report that is open
  readonly saveReportName = signal<string | null>(null); // non-null => "name this report" dialog open
  readonly repSaving = signal(false);
  readonly repSaveError = signal<string | null>(null);

  // ---- computed ----
  readonly visibleTodos = computed(() => {
    const q = this.activeQuery();
    const list = q
      ? this.todos().filter((t) => matchesQuery(t, q, this.aliasOf(t.title)))
      : this.todos().filter((t) => matches(t, this.filter()) || (this.filter() === 'today' && this.todaySlots().has(t.id)));
    return sortTodos(list);
  });

  readonly queryActive = computed(() => this.activeQuery() !== null);

  // Start page: what needs attention now, plus what today already got done. Independent of
  // `filter` / `activeQuery` so the landing view always shows the real picture, whatever the
  // task list is filtered to.
  readonly overdueTodos = computed(() => sortTodos(this.todos().filter(isOverdue)));
  // A task that comes back at set times of day belongs to today while today has its times, even
  // once the open one is tomorrow's.
  readonly todaySlots = computed(() => todaySlots(this.todos()));
  readonly dueTodayTodos = computed(() => sortTodos(this.todos().filter((t) => isDueToday(t) || this.todaySlots().has(t.id))));
  readonly comingTodos = computed(() => sortTodos(this.todos().filter((t) => isComing(t) && !this.todaySlots().has(t.id))));
  readonly doneTodayTodos = computed(() => sortTodos(this.todos().filter(isDoneToday)));
  readonly doneYesterdayTodos = computed(() => sortTodos(this.todos().filter(isDoneYesterday)));

  readonly pendingCount = computed(() => this.todos().filter((t) => !t.done).length);

  readonly selectedCount = computed(() => this.selectedIds().size);
  // True when every currently-visible task is selected (and there is at least one).
  readonly allVisibleSelected = computed(() => {
    const vis = this.visibleTodos();
    if (vis.length === 0) return false;
    const sel = this.selectedIds();
    return vis.every((t) => sel.has(t.id));
  });

  readonly counts = computed(() => {
    const all = this.todos();
    const active = (t: Todo) => !t.done && !!t.due && t.dateKind !== 'transaction';
    return {
      all: all.length,
      today: all.filter((t) => active(t) && diffDays(t.due!) <= 0).length,
      upcoming: all.filter((t) => active(t) && diffDays(t.due!) > 0).length,
      done: all.filter((t) => t.done).length,
    };
  });

  subName(id: string): string {
    return this.subs().find((s) => s.id === id)?.name ?? '';
  }
  mainName(id: string | null): string {
    return id ? this.mains().find((m) => m.id === id)?.name ?? '' : '';
  }
  accountName(id: string | null): string {
    return id ? this.bankAccounts().find((a) => a.id === id)?.name ?? '' : '';
  }
  subsOf(mainId: string): Sub[] {
    return this.subs().filter((s) => s.mainId === mainId);
  }
  /** The main a sub belongs to, or null if unknown. */
  mainOfSub(subId: string): string | null {
    return this.subs().find((s) => s.id === subId)?.mainId ?? null;
  }
  /** First main id (default for the required single category). */
  firstMainId(): string { return this.mains()[0]?.id ?? ''; }

  // ---- loading ----
  async loadAll(): Promise<void> {
    await Promise.all([
      this.refreshTodos(), this.refreshCategories(), this.refreshTitleDefaults(), this.refreshTitleAliases(),
      this.refreshBankAccounts(), this.refreshSavedQueries(), this.refreshSavedReports(), this.refreshBudgets(), this.refreshNewTaskDefault(),
    ]);
    if (this.selectedMain() === null) this.selectedMain.set(this.mains()[0]?.id ?? null);
  }
  async refreshTodos(): Promise<void> {
    this.todos.set(await firstValueFrom(this.api.getTodos()));
  }
  async refreshCategories(): Promise<void> {
    const c: Categories = await firstValueFrom(this.api.getCategories());
    this.mains.set(c.mains);
    this.subs.set(c.subs);
    // Keep the remembered import main if it still exists, else fall back to the first category.
    if (!this.importMainId() || !c.mains.some((m) => m.id === this.importMainId())) {
      this.setImportMain(c.mains[0]?.id ?? null);
    }
  }
  async refreshTitleDefaults(): Promise<void> {
    this.titleDefaults.set(await firstValueFrom(this.api.getTitleDefaults()));
  }
  async refreshNewTaskDefault(): Promise<void> {
    this.savedNewTaskDefault.set(await firstValueFrom(this.api.getNewTaskDefault()));
  }
  /** Whether new tasks start in exactly this main (subId null) or this sub. */
  isNewTaskDefault(mainId: string, subId: string | null): boolean {
    const d = this.newTaskDefault();
    return d.mainId === mainId && d.subId === subId;
  }
  /** Makes a main or a sub the default for new tasks; choosing the current default again clears it. */
  async toggleNewTaskDefault(mainId: string, subId: string | null): Promise<void> {
    const next: NewTaskDefault = this.isNewTaskDefault(mainId, subId) ? { mainId: null, subId: null } : { mainId, subId };
    this.catError.set(null);
    try {
      this.savedNewTaskDefault.set(await firstValueFrom(this.api.putNewTaskDefault(next)));
    } catch {
      this.catError.set(this.t('cat.defaultFailed'));
    }
  }
  async refreshTitleAliases(): Promise<void> {
    this.titleAliases.set(await firstValueFrom(this.api.getTitleAliases()));
  }
  async refreshBankAccounts(): Promise<void> {
    this.bankAccounts.set(await firstValueFrom(this.api.getBankAccounts()));
    // Keep the remembered import account if it still exists. A transaction must have an account:
    // with only one, the import starts with it chosen.
    this.keepValidImportAccount();
  }
  /** Drop an import account that can't be used (any more); when only one can, choose it. */
  private keepValidImportAccount(): void {
    const choices = this.importAccountChoices();
    if (choices.some((a) => a.id === this.importAccountId())) return;
    this.setImportAccount(choices.length === 1 ? choices[0].id : null);
  }
  /** The account a new transaction starts with: the only one there is, else none (the user picks). */
  private defaultAccountId(): string | null {
    const accts = this.bankAccounts();
    return accts.length === 1 ? accts[0].id : null;
  }
  /** Set the bank account of the selected tasks; the toast can put back what they had. */
  async setSelectedAccount(bankAccountId: string): Promise<void> {
    const ids = [...this.selectedIds()];
    if (!ids.length) return;
    const before = new Map<string | null, number[]>();
    for (const t of this.todos().filter((x) => ids.includes(x.id))) {
      before.set(t.bankAccountId, [...(before.get(t.bankAccountId) ?? []), t.id]);
    }
    await firstValueFrom(this.api.bulkSetAccount(ids, bankAccountId));
    await Promise.all([this.refreshTodos(), this.refreshBankAccounts()]);
    const name = this.accountName(bankAccountId) ?? '';
    this.notify(this.t(ids.length === 1 ? 'tasks.accountSetOne' : 'tasks.accountSet', { count: ids.length, name }), async () => {
      for (const [acct, tids] of before) await firstValueFrom(this.api.bulkSetAccount(tids, acct));
      await Promise.all([this.refreshTodos(), this.refreshBankAccounts()]);
    });
  }
  async refreshSavedQueries(): Promise<void> {
    this.savedQueries.set(await firstValueFrom(this.api.getSavedQueries()));
  }
  async refreshSavedReports(): Promise<void> {
    this.savedReports.set(await firstValueFrom(this.api.getSavedReports()));
  }
  async refreshBudgets(): Promise<void> {
    this.budgets.set(await firstValueFrom(this.api.getBudgets()));
  }

  // ---- confirm ----
  private ask(c: Confirm): void { this.confirm.set(c); }
  cancelConfirm(): void { this.confirm.set(null); }
  async runConfirm(): Promise<void> {
    const c = this.confirm();
    if (!c) return;
    this.confirm.set(null);
    await c.run();
  }

  // ---- querying ----
  /** Select a smart-list / category filter, leaving any active query behind. */
  pickFilter(f: Filter): void {
    this.activeQuery.set(null);
    this.appliedQueryId.set(null);
    this.queryDraft.set(emptyQuery());
    this.filter.set(f);
  }
  toggleQueryPanel(): void { this.queryPanelOpen.update((v) => !v); }
  /** Patch the working query; applies live (empty draft falls back to the smart-list filter). */
  patchQuery(patch: Partial<TaskQuery>): void {
    const d = { ...this.queryDraft(), ...patch };
    this.queryDraft.set(d);
    this.appliedQueryId.set(null); // hand-editing detaches from a named saved query
    this.activeQuery.set(isEmptyQuery(d) ? null : d);
  }
  toggleQueryCat(subId: string): void {
    const d = this.queryDraft();
    const has = d.catIds.includes(subId);
    this.patchQuery({ catIds: has ? d.catIds.filter((x) => x !== subId) : [...d.catIds, subId] });
  }
  clearQuery(): void {
    this.queryDraft.set(emptyQuery());
    this.activeQuery.set(null);
    this.appliedQueryId.set(null);
  }
  applySavedQuery(id: string): void {
    const sq = this.savedQueries().find((q) => q.id === id);
    if (!sq) return;
    this.queryDraft.set({ ...sq.query });
    this.activeQuery.set(isEmptyQuery(sq.query) ? null : { ...sq.query });
    this.appliedQueryId.set(id);
  }
  openSaveQuery(): void {
    if (isEmptyQuery(this.queryDraft())) return;
    this.saveQueryError.set(null);
    this.saveQueryName.set('');
  }
  cancelSaveQuery(): void { this.saveQueryName.set(null); }
  async confirmSaveQuery(): Promise<void> {
    const name = (this.saveQueryName() ?? '').trim();
    const q = this.queryDraft();
    if (!name || isEmptyQuery(q)) return;
    this.saveQueryError.set(null);
    try {
      const created = await firstValueFrom(this.api.addSavedQuery(name, q));
      this.saveQueryName.set(null);
      await this.refreshSavedQueries();
      this.appliedQueryId.set(created.id);
    } catch {
      this.saveQueryError.set(this.t('query.error.save', { name }));
    }
  }
  async removeSavedQuery(id: string): Promise<void> {
    await firstValueFrom(this.api.deleteSavedQuery(id));
    if (this.appliedQueryId() === id) this.appliedQueryId.set(null);
    await this.refreshSavedQueries();
  }
  askRemoveSavedQuery(id: string): void {
    const q = this.savedQueries().find((x) => x.id === id);
    const name = q?.name ? `“${q.name}”` : this.t('confirm.thisSavedQuery');
    this.ask({
      title: this.t('confirm.deleteSavedQuery.title'),
      message: this.t('confirm.deleteSavedQuery.message', { name }),
      confirmLabel: this.t('confirm.deleteSavedQuery.confirm'),
      run: () => this.removeSavedQuery(id),
    });
  }

  // ---- budgets ----
  // Planned money only. Nothing below writes a task, and the only thing that reads one is
  // `budgetCompare`, which the server computes read-only from the same data as the report.

  readonly budgetItems = computed(() => this.activeBudget()?.items ?? []);
  readonly budgetPlannedTotal = computed(() => plannedTotal(this.budgetItems()));
  readonly budgetPlannedIn = computed(() => plannedIn(this.budgetItems()));
  readonly budgetPlannedOut = computed(() => plannedOut(this.budgetItems()));

  /** Load one budget and its planned-vs-actual figures for the detail view. */
  async openBudget(id: string): Promise<void> {
    this.budgetError.set(null);
    this.activeBudget.set(null);
    this.budgetCompare.set(null);
    try {
      const [budget, compare] = await Promise.all([
        firstValueFrom(this.api.getBudget(id)),
        firstValueFrom(this.api.getBudgetComparison(id, this.budgetCompareMode())),
      ]);
      this.activeBudget.set(budget);
      this.budgetCompare.set(compare);
    } catch {
      this.budgetError.set(this.t('budget.error.load'));
    }
  }
  closeBudget(): void {
    this.activeBudget.set(null);
    this.budgetCompare.set(null);
    this.budgetRecalc.set(null);
    this.budgetError.set(null);
  }
  async refreshBudgetCompare(): Promise<void> {
    const b = this.activeBudget();
    if (!b) return;
    this.budgetCompare.set(
      await firstValueFrom(this.api.getBudgetComparison(b.id, this.budgetCompareMode())));
  }
  setBudgetView(view: 'numbers' | 'progress'): void {
    this.budgetView.set(view);
    try { localStorage.setItem(BUDGET_VIEW_KEY, view); } catch { /* storage may be unavailable */ }
  }
  setBudgetCompareMode(mode: 'main' | 'sub'): void {
    this.budgetCompareMode.set(mode);
    void this.refreshBudgetCompare();
  }
  /** Re-read the open budget plus everything derived from it, after a write. */
  private async refreshActiveBudget(): Promise<void> {
    const b = this.activeBudget();
    if (!b) return;
    this.activeBudget.set(await firstValueFrom(this.api.getBudget(b.id)));
    await Promise.all([this.refreshBudgetCompare(), this.refreshBudgets()]);
  }

  openNewBudget(): void {
    // The budget month we are in, see BUDGET_START_DAY.
    const [y, m] = budgetMonthOf(toISO(startOfToday()), BUDGET_START_DAY).split('-').map(Number);
    const from = toISO(new Date(y, m - 1, BUDGET_START_DAY));
    this.budgetMainsOpen.set(new Set());
    this.budgetError.set(null);
    this.budgetDialog.set({
      id: null,
      name: '',
      from, length: 1, to: budgetEnd(from, 1),
      months: [],
      lines: [],
    });
    void this.suggestBudget();
  }
  /** The period after the open budget's, with its items to look over before anything is saved. */
  openNextBudget(): void {
    const b = this.activeBudget();
    if (!b) return;
    const length = budgetLength(b.from, b.to);
    const period = nextPeriod(b, length);
    this.budgetMainsOpen.set(new Set());
    this.budgetError.set(null);
    this.budgetDialog.set({
      id: null, name: nextName(b.name, b.from, period.from), ...period, length, months: [...b.baselineMonths], lines: [],
      copy: { lines: copyLines(b.items, this.todos(), b), name: b.name, running: b.to >= toISO(startOfToday()) },
    });
    void this.suggestBudget();
  }
  /** The day the comparison months start on: the same as the period in the dialog. */
  readonly budgetStartDay = computed(() => Number(this.budgetDialog()?.from.slice(8)) || 1);
  /** Months with money in them, to choose between in the budget dialog. */
  readonly budgetMonths = computed(() => moneyMonths(this.todos(), toISO(startOfToday()), this.budgetStartDay()));
  toggleBudgetMonth(month: string): void {
    const d = this.budgetDialog();
    if (!d) return;
    const has = d.months.includes(month);
    this.updateBudgetDialog({ months: has ? d.months.filter((m) => m !== month) : [...d.months, month].sort() });
  }
  updateBudgetLine(key: string, patch: { amountStr?: string; on?: boolean }): void {
    const d = this.budgetDialog();
    if (!d?.lines) return;
    this.budgetDialog.set({ ...d, lines: d.lines.map((l) => (l.key === key ? { ...l, ...patch, edited: true } : l)) });
  }
  /** Ticks every line of a category, or clears them when all are ticked. */
  toggleBudgetLines(keys: readonly string[]): void {
    const d = this.budgetDialog();
    if (!d?.lines) return;
    const on = d.lines.some((l) => keys.includes(l.key) && !l.on);
    this.budgetDialog.set({ ...d, lines: d.lines.map((l) => (keys.includes(l.key) && l.on !== on ? { ...l, on, edited: true } : l)) });
  }
  toggleBudgetMainOpen(id: string): void {
    const s = new Set(this.budgetMainsOpen());
    if (!s.delete(id)) s.add(id);
    this.budgetMainsOpen.set(s);
  }
  /** Works out the open budget's amounts anew from its months. Nothing is saved until approved. */
  async openRecalc(): Promise<void> {
    const b = this.activeBudget();
    if (!b) return;
    this.budgetError.set(null);
    const waiting = { rows: null, kept: 0, saving: false };
    this.budgetRecalc.set(waiting);
    try {
      const baseline = await firstValueFrom(this.api.getBudgetBaseline(b.baselineMonths, b.from, b.to));
      if (this.budgetRecalc() === waiting) this.budgetRecalc.set({ ...recalcItems(b.items, baseline, this.billsIn(b)), saving: false });
    } catch {
      if (this.budgetRecalc() === waiting) this.budgetError.set(this.t('dialog.recalc.error'));
    }
  }
  toggleRecalcRow(id: number): void {
    const d = this.budgetRecalc();
    if (d?.rows) this.budgetRecalc.set({ ...d, rows: d.rows.map((r) => (r.id === id ? { ...r, on: !r.on } : r)) });
  }
  async applyRecalc(): Promise<void> {
    const b = this.activeBudget();
    const d = this.budgetRecalc();
    const amounts = d?.rows?.filter((r) => r.on).map((r) => ({ id: r.id, amount: r.now })) ?? [];
    if (!b || !d || d.saving || !amounts.length) return;
    this.budgetError.set(null);
    this.budgetRecalc.set({ ...d, saving: true });
    try {
      await firstValueFrom(this.api.setBudgetAmounts(b.id, amounts));
    } catch {
      this.budgetRecalc.set({ ...d, saving: false });
      this.budgetError.set(this.t('budget.error.save'));
      return;
    }
    this.budgetRecalc.set(null);
    await this.refreshActiveBudget();
  }
  private billsIn(period: { from: string; to: string }) {
    return findBills(this.todos(), period, toISO(startOfToday()));
  }
  /** What a suggested line is called: the item it is copied from, its sub, else its main. */
  budgetLineName(l: BudgetLine): string {
    return l.item ? l.item.title : l.subId ? this.subName(l.subId) : l.mainId ? this.mainName(l.mainId) : this.t('budget.uncategorized');
  }
  /** Works out the suggested lines from the chosen months and the period. */
  private async suggestBudget(): Promise<void> {
    const run = ++this.budgetSuggestRun; // an answer to an older choice is dropped
    const d = this.budgetDialog();
    this.budgetSuggesting.set(false);
    if (!d?.lines) return;
    if (d.copy) {
      const before = d.lines;
      const lines = d.copy.lines.map((l) => before.find((o) => o.key === l.key && o.edited) ?? l);
      this.budgetDialog.set({ ...d, lines: applyBills(lines, this.billsIn(d), before) });
      return;
    }
    if (!d.months.length || !d.from) {
      this.budgetDialog.set({ ...d, lines: [] });
      return;
    }
    this.budgetSuggesting.set(true);
    this.budgetError.set(null);
    try {
      const b = await firstValueFrom(this.api.getBudgetBaseline(d.months, d.from, d.to));
      const now = this.budgetDialog();
      if (run !== this.budgetSuggestRun || !now?.lines) return;
      this.budgetSuggestMonths.set(b.months);
      this.budgetDialog.set({ ...now, lines: applyBills(toBudgetLines(b, now.lines), this.billsIn(now), now.lines) });
    } catch {
      if (run === this.budgetSuggestRun) this.budgetError.set(this.t('dialog.budget.suggestError'));
    } finally {
      if (run === this.budgetSuggestRun) this.budgetSuggesting.set(false);
    }
  }
  openEditBudget(id: string): void {
    const active = this.activeBudget();
    const b = active?.id === id ? active : this.budgets().find((x) => x.id === id);
    if (!b) return;
    this.budgetError.set(null);
    const empty = ('items' in b ? b.items.length : b.itemCount) === 0;
    const length = budgetLength(b.from, b.to);
    this.budgetMainsOpen.set(new Set());
    this.budgetDialog.set({
      id: b.id, name: b.name, from: b.from, length, to: budgetEnd(b.from, length), months: [...b.baselineMonths], lines: empty ? [] : null,
    });
    void this.suggestBudget();
  }
  updateBudgetDialog(patch: Partial<Omit<BudgetDraft, 'to'>>): void {
    const d = this.budgetDialog();
    if (!d) return;
    const next = { ...d, ...patch };
    this.budgetDialog.set({ ...next, to: budgetEnd(next.from, next.length) });
    if (patch.months || patch.from !== undefined || patch.length !== undefined) void this.suggestBudget();
  }
  /** True while the draft can't be saved — blank name, no start date, or bad lines. */
  budgetDraftInvalid(): boolean {
    const d = this.budgetDialog();
    return !d || !d.name.trim() || !d.from || this.budgetSuggesting()
      || !!d.lines?.some((l) => l.on && lineAmount(l) === null);
  }
  /** Returns the saved budget's id, so a fresh one can be opened straight away. */
  async saveBudget(): Promise<string | null> {
    const d = this.budgetDialog();
    if (!d || this.budgetDraftInvalid()) return null;
    const body: BudgetWrite = { name: d.name.trim(), from: d.from, to: d.to, baselineMonths: d.months };
    const items = linesToItems(d.lines ?? [], (l) => this.budgetLineName(l));
    if (items.length) body.items = items;
    try {
      const saved = d.id == null
        ? await firstValueFrom(this.api.addBudget(body))
        : await firstValueFrom(this.api.updateBudget(d.id, body));
      this.budgetDialog.set(null);
      await this.refreshBudgets();
      if (this.activeBudget()?.id === saved.id) await this.refreshActiveBudget();
      return saved.id;
    } catch {
      this.budgetError.set(this.t('budget.error.save'));
      return null;
    }
  }
  async removeBudget(id: string): Promise<void> {
    await firstValueFrom(this.api.deleteBudget(id));
    if (this.activeBudget()?.id === id) this.closeBudget();
    await this.refreshBudgets();
  }
  /** `after` lets the detail view navigate back to the list once the delete goes through. */
  askRemoveBudget(id: string, after?: () => void): void {
    const active = this.activeBudget();
    const b = active?.id === id ? active : this.budgets().find((x) => x.id === id);
    const name = b?.name ? `“${b.name}”` : this.t('confirm.thisBudget');
    const count = active?.id === id ? active.items.length : (b as BudgetSummary | undefined)?.itemCount ?? 0;
    const note = count === 0
      ? ''
      : this.t(count === 1 ? 'confirm.deleteBudget.noteOne' : 'confirm.deleteBudget.noteMany', { count });
    this.ask({
      title: this.t('confirm.deleteBudget.title'),
      message: this.t('confirm.deleteBudget.message', { name, note }),
      confirmLabel: this.t('confirm.deleteBudget.confirm'),
      run: async () => {
        await this.removeBudget(id);
        after?.();
      },
    });
  }

  openNewBudgetItem(): void {
    if (!this.activeBudget()) return;
    this.expandedMains.set(new Set());
    // No default category: guessing one would quietly skew the planned-vs-actual breakdown.
    this.budgetItemDialog.set({
      id: null, title: '', amountStr: '', qtyStr: '', priceStr: '',
      mainId: null, catIds: [], note: '',
    });
  }
  openEditBudgetItem(itemId: number): void {
    const item = this.activeBudget()?.items.find((i) => i.id === itemId);
    if (!item) return;
    this.expandedMains.set(this.mainsWithSelection(item.catIds));
    this.budgetItemDialog.set({
      id: item.id,
      title: item.title,
      amountStr: String(item.amount),
      qtyStr: item.quantity == null ? '' : String(item.quantity),
      priceStr: item.unitPrice == null ? '' : String(item.unitPrice),
      mainId: item.mainId,
      catIds: [...item.catIds],
      note: item.note ?? '',
    });
  }
  updateBudgetItemDialog(patch: Partial<BudgetItemDraft>): void {
    const d = this.budgetItemDialog();
    if (d) this.budgetItemDialog.set({ ...d, ...patch });
  }
  /** Radio behaviour, but clicking the selected main again clears it (the category is optional). */
  setBudgetItemMain(mainId: string): void {
    const d = this.budgetItemDialog();
    if (d) this.updateBudgetItemDialog({ mainId: d.mainId === mainId ? null : mainId });
  }
  toggleBudgetItemCat(subId: string): void {
    const d = this.budgetItemDialog();
    if (!d) return;
    const has = d.catIds.includes(subId);
    this.updateBudgetItemDialog({ catIds: has ? d.catIds.filter((x) => x !== subId) : [...d.catIds, subId] });
  }
  /** The amount the item would be saved with — drives the dialog's live preview. */
  budgetItemAmount(): number | null {
    const d = this.budgetItemDialog();
    return d ? itemAmount(d.qtyStr, d.priceStr, d.amountStr) : null;
  }
  async saveBudgetItem(): Promise<void> {
    const b = this.activeBudget();
    const d = this.budgetItemDialog();
    if (!b || !d || !d.title.trim()) return;
    const amount = this.budgetItemAmount();
    if (amount === null) return;
    const qty = parseNum(d.qtyStr);
    const price = parseNum(d.priceStr);
    const priced = qty !== null && price !== null;
    const body: BudgetItemWrite = {
      title: d.title.trim(),
      amount,
      quantity: priced ? qty : null,
      unitPrice: priced ? price : null,
      mainId: d.mainId,
      catIds: d.catIds,
      note: d.note.trim() || null,
    };
    try {
      if (d.id == null) await firstValueFrom(this.api.addBudgetItem(b.id, body));
      else await firstValueFrom(this.api.updateBudgetItem(b.id, d.id, body));
      this.budgetItemDialog.set(null);
      await this.refreshActiveBudget();
    } catch {
      this.budgetError.set(this.t('budget.error.save'));
    }
  }
  async removeBudgetItem(itemId: number): Promise<void> {
    const b = this.activeBudget();
    if (!b) return;
    await firstValueFrom(this.api.deleteBudgetItem(b.id, itemId));
    await this.refreshActiveBudget();
  }
  askRemoveBudgetItem(itemId: number): void {
    const item = this.activeBudget()?.items.find((i) => i.id === itemId);
    const name = item?.title.trim() ? `“${item.title.trim()}”` : this.t('confirm.thisBudgetItem');
    this.ask({
      title: this.t('confirm.deleteBudgetItem.title'),
      message: this.t('confirm.deleteBudgetItem.message', { name }),
      confirmLabel: this.t('confirm.deleteBudgetItem.confirm'),
      run: () => this.removeBudgetItem(itemId),
    });
  }
  /** Delete from inside the item dialog: close it, then ask, like the task dialog does. */
  deleteBudgetItemFromDialog(): void {
    const id = this.budgetItemDialog()?.id;
    if (id == null) return;
    this.budgetItemDialog.set(null);
    this.askRemoveBudgetItem(id);
  }

  // ---- selection ----
  isSelected(id: number): boolean { return this.selectedIds().has(id); }
  toggleSelected(id: number): void {
    const next = new Set(this.selectedIds());
    next.has(id) ? next.delete(id) : next.add(id);
    this.selectedIds.set(next);
  }
  /** Enter selection mode (optionally pre-selecting one task). */
  startSelecting(id?: number): void {
    this.selecting.set(true);
    if (id != null) this.selectedIds.set(new Set([id]));
  }
  /** Leave selection mode and drop any selection. */
  stopSelecting(): void {
    this.selecting.set(false);
    this.selectedIds.set(new Set());
  }
  clearSelection(): void { this.selectedIds.set(new Set()); }
  /** Select all visible tasks, or clear if they're already all selected. */
  toggleSelectAllVisible(): void {
    if (this.allVisibleSelected()) this.selectedIds.set(new Set());
    else this.selectedIds.set(new Set(this.visibleTodos().map((t) => t.id)));
  }
  async removeSelected(): Promise<void> {
    const ids = [...this.selectedIds()];
    if (ids.length === 0) return;
    const gone = this.todos().filter((t) => this.selectedIds().has(t.id));
    await firstValueFrom(this.api.bulkDeleteTodos(ids));
    this.stopSelecting();
    await this.refreshTodos();
    this.offerUndoDelete(gone);
  }
  /** After deleting tasks: "Deleted 3 tasks · Undo", which puts them back unchanged. */
  private offerUndoDelete(gone: Todo[]): void {
    if (!gone.length) return;
    this.notify(this.t(gone.length === 1 ? 'undo.deletedTask' : 'undo.deletedTasks', { count: gone.length }), async () => {
      await firstValueFrom(this.api.restoreTodos(gone));
      await this.refreshTodos();
    });
  }
  askRemoveSelected(): void {
    const n = this.selectedIds().size;
    if (n === 0) return;
    if (n === 1) {
      this.ask({
        title: this.t('confirm.deleteTask.title'),
        message: this.t('confirm.deleteTask.message', { name: this.t('confirm.thisTask') }),
        confirmLabel: this.t('confirm.deleteTask.confirm'),
        run: () => this.removeSelected(),
      });
      return;
    }
    this.ask({
      title: this.t('confirm.deleteTasks.title'),
      message: this.t('confirm.deleteTasks.message', { count: n }),
      confirmLabel: this.t('confirm.deleteTasks.confirm', { count: n }),
      run: () => this.removeSelected(),
    });
  }

  // ---- tasks ----
  async toggle(id: number): Promise<void> {
    await firstValueFrom(this.api.toggleTodo(id));
    await this.refreshTodos();
  }
  async remove(id: number): Promise<void> {
    const gone = this.todos().filter((t) => t.id === id);
    await firstValueFrom(this.api.deleteTodo(id));
    await this.refreshTodos();
    this.offerUndoDelete(gone);
  }
  askRemove(id: number): void {
    const t = this.todos().find((x) => x.id === id);
    const name = t?.title.trim() ? `“${t.title.trim()}”` : this.t('confirm.thisTask');
    this.ask({
      title: this.t('confirm.deleteTask.title'),
      message: this.t('confirm.deleteTask.message', { name }),
      confirmLabel: this.t('confirm.deleteTask.confirm'),
      run: () => this.remove(id),
    });
  }
  askDeleteFromDialog(): void {
    const d = this.taskDialog();
    const name = d?.title.trim() ? `“${d.title.trim()}”` : this.t('confirm.thisTask');
    this.ask({
      title: this.t('confirm.deleteTask.title'),
      message: this.t('confirm.deleteTask.message', { name }),
      confirmLabel: this.t('confirm.deleteTask.confirm'),
      run: () => this.deleteFromDialog(),
    });
  }

  /** A new task's subs: the sub open in the sidebar, else the chosen default's sub, if any. */
  private inheritedCatIds(): string[] {
    const f = this.filter();
    if (!isSmart(f)) return [f];
    const sub = this.newTaskDefault().subId;
    return sub ? [sub] : [];
  }
  /** A new task's main: the open sub's main, else the chosen default, else the first main. */
  private inheritedMainId(): string {
    const f = this.filter();
    return (!isSmart(f) && this.mainOfSub(f)) || this.newTaskDefault().mainId || this.firstMainId();
  }

  openNew(): void {
    this.voiceHeard.set(null);
    const due = this.filter() === 'today' ? toISO(startOfToday()) : null;
    const catIds = this.inheritedCatIds();
    this.instances.set(null);
    this.expandedMains.set(this.mainsWithSelection(catIds));
    this.taskDialog.set({
      id: null, title: '', due, mainId: this.inheritedMainId(), catIds, amountStr: '', dateKind: 'due',
      bankAccountId: null, note: '', recurrence: 'none', alarmAt: null, repeatTimes: [], applyAll: false, match: '', onlyAmount: false,
    });
  }
  openEdit(id: number): void {
    this.voiceHeard.set(null);
    const t = this.todos().find((x) => x.id === id);
    if (!t) return;
    this.instances.set(null);
    if ((t.recurrence ?? 'none') !== 'none' || t.seriesId != null) void this.loadInstances(id);
    this.expandedMains.set(this.mainsWithSelection(t.catIds));
    this.taskDialog.set({
      id, title: t.title, due: t.due, mainId: t.mainId || this.firstMainId(), catIds: [...t.catIds],
      amountStr: t.amount == null ? '' : String(t.amount), dateKind: t.dateKind ?? 'due',
      bankAccountId: t.bankAccountId ?? (t.dateKind === 'transaction' ? this.defaultAccountId() : null),
      note: t.note ?? '', recurrence: t.recurrence ?? 'none', alarmAt: t.alarmAt ?? null,
      repeatTimes: [...(t.repeatTimes ?? [])],
      applyAll: false, match: t.title.trim(), onlyAmount: false,
    });
  }
  /** The occurrences of the repeating task open in the dialog; null while loading or for other tasks. */
  readonly instances = signal<Instances | null>(null);
  /** Those occurrences grouped by day, newest first, with a label for each day. */
  readonly instanceDays = computed(() => {
    const days: { due: string; label: string; items: Instance[] }[] = [];
    for (const i of this.instances()?.instances ?? []) {
      const last = days[days.length - 1];
      if (last?.due === i.due) last.items.push(i);
      else days.push({ due: i.due, label: pastDayLabel(i.due, this.lang()), items: [i] });
    }
    // Newest day first, but its times in the order of the day.
    for (const d of days) d.items.sort((x, y) => (x.time ?? '').localeCompare(y.time ?? ''));
    return days;
  });
  async loadInstances(id: number): Promise<void> {
    const list = await firstValueFrom(this.api.getInstances(id)).catch(() => null);
    if (this.taskDialog()?.id === id) this.instances.set(list);
  }
  /**
   * Ticks one occurrence off, or takes the tick back. Ticking off the open one brings in the next,
   * like the checkbox in the list; the dialog then moves on to that next one.
   */
  async toggleInstance(i: Instance): Promise<void> {
    const id = this.taskDialog()?.id;
    if (id == null) return;
    try {
      const list = await firstValueFrom(this.api.setInstance(id, { due: i.due, time: i.time, done: !i.done }));
      await this.refreshTodos();
      if (this.taskDialog()?.id !== id) return;
      if (i.current && list.currentId != null && list.currentId !== id) this.openEdit(list.currentId);
      else this.instances.set(list);
    } catch {
      this.notify(this.t('instances.failed'));
    }
  }
  /** Ticks one of today's times off on a task's row, or takes the tick back. */
  async toggleSlot(id: number, slot: TodaySlot): Promise<void> {
    if (slot.later) return;
    try {
      await firstValueFrom(this.api.setInstance(id, { due: toISO(startOfToday()), time: slot.time, done: !slot.done }));
    } catch {
      this.notify(this.t('instances.failed'));
    }
    await this.refreshTodos();
  }
  /** "Monthly" etc. for a repetition, in the app's language. */
  recurrenceLabel(r: Recurrence): string { return this.t(RECURRENCE_KEYS[r]); }
  /** "Daily 08:00 · 14:00" for a task that comes back several times a day, else as recurrenceLabel. */
  repeatLabel(t: Pick<Todo, 'recurrence' | 'repeatTimes'>): string {
    const r = t.recurrence ?? 'none';
    const times = r === 'daily' ? (t.repeatTimes ?? []) : [];
    return times.length ? `${this.recurrenceLabel(r)} ${times.join(' · ')}` : this.recurrenceLabel(r);
  }
  /**
   * Adds a time of day to the daily task in the dialog. A task with no alarm yet gets one at the
   * first of its times still ahead, so it shows (and rings) when it is next due; while the alarm
   * is still that automatic one it follows the times. An alarm the user picked stays.
   */
  addRepeatTime(hhmm: string): void {
    const d = this.taskDialog();
    if (!d) return;
    const repeatTimes = addRepeatTime(d.repeatTimes, hhmm);
    const automatic = !d.alarmAt || (d.repeatTimes.length > 0 && d.alarmAt === nextRepeatAlarm(d.repeatTimes, d.due));
    const alarmAt = automatic ? nextRepeatAlarm(repeatTimes, d.due) : d.alarmAt;
    // The automatic alarm is when the task is next due, so its date is the task's date too.
    const due = automatic && alarmAt ? alarmAt.slice(0, 10) : d.due;
    this.updateDialog({ repeatTimes, alarmAt, due });
  }
  removeRepeatTime(hhmm: string): void {
    const d = this.taskDialog();
    if (d) this.updateDialog({ repeatTimes: d.repeatTimes.filter((t) => t !== hhmm) });
  }
  isMainExpanded(id: string): boolean { return this.expandedMains().has(id); }
  toggleMainExpand(id: string): void {
    const next = new Set(this.expandedMains());
    if (next.has(id)) next.delete(id); else next.add(id);
    this.expandedMains.set(next);
  }
  private mainsWithSelection(catIds: string[]): Set<string> {
    return new Set(this.subs().filter((s) => catIds.includes(s.id)).map((s) => s.mainId));
  }
  updateDialog(patch: Partial<TaskDraft>): void {
    const d = this.taskDialog();
    if (!d) return;
    const next = { ...d, ...patch };
    // Turning a task into a transaction gives it the only account there is (one is required).
    if (patch.dateKind === 'transaction' && next.bankAccountId == null) next.bankAccountId = this.defaultAccountId();
    this.taskDialog.set(next);
  }
  /** Select the required single main category (radio behaviour). */
  setDraftMain(mainId: string): void {
    this.updateDialog({ mainId });
  }
  toggleDraftCat(subId: string): void {
    const d = this.taskDialog();
    if (!d) return;
    const has = d.catIds.includes(subId);
    this.updateDialog({ catIds: has ? d.catIds.filter((x) => x !== subId) : [...d.catIds, subId] });
  }
  /** Narrow the "apply to all" match to a selected part of the title (empty resets to the full title). */
  setDraftMatch(text: string): void {
    const d = this.taskDialog();
    if (!d) return;
    const m = text.trim();
    this.updateDialog({ match: m || d.title.trim() });
  }
  /**
   * Tasks the "apply to all" would recategorize: those in the current query/filter view
   * (`visibleTodos`) whose title contains the draft's match substring. Scoping to the visible
   * set means editing never reaches tasks the user has filtered out. With "only this amount"
   * ticked, a task must also have exactly the amount in the dialog.
   */
  private draftMatchTargets(): Todo[] {
    const d = this.taskDialog();
    if (!d) return [];
    const m = d.match.trim().toLowerCase();
    if (!m) return [];
    const amount = d.onlyAmount ? this.draftAmount() : null;
    return this.visibleTodos().filter((t) => t.title.trim().toLowerCase().includes(m)
      && (amount == null || sameAmount(t.amount, amount)));
  }
  /** The amount typed in the task dialog, or null when it is empty or not a number. */
  draftAmount(): number | null {
    const s = this.taskDialog()?.amountStr.trim() ?? '';
    const n = s === '' ? NaN : parseFloat(s);
    return Number.isNaN(n) ? null : n;
  }
  /** How many tasks in the current query the "apply to all" would recategorize. */
  draftMatchCount(): number {
    return this.draftMatchTargets().length;
  }
  async saveTask(): Promise<void> {
    const d = this.taskDialog();
    if (!d || !d.title.trim() || !d.mainId) return;
    if (d.dateKind === 'due' && !d.due) return; // a task needs a do-it date
    const parsed = d.amountStr.trim() !== '' ? parseFloat(d.amountStr) : NaN;
    const amount = Number.isNaN(parsed) ? null : parsed;
    const note = d.note.trim() || null;
    const body = {
      title: d.title.trim(), due: d.due, amount, dateKind: d.dateKind,
      mainId: d.mainId, catIds: d.catIds, bankAccountId: d.bankAccountId, note,
      recurrence: d.dateKind === 'due' ? d.recurrence : 'none' as const,
      alarmAt: d.dateKind === 'due' ? d.alarmAt : null,
      repeatTimes: d.dateKind === 'due' && d.recurrence === 'daily' ? d.repeatTimes : [],
    };
    // Capture the "apply to all" targets from the current query before the update refreshes state.
    const targetIds = d.id != null && d.applyAll ? this.draftMatchTargets().map((t) => t.id) : [];
    if (d.id == null) await firstValueFrom(this.api.createTodo(body));
    else await firstValueFrom(this.api.updateTodo(d.id, body));
    // Push this main + subs onto the current query's tasks whose title contains the match.
    if (targetIds.length) {
      await firstValueFrom(this.api.bulkCategorizeTodos(targetIds, d.mainId, d.catIds));
    }
    this.taskDialog.set(null);
    await this.refreshTodos();
  }
  async deleteFromDialog(): Promise<void> {
    const d = this.taskDialog();
    if (d?.id != null) await this.remove(d.id);
    this.taskDialog.set(null);
  }

  // ---- voice capture ----

  /** Whether this browser can listen. A method, not a signal, so it always reads live. */
  voiceSupported(): boolean {
    return this.speech.supported;
  }

  /** A SpeechRecognition error code as a translated, actionable message. */
  voiceErrorMessage(code: string): string {
    return this.t(VOICE_ERROR_KEYS[code] ?? 'voice.error.generic');
  }

  /** Open the mic dialog and start listening (or show the unsupported state). */
  openVoice(): void {
    this.voiceOpen.set(true);
    this.startVoice();
  }

  /** Switch the spoken language, restarting the recogniser if it is already listening. */
  setVoiceLang(lang: Lang): void {
    if (lang === this.voiceLang()) return;
    this.voiceLang.set(lang);
    writeStoredVoiceLang(lang);
    if (this.voiceListening()) {
      // The recogniser's language is fixed once it starts, so take it from the top.
      this.speech.abort();
      this.startVoice();
    }
  }

  /** (Re)start listening. Comes back false — not listening — when the browser can't. */
  startVoice(): void {
    this.voiceTranscript.set('');
    this.voiceError.set(null);
    const started = this.speech.start(this.voiceLang(), {
      // An empty chunk (Android sends one after a short word) must not wipe out what was heard.
      onTranscript: (text, _final, alts) => { const said = text || alts[0] || ''; if (said) this.voiceTranscript.set(said); },
      onError: (code) => {
        this.voiceError.set(this.t(VOICE_ERROR_KEYS[code] ?? 'voice.error.generic'));
        this.voiceListening.set(false);
      },
      onEnd: () => {
        this.voiceListening.set(false);
        const heard = this.voiceTranscript().trim();
        if (this.voiceError()) return;
        // A clean end with words in it means the user finished talking.
        if (heard) this.applyVoice(heard);
        else this.voiceError.set(this.t('voice.error.noSpeech'));
      },
    });
    this.voiceListening.set(started);
  }

  /** Stop listening and use whatever was heard. */
  stopVoice(): void {
    this.speech.stop();
  }

  /** Close the mic dialog, throwing the utterance away. */
  cancelVoice(): void {
    this.speech.abort();
    this.voiceListening.set(false);
    this.voiceOpen.set(false);
    this.voiceTranscript.set('');
    this.voiceError.set(null);
  }

  /**
   * Turns a transcript into a draft. The normal "new task" dialog is opened first so the
   * filter-inherited category and date still apply, then what was heard is patched over it.
   * Nothing is written — the user still presses Save.
   */
  private applyVoice(text: string): void {
    const r = parseVoiceCommand(text, this.voiceLang(), this.mains(), this.subs());
    this.voiceOpen.set(false);
    this.voiceTranscript.set('');
    this.openNew();
    const d = this.taskDialog();
    if (!d) return;
    const catIds = r.subId && !d.catIds.includes(r.subId) ? [...d.catIds, r.subId] : d.catIds;
    this.updateDialog({
      title: r.title || d.title,
      due: r.due ?? d.due,
      mainId: r.mainId ?? d.mainId,
      catIds,
      amountStr: r.amount == null ? d.amountStr : String(r.amount),
      // The amount field only shows on a transaction, so hearing money implies the kind.
      dateKind: r.amount == null ? d.dateKind : 'transaction',
    });
    if (r.subId) {
      const owner = this.mainOfSub(r.subId);
      if (owner) this.expandedMains.set(new Set(this.expandedMains()).add(owner));
    }
    this.voiceHeard.set(text); // after openNew(), which clears it
  }

  // ---- categories ----
  selectMain(id: string): void { this.selectedMain.set(id); }

  async addMain(): Promise<void> {
    const name = this.newMain().trim();
    if (!name) return;
    const created = await firstValueFrom(this.api.addMain(name));
    this.newMain.set('');
    await this.refreshCategories();
    this.selectedMain.set(created.id);
  }
  async addSub(): Promise<void> {
    const name = this.newSub().trim();
    const mainId = this.selectedMain();
    if (!name || !mainId) return;
    await firstValueFrom(this.api.addSub(mainId, name));
    this.newSub.set('');
    await this.refreshCategories();
  }
  async removeMain(id: string): Promise<void> {
    this.catError.set(null);
    try {
      await firstValueFrom(this.api.deleteMain(id));
    } catch {
      // Blocked (409) when the main is still a task's required category.
      this.catError.set(this.t('cat.error.mainInUse'));
      return;
    }
    if (this.filter() === id) this.filter.set('all');
    await Promise.all([this.refreshCategories(), this.refreshTodos()]);
    if (this.selectedMain() === id) this.selectedMain.set(this.mains()[0]?.id ?? null);
  }
  askRemoveMain(id: string): void {
    const m = this.mains().find((x) => x.id === id);
    const name = m?.name ? `“${m.name}”` : this.t('confirm.thisCategory');
    const subCount = this.subsOf(id).length;
    const note = subCount === 0 ? ''
      : this.t(subCount === 1 ? 'confirm.deleteMain.noteOne' : 'confirm.deleteMain.noteMany', { count: subCount });
    this.ask({
      title: this.t('confirm.deleteMain.title'),
      message: this.t('confirm.deleteMain.message', { name, note }),
      confirmLabel: this.t('confirm.deleteMain.confirm'),
      run: () => this.removeMain(id),
    });
  }
  async removeSub(id: string): Promise<void> {
    await firstValueFrom(this.api.deleteSub(id));
    if (this.filter() === id) this.filter.set('all');
    await Promise.all([this.refreshCategories(), this.refreshTodos(), this.refreshTitleDefaults()]);
  }
  askRemoveSub(id: string): void {
    const s = this.subs().find((x) => x.id === id);
    const name = s?.name ? `“${s.name}”` : this.t('confirm.thisSubCategory');
    const note = s && s.taskCount > 0
      ? this.t(s.taskCount === 1 ? 'confirm.deleteSub.noteOne' : 'confirm.deleteSub.noteMany', { count: s.taskCount })
      : '';
    this.ask({
      title: this.t('confirm.deleteSub.title'),
      message: this.t('confirm.deleteSub.message', { name, note }),
      confirmLabel: this.t('confirm.deleteSub.confirm'),
      run: () => this.removeSub(id),
    });
  }
  openRename(kind: 'main' | 'sub', id: string, value: string): void {
    this.catDialog.set({ kind, id, value });
  }
  async saveCat(): Promise<void> {
    const c = this.catDialog();
    const v = c?.value.trim();
    if (!c || !v) return;
    if (c.kind === 'main') await firstValueFrom(this.api.renameMain(c.id, v));
    else await firstValueFrom(this.api.renameSub(c.id, v));
    this.catDialog.set(null);
    await this.refreshCategories();
  }

  /** Open the "move sub category" dialog, defaulting to the first other main. No-op if none exist. */
  openMoveSub(id: string): void {
    const s = this.subs().find((x) => x.id === id);
    if (!s) return;
    const target = this.mains().find((m) => m.id !== s.mainId);
    if (!target) return; // nowhere to move it
    const affected = this.todos().filter((t) => t.mainId === s.mainId && t.catIds.includes(id)).length;
    this.moveSubDialog.set({
      id, name: s.name, fromMainId: s.mainId, toMainId: target.id, affected, reassign: affected > 0,
    });
  }
  updateMoveSub(patch: Partial<MoveSubDraft>): void {
    const d = this.moveSubDialog();
    if (d) this.moveSubDialog.set({ ...d, ...patch });
  }
  /** Main categories the sub can be moved to (everything but its current one). */
  moveSubTargets(): Main[] {
    const d = this.moveSubDialog();
    return d ? this.mains().filter((m) => m.id !== d.fromMainId) : [];
  }
  async saveMoveSub(): Promise<void> {
    const d = this.moveSubDialog();
    if (!d || !d.toMainId || d.toMainId === d.fromMainId) return;
    const reassign = d.affected > 0 && d.reassign;
    await firstValueFrom(this.api.moveSub(d.id, d.toMainId, reassign));
    this.moveSubDialog.set(null);
    // Categories change either way; tasks + import defaults only when we reassigned, but refreshing
    // all three is cheap and keeps the counts and preselections consistent.
    await Promise.all([this.refreshCategories(), this.refreshTodos(), this.refreshTitleDefaults()]);
  }

  // ---- import ----
  /**
   * A bank's file is about to be loaded: from here on only that bank's accounts can be used.
   * False when another bank's file is already loaded, since one import goes to one account.
   */
  startBankFile(bank: BankFileType): boolean {
    const current = this.importBank();
    if (current && current !== bank) return false;
    this.importBank.set(bank);
    this.keepValidImportAccount();
    // No account for this bank yet: suggest a name that will match it.
    if (!this.importAccountChoices().length && !this.newBankAccount().trim()) this.newBankAccount.set(bank);
    return true;
  }
  loadSampleImport(): void { this.importBank.set(null); this.importText.set(SAMPLE_IMPORT); this.importRows.set(null); this.importSelected.set(new Set()); }
  clearImport(): void { this.importText.set(''); this.importRows.set(null); this.importSelected.set(new Set()); }
  /** Drop the whole parsed preview but keep the pasted text, so it can simply be parsed again. */
  clearImportPreview(): void { this.importRows.set(null); this.importSelected.set(new Set()); }
  /** Appends parsed rows (each already `date\ttitle\tamount`) to the import text box. */
  appendImportRows(rows: string[]): void {
    if (rows.length === 0) return;
    const cur = this.importText();
    const sep = cur && !cur.endsWith('\n') ? '\n' : '';
    this.importText.set(cur + sep + rows.join('\n'));
  }
  setImportSkipDuplicates(on: boolean): void {
    this.importSkipDuplicates.set(on);
    try { localStorage.setItem(IMPORT_SKIP_DUPS_KEY, on ? '1' : '0'); } catch { /* storage may be unavailable */ }
  }
  /** Show a message that stays until OK is pressed (or a newer one replaces it); with `undo`, also an Undo button. */
  notify(text: string, undo?: () => Promise<void> | void): void {
    this.flash.set({ text, undo });
  }
  dismissFlash(): void {
    this.flash.set(null);
  }
  /** The Undo button: reverse the last action once, then say so. */
  async undoFlash(): Promise<void> {
    const undo = this.flash()?.undo;
    if (!undo) return;
    this.flash.set(null);
    await undo();
    this.notify(this.t('undo.done'));
  }
  /**
   * Parse the pasted/loaded text into preview rows. With "leave out rows that already exist" on,
   * rows a saved task covers are dropped. Returns how many rows were shown and how many left out.
   */
  async parseImport(): Promise<{ rows: number; skipped: number }> {
    const text = this.importText();
    const rows = await firstValueFrom(this.api.parseImport(text));
    this.parsedFrom.set({ text, skip: this.importSkipDuplicates() });
    // Each row needs a main. In order: a saved title default, a suggestion learned from earlier
    // transactions of the same merchant, else the batch default (which then follows the dropdown).
    const def = this.importMainId() ?? this.firstMainId();
    const suggest = buildImportSuggester(this.todos());
    const knownMains = new Set(this.mains().map((m) => m.id));
    const knownSubs = new Set(this.subs().map((x) => x.id));
    const mapped = rows.map((r): ImportRow => {
      const row = { ...r, note: r.note ?? '' };
      if (r.mainId || r.catIds.length) {
        return { ...row, mainId: r.mainId ?? def, origin: 'saved', mainFromBatch: !r.mainId };
      }
      const s = suggest(r.title);
      if (s && knownMains.has(s.mainId)) {
        return {
          ...row, mainId: s.mainId, catIds: s.catIds.filter((id) => knownSubs.has(id)),
          origin: 'suggested', mainFromBatch: false, suggestion: { count: s.count, example: s.example },
        };
      }
      return { ...row, mainId: def, mainFromBatch: true };
    });
    let kept = mapped;
    if (this.importSkipDuplicates()) {
      const dups = duplicateRowKeys(mapped, this.todos());
      kept = mapped.filter((r) => !dups.has(r.key));
    }
    this.importRows.set(kept.length ? kept : null);
    // Start with nothing selected so the user opts rows in deliberately.
    this.importSelected.set(new Set());
    return { rows: kept.length, skipped: mapped.length - kept.length };
  }
  /** Toggle whether a single preview row is selected for import. */
  toggleImportSelected(key: number): void {
    const next = new Set(this.importSelected());
    if (next.has(key)) next.delete(key); else next.add(key);
    this.importSelected.set(next);
  }
  /** Add or remove the given preview-row keys from the current selection. */
  setImportSelected(keys: Iterable<number>, on: boolean): void {
    const next = new Set(this.importSelected());
    for (const key of keys) {
      if (on) next.add(key); else next.delete(key);
    }
    this.importSelected.set(next);
  }
  /**
   * Drop preview rows the user does not want to import at all. Nothing is saved yet, so this only
   * discards the parsed rows — re-parsing the pasted text brings them back. Once the last row is
   * gone the preview returns to its empty state.
   */
  removeImportRows(keys: Iterable<number>): void {
    const rows = this.importRows();
    if (!rows) return;
    const drop = new Set(keys);
    const kept = rows.filter((r) => !drop.has(r.key));
    if (kept.length === rows.length) return;
    const prevSel = this.importSelected();
    this.importRows.set(kept.length ? kept : null);
    const sel = new Set(prevSel);
    for (const key of drop) sel.delete(key);
    this.importSelected.set(sel);
    const n = rows.length - kept.length;
    this.notify(this.t(n === 1 ? 'undo.removedRow' : 'undo.removedRows', { count: n }), () => {
      this.importRows.set(rows);
      this.importSelected.set(prevSel);
    });
  }
  /**
   * Set the batch default main and remember it across sessions. Parsed rows still on the batch
   * default follow it; rows set by a saved default, a suggestion or the user keep theirs.
   */
  setImportMain(mainId: string | null): void {
    this.importMainId.set(mainId);
    writeStoredImportMain(mainId);
    const rows = this.importRows();
    if (mainId && rows) this.importRows.set(rows.map((r) => (r.mainFromBatch ? { ...r, mainId } : r)));
  }
  /** Ask before replacing all data with a backup (the backups page runs the restore). */
  confirmRestoreBackup(when: string, run: () => Promise<void>): void {
    this.ask({
      title: this.t('confirm.restoreBackup.title'),
      message: this.t('confirm.restoreBackup.message', { when }),
      confirmLabel: this.t('confirm.restoreBackup.confirm'),
      run,
    });
  }
  /** Ask before importing a selection that includes rows a saved task already covers. */
  /** Ask before dropping the given preview rows ("Delete selected"). */
  confirmRemoveImportRows(keys: Iterable<number>): void {
    const list = [...keys];
    if (!list.length) return;
    this.ask({
      title: this.t(list.length === 1 ? 'confirm.deleteImportRows.titleOne' : 'confirm.deleteImportRows.title', { count: list.length }),
      message: this.t('confirm.deleteImportRows.message'),
      confirmLabel: this.t('confirm.deleteImportRows.confirm'),
      run: () => this.removeImportRows(list),
    });
  }
  confirmImportDuplicates(count: number, run: () => void | Promise<void>): void {
    this.ask({
      title: this.t('confirm.importDuplicates.title'),
      message: this.t('confirm.importDuplicates.message', { count }),
      confirmLabel: this.t('confirm.importDuplicates.confirm'),
      confirmKind: 'primary',
      run,
    });
  }
  /**
   * Import the selected, importable rows and leave the rest in the preview to keep working on.
   * Returns true when nothing is left to import (the preview was fully cleared).
   */
  async commitImport(): Promise<boolean> {
    const all = this.importRows() ?? [];
    const sel = this.importSelected();
    const rows = all.filter((r) => r.ok && sel.has(r.key));
    if (!rows.length) return false;
    const bankAccountId = this.importAccountId();
    if (!bankAccountId) return false; // required: the view keeps Import disabled until one is chosen
    const bank = this.importBank();
    if (bank && !this.importAccountChoices().some((a) => a.id === bankAccountId)) return false; // another bank's
    const fallback = this.importMainId() ?? this.firstMainId();
    const body: ImportCommitRow[] = rows.map((r) => ({
      title: r.title, date: r.date, amount: r.amount,
      mainId: r.mainId ?? fallback, catIds: r.catIds, bankAccountId,
      note: (r.note ?? '').trim() || null,
    }));
    const created = await firstValueFrom(this.api.commitImport(body));
    // Undo deletes the new tasks and puts the preview back exactly as it was before importing.
    const prevText = this.importText();
    this.notify(this.t(rows.length === 1 ? 'import.doneOne' : 'import.done', { count: rows.length }), async () => {
      await firstValueFrom(this.api.bulkDeleteTodos(created.map((t) => t.id)));
      this.importText.set(prevText);
      this.importBank.set(bank);
      this.keepValidImportAccount();
      this.importRows.set(all);
      this.importSelected.set(sel);
      await Promise.all([this.refreshTodos(), this.refreshBankAccounts()]);
    });
    // Keep whatever wasn't just imported so the user can continue with it.
    const imported = new Set(rows.map((r) => r.key));
    const remaining = all.filter((r) => !imported.has(r.key));
    if (remaining.length) {
      this.importRows.set(remaining);
      // The leftovers are the rows the user chose not to import — keep them unselected.
      this.importSelected.set(new Set());
    } else {
      this.importText.set('');
      this.importRows.set(null);
      this.importSelected.set(new Set());
    }
    this.filter.set('all');
    // Imported tasks now use this account, so refresh usage counts too.
    await Promise.all([this.refreshTodos(), this.refreshBankAccounts()]);
    return remaining.length === 0;
  }

  // ---- bank accounts ----
  /** Set the account imported tasks belong to and remember it across sessions. */
  setImportAccount(id: string | null): void {
    if (id && this.importBank() && !this.importAccountChoices().some((a) => a.id === id)) return; // another bank's
    this.importAccountId.set(id);
    writeStoredImportAccount(id);
  }
  /** Adds a new bank account and selects it for import. */
  async addBankAccount(): Promise<void> {
    const name = this.newBankAccount().trim();
    if (!name) return;
    this.bankAccountError.set(null);
    try {
      const created = await firstValueFrom(this.api.addBankAccount(name));
      this.newBankAccount.set('');
      await this.refreshBankAccounts();
      this.setImportAccount(created.id);
    } catch {
      this.bankAccountError.set(this.t('bank.error.add', { name }));
    }
  }
  /** Deletes a bank account. Only unused accounts can be removed (enforced by the API). */
  async removeBankAccount(id: string): Promise<void> {
    this.bankAccountError.set(null);
    try {
      await firstValueFrom(this.api.deleteBankAccount(id));
      if (this.importAccountId() === id) this.setImportAccount(null);
      await this.refreshBankAccounts();
    } catch {
      this.bankAccountError.set(this.t('bank.error.delete'));
    }
  }

  // ---- ask claude ----
  /** Checks once whether the server can reach the API, so the view can say so before you type. */
  async refreshAskStatus(): Promise<void> {
    try {
      this.askConfigured.set((await firstValueFrom(this.api.getAskStatus())).configured);
    } catch {
      this.askConfigured.set(false);
    }
  }
  /**
   * Sends the box's contents as the next question and streams the answer in.
   * The assistant turn is appended empty and filled as chunks arrive, so the
   * answer appears as it is written.
   */
  async sendAsk(): Promise<void> {
    const question = this.askInput().trim();
    if (!question || this.askBusy()) return;

    this.askError.set(null);
    this.askInput.set('');
    this.askMessages.update((m) => [
      ...m,
      { role: 'user', content: question },
      { role: 'assistant', content: '', tools: [] },
    ]);
    this.askBusy.set(true);

    // Everything except the empty assistant turn we just parked at the end.
    const history = this.askMessages().slice(0, -1);
    this.askAbort = new AbortController();
    try {
      await this.api.streamAsk(history, (e) => this.applyAskEvent(e), this.askAbort.signal);
    } catch (e) {
      // An abort is the user pressing Stop — keep whatever arrived, say nothing.
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        this.askError.set(this.t('ask.error'));
      }
    } finally {
      this.askBusy.set(false);
      this.askAbort = null;
      // Drop the assistant turn if nothing at all came back, so the transcript has
      // no blank bubble. A turn that only ran lookups is worth keeping — it shows
      // what happened before the answer was cut off.
      this.askMessages.update((m) => {
        const last = m[m.length - 1];
        return last?.role === 'assistant' && !last.content && !last.tools?.length ? m.slice(0, -1) : m;
      });
    }
  }
  /** Stops generating; the partial answer stays in the conversation. */
  stopAsk(): void {
    this.askAbort?.abort();
  }
  clearAsk(): void {
    this.stopAsk();
    this.askMessages.set([]);
    this.askError.set(null);
  }
  /** Folds one stream event into the assistant turn currently being written. */
  private applyAskEvent(e: AskEvent): void {
    if (e.t === 'error') {
      this.askError.set(e.v);
      return;
    }
    this.askMessages.update((m) => {
      const last = m[m.length - 1];
      if (!last || last.role !== 'assistant') return m;
      const next: AskMessage = e.t === 'tool'
        ? { ...last, tools: [...(last.tools ?? []), e.v] }
        : { ...last, content: last.content + e.v };
      return [...m.slice(0, -1), next];
    });
  }

  /** Open the categories dialog for a row; a group opens it with "Apply to all" on and its text as the match. */
  openImportCat(key: number, opts: { applyAll?: boolean; match?: string } = {}): void {
    const r = (this.importRows() ?? []).find((x) => x.key === key);
    if (!r) return;
    // Pre-select the remembered default that fills this row (longest text wins; one limited to
    // this amount beats the same text for any amount), so re-opening a remembered row keeps
    // its match and amount limit, not the whole title.
    const rule = bestRule(this.titleDefaults(), r.title, r.amount);
    const remembered = rule ? this.rememberedMatch(r.title, rule.normalizedTitle) : null;
    this.importCat.set({
      key, title: r.title, match: opts.match ?? remembered ?? r.title,
      mainId: r.mainId || this.importMainId() || this.firstMainId(),
      catIds: [...(r.catIds ?? [])], note: r.note ?? '', applyAll: opts.applyAll ?? false,
      remember: remembered !== null,
      amount: r.amount, onlyAmount: rule?.amount != null,
    });
  }
  /** The original-case slice of `title` that a remembered default's text matches. */
  private rememberedMatch(title: string, ruleText: string): string {
    const i = title.toLowerCase().indexOf(ruleText);
    return i >= 0 ? title.substring(i, i + ruleText.length) : ruleText;
  }
  /** Narrow the "apply to all" match to a selected part of the title (empty resets to the full title). */
  /** The match as it is being typed (may be empty for a moment; `setImportCatMatch` settles it on leaving the field). */
  typeImportCatMatch(text: string): void {
    const c = this.importCat();
    if (c) this.importCat.set({ ...c, match: text });
  }
  setImportCatMatch(text: string): void {
    const c = this.importCat();
    if (!c) return;
    const m = text.trim();
    this.importCat.set({ ...c, match: m || c.title });
  }
  /** Select the required single main category for the import row (radio behaviour). */
  setImportCatMain(mainId: string): void {
    const c = this.importCat();
    if (c) this.importCat.set({ ...c, mainId });
  }
  setImportCatNote(note: string): void {
    const c = this.importCat();
    if (c) this.importCat.set({ ...c, note });
  }
  /**
   * Adds a subcategory under a main while categorizing an import row, and selects it for the row.
   * A name that main already has (any case) just selects that one. Returns false if it failed.
   */
  async addImportSub(mainId: string, name: string): Promise<boolean> {
    const n = name.trim();
    if (!n || !this.importCat()) return false;
    const existing = this.subsOf(mainId).find((s) => s.name.trim().toLowerCase() === n.toLowerCase());
    let id = existing?.id;
    if (!id) {
      try {
        id = (await firstValueFrom(this.api.addSub(mainId, n))).id;
        await this.refreshCategories();
      } catch {
        this.notify(this.t('import.newSubFailed'));
        return false;
      }
    }
    if (!this.importCat()?.catIds.includes(id)) this.toggleImportCat(id);
    return true;
  }
  toggleImportCat(id: string): void {
    const c = this.importCat();
    if (!c) return;
    const has = c.catIds.includes(id);
    const catIds = has ? c.catIds.filter((x) => x !== id) : [...c.catIds, id];
    this.importCat.set({ ...c, catIds });
    // Selecting a lone sub that belongs to another main: offer to switch the chosen category to match.
    if (!has && catIds.length === 1) {
      const owner = this.mainOfSub(id);
      if (owner && owner !== c.mainId) {
        this.ask({
          title: this.t('confirm.importCatSwitchMain.title'),
          message: this.t('confirm.importCatSwitchMain.message', { sub: this.subName(id), main: this.mainName(owner) }),
          confirmLabel: this.t('confirm.importCatSwitchMain.confirm', { main: this.mainName(owner) }),
          confirmKind: 'primary',
          run: () => { const cur = this.importCat(); if (cur) this.importCat.set({ ...cur, mainId: owner }); },
        });
      }
    }
  }
  setImportCatFlag(k: 'applyAll' | 'remember' | 'onlyAmount', v: boolean): void {
    const c = this.importCat();
    if (c) this.importCat.set({ ...c, [k]: v });
  }
  async saveImportCat(): Promise<void> {
    const c = this.importCat();
    if (!c || !c.mainId) return;
    // Warn when the chosen category offers sub categories but none of them is selected.
    const mainHasSubs = this.subsOf(c.mainId).length > 0;
    const noneForMain = !c.catIds.some((id) => this.mainOfSub(id) === c.mainId);
    if (mainHasSubs && noneForMain) {
      this.ask({
        title: this.t('confirm.importCatNoSub.title'),
        message: this.t('confirm.importCatNoSub.message', { main: this.mainName(c.mainId) }),
        confirmLabel: this.t('confirm.importCatNoSub.confirm'),
        run: () => this.applyImportCat(),
      });
      return;
    }
    await this.applyImportCat();
  }
  private async applyImportCat(): Promise<void> {
    const c = this.importCat();
    if (!c || !c.mainId) return;
    const match = c.match.trim().toLowerCase();
    const amount = c.onlyAmount && c.amount != null ? c.amount : null;
    // Apply the main + subs + note to this row (and rows whose title contains the match, and
    // with "only this amount" also have the same amount, if requested).
    this.importRows.set((this.importRows() ?? []).map((r) =>
      r.key === c.key || (c.applyAll && match !== '' && r.title.trim().toLowerCase().includes(match)
        && (amount == null || sameAmount(r.amount, amount)))
        ? { ...r, mainId: c.mainId, catIds: [...c.catIds], note: c.note, ...SET_BY_USER } : r));
    // Close now: the row change above is applied, so persistence below must not gate the dialog.
    this.importCat.set(null);
    // Persist / clear the remembered default under the chosen merchant substring (main + subs).
    if (match) {
      if (c.remember) await firstValueFrom(this.api.putTitleDefault(match, c.catIds, c.mainId, amount));
      else await firstValueFrom(this.api.deleteTitleDefault(match, amount));
    }
    await this.refreshTitleDefaults();
  }

  /** Open the split dialog for a row, pre-filling part 1 with half its amount. */
  openImportSplit(key: number): void {
    const r = (this.importRows() ?? []).find((x) => x.key === key);
    if (!r || r.amount == null) return; // only amount-bearing rows can be split
    const half = Math.round((r.amount / 2) * 100) / 100;
    this.importSplit.set({ key, title: r.title, total: r.amount, aTitle: r.title, aAmount: String(half), bTitle: r.title });
  }
  setImportSplitField(k: 'aTitle' | 'aAmount' | 'bTitle', v: string): void {
    const s = this.importSplit();
    if (s) this.importSplit.set({ ...s, [k]: v });
  }
  /**
   * Replace the split row with its two parts. Part 1 keeps the row's key and takes the
   * entered amount; part 2 gets a fresh key and the remainder (total − part 1), so the two
   * always add back up to the original.
   */
  saveImportSplit(): void {
    const s = this.importSplit();
    if (!s) return;
    if (!s.aAmount.trim() || Number.isNaN(Number(s.aAmount))) return;
    if (this.splitImportRow(s.key, Number(s.aAmount), s.aTitle, s.bTitle) === null) return;
    this.importSplit.set(null);
  }
  /**
   * Split one preview row in two: part 1 keeps the key and takes `amountA`, part 2 gets a fresh
   * key and the remainder, so they always add back up to the original. Returns part 2's key
   * and both amounts, or null when the row is gone. Shared by the Split dialog and voice.
   */
  splitImportRow(key: number, amountA: number, titleA = '', titleB = ''): { keyB: number; a: number; b: number } | null {
    const rows = this.importRows();
    const orig = rows?.find((r) => r.key === key);
    if (!rows || !orig || orig.amount == null) return null;
    const a = Math.round(amountA * 100) / 100;
    const b = Math.round((orig.amount - a) * 100) / 100;
    const keyB = Math.max(...rows.map((r) => r.key)) + 1;
    const partA: ImportRow = { ...orig, title: titleA.trim() || orig.title, amount: a, ok: true };
    const partB: ImportRow = { ...orig, key: keyB, title: titleB.trim() || orig.title, amount: b, ok: true };
    this.importRows.set(rows.flatMap((r) => (r.key === key ? [partA, partB] : [r])));
    // The new part inherits the original row's selection (part 1 keeps its key, so it's unaffected).
    if (this.importSelected().has(key)) {
      this.importSelected.set(new Set(this.importSelected()).add(keyB));
    }
    return { keyB, a, b };
  }

  /** Set the main category and subcategories of the given preview rows (used by voice). */
  setImportRowCats(keys: Iterable<number>, mainId: string, catIds: string[]): void {
    const set = new Set(keys);
    this.importRows.set((this.importRows() ?? []).map((r) =>
      set.has(r.key) ? { ...r, mainId, catIds: [...catIds], ...SET_BY_USER } : r));
  }
  /** Set or clear ('' ) one preview row's note (used by voice). */
  setImportRowNote(key: number, note: string): void {
    this.importRows.set((this.importRows() ?? []).map((r) => (r.key === key ? { ...r, note } : r)));
  }
  /**
   * Remember a row's categories for future imports under its whole title — the same saved
   * default the "Assign categories" dialog writes, there with a narrower match if chosen.
   */
  /**
   * Create or change a saved category ("Remember" rule) from the Manage categories page.
   * Renaming the match moves the rule: the new one is written first, then the old one goes.
   * Returns an error message to show, or null when saved.
   */
  async saveTitleDefault(
    original: { match: string; amount: number | null } | null,
    match: string, amount: number | null, mainId: string, catIds: string[],
  ): Promise<string | null> {
    const norm = match.trim().toLowerCase();
    if (!norm) return this.t('rules.errorEmpty');
    const next = ruleKey({ normalizedTitle: norm, amount });
    const old = original ? ruleKey({ normalizedTitle: original.match.trim().toLowerCase(), amount: original.amount }) : null;
    if (next !== old && this.titleDefaults().some((d) => ruleKey(d) === next)) {
      return amount == null
        ? this.t('rules.errorExists', { match: norm })
        : this.t('rules.errorExistsAmount', { match: norm, amount: fmtMoney(amount) });
    }
    await firstValueFrom(this.api.putTitleDefault(norm, catIds, mainId, amount));
    if (original && old !== next) {
      await firstValueFrom(this.api.deleteTitleDefault(original.match.trim().toLowerCase(), original.amount));
    }
    await this.refreshTitleDefaults();
    return null;
  }
  /** Ask, then delete a saved category rule. Tasks already imported keep their categories. */
  // ---- readable names (aliases) ----
  /** The readable name for a bank text, or null. */
  aliasOf(title: string): string | null {
    return this.aliasLookup()(title);
  }
  /** How many saved tasks a text or phone number would name. */
  aliasMatchCount(match: string): number {
    if (!match.trim()) return 0;
    const a = { match, name: '' };
    return this.todos().filter((t) => aliasApplies(a, t.title)).length;
  }
  /**
   * Open the name dialog: for a title, the alias that already names it, else a new one with the
   * title's phone number (or text without purchase date) filled in; for an alias, that alias.
   */
  openAlias(from: { title?: string; alias?: TitleAlias } = {}): void {
    const a = from.alias ?? (from.title ? findAlias(this.titleAliases(), from.title) : null);
    this.aliasDialog.set(a
      ? { original: a.match, match: a.match, name: a.name, error: null }
      : { original: null, match: from.title ? aliasSuggestion(from.title) : '', name: '', error: null });
  }
  patchAlias(p: { match?: string; name?: string }): void {
    const d = this.aliasDialog();
    if (d) this.aliasDialog.set({ ...d, ...p, error: null });
  }
  async saveAlias(): Promise<void> {
    const d = this.aliasDialog();
    if (!d || !d.match.trim() || !d.name.trim()) return;
    const norm = (s: string) => s.trim().toLowerCase();
    if (norm(d.match) !== norm(d.original ?? '') && this.titleAliases().some((a) => a.match === norm(d.match))) {
      this.aliasDialog.set({ ...d, error: this.t('alias.exists', { match: d.match.trim() }) });
      return;
    }
    try {
      await firstValueFrom(this.api.putTitleAlias(d.match, d.name));
      if (d.original != null && norm(d.original) !== norm(d.match)) await firstValueFrom(this.api.deleteTitleAlias(d.original));
      this.aliasDialog.set(null);
      await this.refreshTitleAliases();
    } catch {
      this.aliasDialog.set({ ...d, error: this.t('alias.errorSave') });
    }
  }
  /** Delete an alias; the toast can put it back. */
  async deleteAlias(a: TitleAlias): Promise<void> {
    await firstValueFrom(this.api.deleteTitleAlias(a.match));
    if (this.aliasDialog()?.original === a.match) this.aliasDialog.set(null);
    await this.refreshTitleAliases();
    this.notify(this.t('alias.deleted', { name: a.name }), async () => {
      await firstValueFrom(this.api.putTitleAlias(a.match, a.name));
      await this.refreshTitleAliases();
    });
  }

  askDeleteTitleDefault(match: string, amount: number | null = null): void {
    this.ask({
      title: this.t('confirm.deleteRule.title'),
      message: amount == null
        ? this.t('confirm.deleteRule.message', { match })
        : this.t('confirm.deleteRule.messageAmount', { match, amount: fmtMoney(amount) }),
      confirmLabel: this.t('confirm.deleteRule.confirm'),
      run: async () => {
        await firstValueFrom(this.api.deleteTitleDefault(match, amount));
        await this.refreshTitleDefaults();
      },
    });
  }
  /** Open the list of texts nothing could categorise, for the user to check before they are sent. */
  openImportClaude(): void {
    const texts = textsForClaude(this.importRows() ?? []);
    if (!texts.length) return;
    this.importClaude.set({ texts, busy: false, failed: false });
    void this.refreshAskStatus();
  }
  toggleImportClaude(index: number): void {
    this.importClaude.update((d) => d && { ...d, texts: d.texts.map((x, i) => (i === index ? { ...x, on: !x.on } : x)) });
  }
  /** Close the dialog; a request under way is stopped. */
  cancelImportClaude(): void {
    this.importClaude.set(null);
    this.claudeCancelled.next();
  }
  /** Ask Claude about the ticked texts; its answers become suggestions, for the user to accept or change. */
  async sendImportClaude(): Promise<void> {
    const draft = this.importClaude();
    const texts = draft?.texts.filter((x) => x.on) ?? [];
    if (!draft || draft.busy || !texts.length) return;
    this.importClaude.set({ ...draft, busy: true, failed: false });
    const answers: ImportClaudeSuggestion[] = [];
    try {
      for (let i = 0; i < texts.length; i += CLAUDE_BATCH) {
        const batch = texts.slice(i, i + CLAUDE_BATCH).map((x) => x.text);
        const got = await firstValueFrom(
          this.api.suggestImport(batch).pipe(takeUntil(this.claudeCancelled)), { defaultValue: null });
        if (!got) return; // cancelled
        answers.push(...got);
      }
    } catch {
      this.importClaude.update((d) => d && { ...d, busy: false, failed: true });
      return;
    }
    const mains = new Set(this.mains().map((m) => m.id));
    const subs = new Set(this.subs().map((s) => s.id));
    const byText = new Map(answers.filter((a) => mains.has(a.mainId)).map((a) => [a.title, a]));
    const byKey = new Map(texts.flatMap((x) => x.keys.map((k) => [k, byText.get(x.text)] as const)));
    this.importRows.update((rows) => rows && rows.map((r): ImportRow => {
      const a = byKey.get(r.key);
      if (!a || r.origin) return r;
      return {
        ...r, mainId: a.mainId, catIds: a.catIds.filter((id) => subs.has(id)),
        origin: 'suggested', mainFromBatch: false, suggestion: { merchant: a.merchant },
      };
    }));
    this.importClaude.set(null);
    this.notify(this.t('import.claude.done', { count: byText.size, total: texts.length }));
  }
  /**
   * Accept the suggested categories of these preview rows: each row keeps them as if the user had
   * set them, and they are remembered per text (without a card purchase's date suffix), so the
   * next import fills them in as saved categories. A text whose rows got different suggestions is
   * left alone. Returns how many texts were remembered; the toast can undo it.
   */
  async acceptSuggestions(keys: Iterable<number>): Promise<number> {
    const want = new Set(keys);
    const before = this.importRows() ?? [];
    const rows = before.filter((r) => want.has(r.key) && r.origin === 'suggested' && r.mainId);
    const byText = new Map<string, { mainId: string; catIds: string[]; ok: boolean }>();
    const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
    for (const r of rows) {
      const text = groupTitle(r.title).toLowerCase();
      if (!text) continue;
      const prev = byText.get(text);
      if (!prev) byText.set(text, { mainId: r.mainId!, catIds: [...r.catIds], ok: true });
      else if (prev.mainId !== r.mainId || !same(prev.catIds, r.catIds)) prev.ok = false;
    }
    const accepted = [...byText].filter(([, v]) => v.ok);
    if (!accepted.length) return 0;
    const texts = new Set(accepted.map(([t]) => t));
    const changed = new Map(rows.filter((r) => texts.has(groupTitle(r.title).toLowerCase())).map((r) => [r.key, r]));
    this.importRows.set(before.map((r) => changed.has(r.key)
      ? { ...r, origin: 'saved', mainFromBatch: false, suggestion: undefined } : r));
    // A rule for the same text (any amount) is replaced; undo puts it back.
    const replaced = new Map(accepted.map(([t]) =>
      [t, this.titleDefaults().find((d) => ruleKey(d) === ruleKey({ normalizedTitle: t, amount: null }))]));
    for (const [t, v] of accepted) await firstValueFrom(this.api.putTitleDefault(t, v.catIds, v.mainId));
    await this.refreshTitleDefaults();
    const n = accepted.length;
    this.notify(this.t(n === 1 ? 'import.acceptedOne' : 'import.accepted', { count: n }), async () => {
      for (const [t] of accepted) {
        const old = replaced.get(t);
        if (old) await firstValueFrom(this.api.putTitleDefault(t, old.catIds, old.mainId));
        else await firstValueFrom(this.api.deleteTitleDefault(t));
      }
      await this.refreshTitleDefaults();
      this.importRows.update((cur) => cur && cur.map((r) => changed.get(r.key) ?? r));
    });
    return n;
  }

  async rememberImportDefault(title: string, mainId: string, catIds: string[]): Promise<void> {
    const match = title.trim().toLowerCase();
    if (!match) return;
    await firstValueFrom(this.api.putTitleDefault(match, catIds, mainId));
    await this.refreshTitleDefaults();
  }

  // ---- reports ----
  async loadReport(): Promise<void> {
    // Any reload can reshape the bars, so a drill-down open over the old ones is stale.
    this.repDrill.set(null);
    this.report.set(await firstValueFrom(
      this.api.getReport(this.repStart(), this.repEnd(), this.repSel(), this.repMode())));
  }
  /**
   * Download the current report (period, grouping and selection) as an Excel workbook. Its
   * wording is sent along in the app's language, so the file's sheets and charts match it.
   */
  async exportReport(): Promise<void> {
    if (this.repExporting()) return;
    this.repExporting.set(true);
    this.repExportError.set(null);
    try {
      const labels = Object.fromEntries(EXPORT_LABELS.map((k) => [k, this.t(`export.label.${k}`)]));
      const blob = await firstValueFrom(this.api.exportReport({
        from: this.repStart(), to: this.repEnd(), groupBy: this.repMode(), selectBy: 'sub', categories: this.repSel(), labels,
      }));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `taskotron-${this.repStart()}_${this.repEnd()}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch {
      this.repExportError.set(this.t('export.failed'));
    } finally {
      this.repExporting.set(false);
    }
  }
  /** Open the "which transactions are in this bar" dialog for a breakdown row. */
  openRepDrill(cat: ReportCategory): void { this.repDrill.set(cat); }
  /** The same dialog for a row of the open budget's comparison, over the budget's period. */
  openBudgetDrill(row: BudgetCompareRow): void {
    const b = this.activeBudget();
    const mode = this.budgetCompare()?.groupBy;
    if (!b || !mode) return;
    this.repDrill.set({ id: row.id, name: row.name, net: row.actual, budget: { from: b.from, to: b.to, mode, row } });
  }
  /** The tasks behind the drilled-into bar, computed from the same rules the server used. */
  readonly repDrillRows = computed<Todo[]>(() => {
    const cat = this.repDrill();
    if (!cat) return [];
    if (cat.budget) {
      const { from, to, mode } = cat.budget;
      return drillCategory(this.todos(), cat.id, { start: from, end: to, mode, selectBy: 'sub', sel: null, universe: this.allSubIds() });
    }
    return drillCategory(this.todos(), cat.id, {
      start: this.repStart(),
      end: this.repEnd(),
      mode: this.repMode(),
      selectBy: 'sub',
      sel: this.repSel(),
      universe: this.allSubIds(),
    });
  });
  allSubIds(): string[] { return this.subs().map((s) => s.id); }
  /** Every selectable id: all subs plus the "uncategorized" pseudo-id. */
  private repUniverse(): string[] {
    return [...this.allSubIds(), '__none__'];
  }
  /** Toggle a single sub id (or '__none__'). */
  repToggle(id: string): void {
    const cur = [...(this.repSel() ?? this.repUniverse())];
    const i = cur.indexOf(id);
    if (i >= 0) cur.splice(i, 1); else cur.push(id);
    this.repSel.set(cur);
    void this.loadReport();
  }
  /** How many of a main's subs the report includes. */
  repMainCount(mainId: string): number {
    const sel = this.repSel();
    const subs = this.subsOf(mainId);
    return sel === null ? subs.length : subs.filter((s) => sel.includes(s.id)).length;
  }
  /** Whether the report includes all, some or none of a main's subs. */
  repMainState(mainId: string): 'all' | 'some' | 'none' {
    const n = this.repMainCount(mainId);
    return n === 0 ? 'none' : n === this.subsOf(mainId).length ? 'all' : 'some';
  }
  /** The selection in a few words: "All categories", or "Fordon 5/6, Mat +2 more". */
  readonly repSelSummary = computed(() => {
    const sel = this.repSel();
    if (sel === null || this.repUniverse().every((id) => sel.includes(id))) return this.t('report.includeAll');
    const names = this.mains().filter((m) => this.repMainCount(m.id) > 0).map((m) => {
      const n = this.repMainCount(m.id), of = this.subsOf(m.id).length;
      return n === of ? m.name : `${m.name} ${n}/${of}`;
    });
    if (sel.includes('__none__')) names.push(this.t('report.uncategorized'));
    if (!names.length) return this.t('report.includeNone');
    const more = names.length - 3;
    return names.slice(0, 3).join(', ') + (more > 0 ? ' ' + this.t('report.includeMore', { count: more }) : '');
  });
  /** Show or hide a main's subs in the selection list. */
  toggleRepMainOpen(mainId: string): void {
    const next = new Set(this.repMainsOpen());
    if (!next.delete(mainId)) next.add(mainId);
    this.repMainsOpen.set(next);
  }
  /** Select every sub of a main, or clear them when all are already selected. */
  repToggleMain(mainId: string): void {
    const ids = this.subsOf(mainId).map((s) => s.id);
    if (!ids.length) return;
    const rest = (this.repSel() ?? this.repUniverse()).filter((id) => !ids.includes(id));
    this.repSel.set(this.repMainState(mainId) === 'all' ? rest : [...rest, ...ids]);
    void this.loadReport();
  }
  /** Split the charts by main or by sub category; what is selected stays the same. */
  setRepMode(mode: 'main' | 'sub'): void {
    if (this.repMode() === mode) return;
    this.repMode.set(mode);
    void this.loadReport();
  }
  repAll(): void { this.repSel.set(null); void this.loadReport(); }
  repNone(): void { this.repSel.set([]); void this.loadReport(); }
  /** Pick the time-series chart style. No server reload — same data, drawn differently. */
  setRepChart(chart: 'bars' | 'line' | 'cumulative'): void { this.repChart.set(chart); }
  /** Pick the category-breakdown chart style. No server reload. */
  setRepCatChart(chart: 'bars' | 'donut'): void { this.repCatChart.set(chart); }
  setRange(from: string, to: string, period: ReportPeriod = 'custom'): void {
    this.repPeriod.set(period);
    this.repStart.set(from);
    this.repEnd.set(to);
    void this.loadReport();
  }
  quickRange(kind: 'month' | 'last30' | 'year'): void {
    const now = startOfToday();
    if (kind === 'month') {
      const s = new Date(now.getFullYear(), now.getMonth(), 1);
      const e = new Date(now.getFullYear(), now.getMonth() + 1, 0);
      this.setRange(toISO(s), toISO(e), kind);
    } else if (kind === 'last30') {
      this.setRange(toISO(addDays(now, -29)), toISO(now), kind);
    } else {
      this.setRange(toISO(new Date(now.getFullYear(), 0, 1)), toISO(new Date(now.getFullYear(), 11, 31)), kind);
    }
  }

  // ---- saved reports ----
  /** The report as it is set up now, in the form it is saved in. */
  private readonly repSettings = computed<ReportSettings>(() => {
    const custom = this.repPeriod() === 'custom';
    return {
      period: this.repPeriod(),
      from: custom ? this.repStart() : null,
      to: custom ? this.repEnd() : null,
      categories: this.repKnownSel(this.repSel()),
      groupBy: this.repMode(),
      chart: this.repChart(),
      catChart: this.repCatChart(),
    };
  });
  /** A selection without deleted subs, in a fixed order; null when it covers everything. */
  private repKnownSel(sel: string[] | null): string[] | null {
    if (sel === null) return null;
    const all = this.repUniverse();
    const known = all.filter((id) => sel.includes(id)).sort();
    return known.length === all.length ? null : known;
  }
  readonly repSaved = computed(() => this.savedReports().find((r) => r.id === this.repSavedId()) ?? null);
  /** Whether the open saved report has been changed since it was saved. */
  readonly repSavedChanged = computed(() => {
    const s = this.repSaved()?.settings;
    if (!s) return false;
    const now = this.repSettings();
    return s.period !== now.period || s.from !== now.from || s.to !== now.to || s.groupBy !== now.groupBy
      || s.chart !== now.chart || s.catChart !== now.catChart
      || JSON.stringify(this.repKnownSel(s.categories)) !== JSON.stringify(now.categories);
  });
  openSavedReport(id: string): void {
    const s = this.savedReports().find((r) => r.id === id)?.settings;
    if (!s) return;
    this.repSaveError.set(null);
    this.repSavedId.set(id);
    this.repSel.set(this.repKnownSel(s.categories));
    this.repMode.set(s.groupBy);
    this.repChart.set(s.chart);
    this.repCatChart.set(s.catChart);
    // Setting the dates loads the report.
    if (s.period === 'custom') this.setRange(s.from ?? '', s.to ?? '');
    else this.quickRange(s.period);
  }
  openSaveReport(): void {
    this.repSaveError.set(null);
    this.saveReportName.set('');
  }
  cancelSaveReport(): void {
    this.saveReportName.set(null);
    this.repSaveError.set(null);
  }
  async confirmSaveReport(): Promise<void> {
    const name = (this.saveReportName() ?? '').trim();
    if (!name || this.repSaving()) return;
    this.repSaving.set(true);
    this.repSaveError.set(null);
    try {
      const created = await firstValueFrom(this.api.addSavedReport(name, this.repSettings()));
      this.savedReports.update((all) => [...all, created].sort((a, b) => a.name.localeCompare(b.name)));
      this.repSavedId.set(created.id);
      this.saveReportName.set(null);
    } catch {
      this.repSaveError.set(this.t('report.saved.error', { name }));
    } finally {
      this.repSaving.set(false);
    }
  }
  /** Overwrite the open saved report with the current settings. */
  async updateSavedReport(): Promise<void> {
    const r = this.repSaved();
    if (!r || this.repSaving()) return;
    this.repSaving.set(true);
    this.repSaveError.set(null);
    try {
      const saved = await firstValueFrom(this.api.updateSavedReport(r.id, r.name, this.repSettings()));
      this.savedReports.update((all) => all.map((x) => (x.id === saved.id ? saved : x)));
    } catch {
      this.repSaveError.set(this.t('report.saved.updateError', { name: r.name }));
    } finally {
      this.repSaving.set(false);
    }
  }
  askRemoveSavedReport(id: string): void {
    const r = this.savedReports().find((x) => x.id === id);
    if (!r) return;
    this.ask({
      title: this.t('confirm.deleteSavedReport.title'),
      message: this.t('confirm.deleteSavedReport.message', { name: `“${r.name}”` }),
      confirmLabel: this.t('confirm.deleteSavedReport.confirm'),
      run: async () => {
        await firstValueFrom(this.api.deleteSavedReport(id));
        if (this.repSavedId() === id) this.repSavedId.set(null);
        await this.refreshSavedReports();
      },
    });
  }
}
