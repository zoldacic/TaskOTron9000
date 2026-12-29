// TypeScript mirrors of the backend DTOs (src/TaskOTron.Api/Dtos/Dtos.cs).

export type DateKind = 'due' | 'transaction';
/** How often a "do it by" task comes back; ticking it off creates the next one (server-side). */
export type Recurrence = 'none' | 'daily' | 'weekly' | 'monthly' | 'quarterly' | 'yearly';
export const RECURRENCES: readonly Recurrence[] = ['none', 'daily', 'weekly', 'monthly', 'quarterly', 'yearly'];

export interface Todo {
  id: number;
  title: string;
  done: boolean;
  due: string | null; // ISO yyyy-MM-dd
  amount: number | null; // null = no amount
  dateKind: DateKind;
  mainId: string; // required single main category
  catIds: string[]; // subcategories; may belong to other mains
  bankAccountId: string | null;
  note: string | null; // free-text note; null = no note
  doneAt: string | null; // ISO yyyy-MM-dd the task was ticked off; null while open. Server-set.
  recurrence?: Recurrence; // always sent by the server; optional so fixtures can leave it out
  alarmAt?: string | null; // local yyyy-MM-ddTHH:mm the alarm rings; null = none
  alarmSent?: boolean; // the alarm has rung (or its time had passed when it was set)
  repeatTimes?: string[]; // daily task: comes back at each of these HH:mm (sorted); empty = once a day
  seriesId?: number | null; // the repeating series it belongs to (its first task's id)
}

/** One occurrence of a repeating task, ticked off one by one (also afterwards). */
export interface Instance {
  due: string; // ISO yyyy-MM-dd
  time: string | null; // HH:mm for a several-times-a-day task
  done: boolean;
  todoId: number | null; // the task that is this occurrence, if any
  current: boolean; // the open task in the list
}

/** A repeating task's recent occurrences, newest first. */
export interface Instances {
  currentId: number | null;
  instances: Instance[];
}

export interface TodoWrite {
  title: string;
  due: string | null;
  amount: number | null;
  dateKind: DateKind;
  mainId: string; // required single main category
  catIds: string[];
  bankAccountId: string | null;
  note: string | null;
  recurrence: Recurrence;
  alarmAt?: string | null; // local yyyy-MM-ddTHH:mm; null/absent = no alarm
  repeatTimes?: string[]; // only kept for 'daily'
}

/** One automatic (or manual) database backup on the server. */
export interface Backup {
  name: string; // taskotron-yyyyMMdd-HHmmss.db
  taken: string; // local time, yyyy-MM-ddTHH:mm:ss
  size: number; // bytes
}

export interface Main {
  id: string;
  name: string;
}

export interface Sub {
  id: string;
  mainId: string;
  name: string;
  taskCount: number;
}

export interface Categories {
  mains: Main[];
  subs: Sub[];
}

/** The category a new manual task starts in (shared by all devices); both null = none chosen. */
export interface NewTaskDefault {
  mainId: string | null;
  subId: string | null;
}

export interface BankAccount {
  id: string;
  name: string;
  taskCount: number;
}

/** A readable name for a bank text or phone number (display only). */
export interface TitleAlias {
  match: string;
  name: string;
}

export interface TitleDefault {
  normalizedTitle: string;
  catIds: string[];
  mainId: string | null; // remembered required main category (null if not remembered)
  /** Only rows with exactly this amount; null/absent: any amount. */
  amount?: number | null;
}

// ---- budgets ----
// Planned money, kept in its own table so it can never reach the spending report, the smart
// lists, saved queries or import. Amounts are signed like Todo.amount: negative = planned
// spend, positive = planned income.

export interface BudgetSummary {
  id: string;
  name: string;
  from: string; // ISO yyyy-MM-dd
  to: string; // ISO yyyy-MM-dd
  itemCount: number;
  plannedTotal: number;
  baselineMonths: string[]; // yyyy-MM, the earlier months it is measured against
}

export interface BudgetItem {
  id: number;
  title: string;
  amount: number;
  quantity: number | null; // null unless priced as quantity x unit price
  unitPrice: number | null;
  mainId: string | null; // optional, unlike a task's
  catIds: string[];
  note: string | null;
  sortOrder: number;
}

export interface Budget {
  id: string;
  name: string;
  from: string;
  to: string;
  items: BudgetItem[];
  baselineMonths: string[];
}

export interface BudgetWrite {
  name: string;
  from: string;
  to: string;
  baselineMonths: string[];
  items?: BudgetItemWrite[]; // only for a budget that has none yet
}

/** What earlier months come to over a budget's period, per main and first sub. */
export interface BudgetBaseline {
  months: number; // how many months the period covers
  lines: { mainId: string | null; subId: string | null; amount: number }[];
}

/** Amount is ignored by the server when quantity and unitPrice are both set. */
export interface BudgetItemWrite {
  title: string;
  amount: number | null;
  quantity: number | null;
  unitPrice: number | null;
  mainId: string | null;
  catIds: string[];
  note: string | null;
}

export interface BudgetCompareRow {
  id: string; // main id, sub id, or '__none__'
  name: string;
  planned: number;
  actual: number;
  diff: number; // actual − planned: negative = over the plan, positive = under it
  usual: number | null; // what the budget’s earlier months come to; null when it has none
  expected: number | null; // how much of planned should be used by today; null unless the period is running
  paceDiff: number | null; // actual up to today − expected
}

export interface BudgetCompare {
  groupBy: 'main' | 'sub';
  planned: number;
  actual: number;
  diff: number;
  rows: BudgetCompareRow[];
  today: string | null; // the day expected and paceDiff are for; null unless the period is running
  expected: number | null;
  paceDiff: number | null;
  /** Planned spending against what was spent in its categories; null when none is planned. */
  spending?: { planned: number; actual: number; expected: number | null } | null;
  forecast?: BudgetForecast | null; // null unless the period is running and spending is planned
}

/** Where the planned spending is heading by the end of the period. */
export interface BudgetForecast {
  planned: number;
  forecast: number;
  lines: BudgetForecastLine[];
  outside: BudgetForecastLine[]; // spent so far in categories that aren't in the budget; not in the totals
}
export interface BudgetForecastLine {
  mainId: string | null;
  subId: string | null;
  planned: number;
  actual: number;
  forecast: number;
}

export type QueryDateKind = 'any' | 'due' | 'transaction';
export type QueryAmountKind = 'any' | 'has' | 'none' | 'income' | 'spend';

// Composable task-query criteria. Every field is "ignore when empty/any" — see task-query.ts.
export interface TaskQuery {
  text: string; // case-insensitive substring on title; blank = ignore
  catIds: string[]; // match ANY of these sub ids; empty = ignore
  dueFrom: string | null; // inclusive ISO yyyy-MM-dd
  dueTo: string | null; // inclusive ISO yyyy-MM-dd
  dateKind: QueryDateKind;
  amountKind: QueryAmountKind;
  amountMin: number | null; // bound on absolute amount
  amountMax: number | null; // bound on absolute amount
  bankAccountId: string | null; // specific id, '__none__' (no account), or null = ignore
}

export interface SavedQuery {
  id: string;
  name: string;
  query: TaskQuery;
}

/** A report period that follows today's date, or 'custom' for fixed dates. */
export type ReportPeriod = 'month' | 'last30' | 'year' | 'custom';

/** How a spending report is set up. Mirrors the backend ReportSettingsDto. */
export interface ReportSettings {
  period: ReportPeriod;
  from: string | null; // custom period only
  to: string | null; // custom period only
  categories: string[] | null; // sub ids plus '__none__'; null = all
  groupBy: 'main' | 'sub';
  chart: 'bars' | 'line' | 'cumulative';
  catChart: 'bars' | 'donut';
}

export interface SavedReport {
  id: string;
  name: string;
  settings: ReportSettings;
}

export interface ImportRow {
  key: number;
  title: string;
  date: string | null;
  amount: number | null;
  ok: boolean;
  mainId: string | null; // required main category; null until defaulted client-side
  catIds: string[];
  note: string; // per-row note, entered client-side; '' = none
  /** Where the categories came from: a saved title default, a suggestion learned from earlier
   *  tasks, or the user (dialog or voice). Unset: the batch default category. Client-side only. */
  origin?: 'saved' | 'suggested' | 'manual';
  /** True while mainId is the batch default, so changing that default updates this row. */
  mainFromBatch?: boolean;
  /** For a suggested row: how many earlier tasks it is based on and one of their titles, or what
   *  Claude took the text to be. */
  suggestion?: { count: number; example: string } | { merchant: string };
}

/** Claude's categories for one statement text. */
export interface ImportClaudeSuggestion {
  title: string;
  mainId: string;
  catIds: string[];
  merchant: string;
}

export interface ImportCommitRow {
  title: string;
  date: string | null;
  amount: number | null;
  mainId: string; // required single main category for imported tasks
  catIds: string[];
  bankAccountId: string | null;
  note: string | null;
}

/** One turn of the Ask TASK-O-TRON conversation. Held client-side; the server is stateless. */
export interface AskMessage {
  role: 'user' | 'assistant';
  content: string;
  /** Lookups Claude ran for this answer, e.g. "query_tasks · Mat · 12 matched". */
  tools?: string[];
}

/** One event from the answer stream: a chunk of text, a lookup, or a failure. */
export interface AskEvent {
  t: 'text' | 'tool' | 'error';
  v: string;
}

/** Whether the server has an API key, so the view can explain itself before you type. */
export interface AskStatus {
  configured: boolean;
  model: string;
}

export interface ReportBucket {
  label: string;
  net: number;
  parts: number[]; // per-category net, aligned to Report.categoryBreakdown order
}

export interface ReportCategory {
  id: string; // main id, sub id, or '__none__' — maps a bar back to its category
  name: string;
  net: number;
}

export interface Report {
  moneyIn: number;
  moneyOut: number;
  net: number;
  granularity: 'day' | 'week' | 'month'; // describes `buckets` (the bar chart series)
  buckets: ReportBucket[];
  dailyBuckets: ReportBucket[]; // always daily; drives the line / balance chart
  categoryBreakdown: ReportCategory[];
}

/** From GET /api/auth/status. `authenticated` reflects the login cookie; a local-network
 *  request gets full access regardless (see AuthService.hasAccess). */
export interface AuthStatus {
  authenticated: boolean;
  isLocal: boolean;
  username: string | null;
}
