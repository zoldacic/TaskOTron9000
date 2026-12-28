import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpParameterCodec, HttpParams } from '@angular/common/http';
import { Observable } from 'rxjs';
import { API_BASE } from './api-base';
import {
  AskEvent, AskMessage, AskStatus, Backup, BankAccount, Budget, BudgetBaseline, BudgetCompare, BudgetItem, BudgetItemWrite,
  BudgetSummary, BudgetWrite, Categories, ImportClaudeSuggestion, ImportCommitRow, ImportRow, Main, NewTaskDefault,
  Report, ReportSettings, SavedQuery, SavedReport, Sub, TaskQuery, TitleAlias, TitleDefault, Todo, TodoWrite, Instances,
} from '../models';

/**
 * Encodes query values completely. Angular's default codec leaves ; , / = and others as they are,
 * and the server splits the query on ";", so a rule text containing one never arrived whole.
 */
const STRICT: HttpParameterCodec = {
  encodeKey: encodeURIComponent, encodeValue: encodeURIComponent,
  decodeKey: decodeURIComponent, decodeValue: decodeURIComponent,
};

@Injectable({ providedIn: 'root' })
export class ApiService {
  private http = inject(HttpClient);
  private base = API_BASE;

  // ---- tasks ----
  getTodos(): Observable<Todo[]> {
    return this.http.get<Todo[]>(`${this.base}/api/todos`);
  }
  createTodo(body: TodoWrite): Observable<Todo> {
    return this.http.post<Todo>(`${this.base}/api/todos`, body);
  }
  updateTodo(id: number, body: TodoWrite): Observable<Todo> {
    return this.http.put<Todo>(`${this.base}/api/todos/${id}`, body);
  }
  toggleTodo(id: number): Observable<Todo> {
    return this.http.patch<Todo>(`${this.base}/api/todos/${id}/toggle`, {});
  }
  getInstances(id: number): Observable<Instances> {
    return this.http.get<Instances>(`${this.base}/api/todos/${id}/instances`);
  }
  setInstance(id: number, body: { due: string; time: string | null; done: boolean }): Observable<Instances> {
    return this.http.put<Instances>(`${this.base}/api/todos/${id}/instances`, body);
  }
  deleteTodo(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/todos/${id}`);
  }
  bulkDeleteTodos(ids: number[]): Observable<{ deleted: number }> {
    return this.http.post<{ deleted: number }>(`${this.base}/api/todos/bulk-delete`, { ids });
  }
  /** Undo of a delete: put these tasks back as they were (same ids). */
  restoreTodos(todos: Todo[]): Observable<{ restored: number }> {
    return this.http.post<{ restored: number }>(`${this.base}/api/todos/restore`, todos);
  }
  // Apply a main category (+ optional subs) to the given tasks by id.
  bulkSetAccount(ids: number[], bankAccountId: string | null): Observable<{ updated: number }> {
    return this.http.post<{ updated: number }>(`${this.base}/api/todos/bulk-account`, { ids, bankAccountId });
  }
  bulkCategorizeTodos(ids: number[], mainId: string, catIds: string[]): Observable<{ updated: number }> {
    return this.http.post<{ updated: number }>(`${this.base}/api/todos/bulk-categorize`, { ids, mainId, catIds });
  }

  // ---- categories ----
  getCategories(): Observable<Categories> {
    return this.http.get<Categories>(`${this.base}/api/categories`);
  }
  addMain(name: string): Observable<Main> {
    return this.http.post<Main>(`${this.base}/api/mains`, { name });
  }
  renameMain(id: string, name: string): Observable<Main> {
    return this.http.put<Main>(`${this.base}/api/mains/${id}`, { name });
  }
  deleteMain(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/mains/${id}`);
  }
  addSub(mainId: string, name: string): Observable<Sub> {
    return this.http.post<Sub>(`${this.base}/api/subs`, { mainId, name });
  }
  renameSub(id: string, name: string): Observable<Sub> {
    return this.http.put<Sub>(`${this.base}/api/subs/${id}`, { name });
  }
  // Move a sub to another main; reassignTasks also realigns tasks + import defaults under the old main.
  moveSub(id: string, mainId: string, reassignTasks: boolean): Observable<Sub> {
    return this.http.put<Sub>(`${this.base}/api/subs/${id}/main`, { mainId, reassignTasks });
  }
  deleteSub(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/subs/${id}`);
  }

  // ---- bank accounts ----
  getBankAccounts(): Observable<BankAccount[]> {
    return this.http.get<BankAccount[]>(`${this.base}/api/bank-accounts`);
  }
  addBankAccount(name: string): Observable<BankAccount> {
    return this.http.post<BankAccount>(`${this.base}/api/bank-accounts`, { name });
  }
  deleteBankAccount(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/bank-accounts/${id}`);
  }

  // ---- saved queries ----
  getSavedQueries(): Observable<SavedQuery[]> {
    return this.http.get<SavedQuery[]>(`${this.base}/api/saved-queries`);
  }
  addSavedQuery(name: string, query: TaskQuery): Observable<SavedQuery> {
    return this.http.post<SavedQuery>(`${this.base}/api/saved-queries`, { name, query });
  }
  updateSavedQuery(id: string, name: string, query: TaskQuery): Observable<SavedQuery> {
    return this.http.put<SavedQuery>(`${this.base}/api/saved-queries/${id}`, { name, query });
  }
  deleteSavedQuery(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/saved-queries/${id}`);
  }

  // ---- saved reports ----
  getSavedReports(): Observable<SavedReport[]> {
    return this.http.get<SavedReport[]>(`${this.base}/api/saved-reports`);
  }
  addSavedReport(name: string, settings: ReportSettings): Observable<SavedReport> {
    return this.http.post<SavedReport>(`${this.base}/api/saved-reports`, { name, settings });
  }
  updateSavedReport(id: string, name: string, settings: ReportSettings): Observable<SavedReport> {
    return this.http.put<SavedReport>(`${this.base}/api/saved-reports/${id}`, { name, settings });
  }
  deleteSavedReport(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/saved-reports/${id}`);
  }

  // ---- budgets ----
  getBudgets(): Observable<BudgetSummary[]> {
    return this.http.get<BudgetSummary[]>(`${this.base}/api/budgets`);
  }
  getBudget(id: string): Observable<Budget> {
    return this.http.get<Budget>(`${this.base}/api/budgets/${id}`);
  }
  getBudgetBaseline(months: string[], from: string, to: string): Observable<BudgetBaseline> {
    const params = new HttpParams({ fromObject: { months: months.join(','), from, to } });
    return this.http.get<BudgetBaseline>(`${this.base}/api/budgets/baseline`, { params });
  }
  addBudget(body: BudgetWrite): Observable<Budget> {
    return this.http.post<Budget>(`${this.base}/api/budgets`, body);
  }
  updateBudget(id: string, body: BudgetWrite): Observable<Budget> {
    return this.http.put<Budget>(`${this.base}/api/budgets/${id}`, body);
  }
  deleteBudget(id: string): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/budgets/${id}`);
  }
  addBudgetItem(budgetId: string, body: BudgetItemWrite): Observable<BudgetItem> {
    return this.http.post<BudgetItem>(`${this.base}/api/budgets/${budgetId}/items`, body);
  }
  updateBudgetItem(budgetId: string, itemId: number, body: BudgetItemWrite): Observable<BudgetItem> {
    return this.http.put<BudgetItem>(`${this.base}/api/budgets/${budgetId}/items/${itemId}`, body);
  }
  setBudgetAmounts(budgetId: string, amounts: { id: number; amount: number }[]): Observable<Budget> {
    return this.http.put<Budget>(`${this.base}/api/budgets/${budgetId}/amounts`, amounts);
  }
  deleteBudgetItem(budgetId: string, itemId: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/api/budgets/${budgetId}/items/${itemId}`);
  }
  // Read-only planned-vs-actual: the actual side is the same data the spending report reads.
  getBudgetComparison(id: string, groupBy: 'main' | 'sub'): Observable<BudgetCompare> {
    const params = new HttpParams().set('groupBy', groupBy);
    return this.http.get<BudgetCompare>(`${this.base}/api/budgets/${id}/comparison`, { params });
  }

  // ---- push notifications (alarms) ----
  pushKey(): Observable<{ publicKey: string }> {
    return this.http.get<{ publicKey: string }>(`${this.base}/api/push/key`);
  }
  pushSubscribe(subscription: PushSubscriptionJSON): Observable<void> {
    return this.http.post<void>(`${this.base}/api/push/subscriptions`, subscription);
  }
  pushUnsubscribe(endpoint: string): Observable<void> {
    return this.http.post<void>(`${this.base}/api/push/unsubscribe`, { endpoint });
  }
  pushTest(endpoint: string, title: string, body: string): Observable<{ sent: number }> {
    return this.http.post<{ sent: number }>(`${this.base}/api/push/test`, { endpoint, title, body });
  }

  // ---- title aliases (readable names) ----
  getTitleAliases(): Observable<TitleAlias[]> {
    return this.http.get<TitleAlias[]>(`${this.base}/api/title-aliases`);
  }
  putTitleAlias(match: string, name: string): Observable<TitleAlias> {
    return this.http.put<TitleAlias>(`${this.base}/api/title-aliases`, { match, name });
  }
  deleteTitleAlias(match: string): Observable<void> {
    const params = new HttpParams({ encoder: STRICT }).set('match', match);
    return this.http.delete<void>(`${this.base}/api/title-aliases`, { params });
  }

  // ---- settings ----
  getNewTaskDefault(): Observable<NewTaskDefault> {
    return this.http.get<NewTaskDefault>(`${this.base}/api/settings/new-task-default`);
  }
  putNewTaskDefault(value: NewTaskDefault): Observable<NewTaskDefault> {
    return this.http.put<NewTaskDefault>(`${this.base}/api/settings/new-task-default`, value);
  }

  // ---- title defaults ----
  getTitleDefaults(): Observable<TitleDefault[]> {
    return this.http.get<TitleDefault[]>(`${this.base}/api/title-defaults`);
  }
  /** amount null: the rule for any amount; otherwise the rule limited to exactly that amount. */
  putTitleDefault(match: string, catIds: string[], mainId: string | null, amount: number | null = null): Observable<TitleDefault> {
    // Match travels in the body (not the URL path) so titles with '/' aren't mangled.
    return this.http.put<TitleDefault>(`${this.base}/api/title-defaults`, { match, catIds, mainId, amount });
  }
  deleteTitleDefault(match: string, amount: number | null = null): Observable<void> {
    let params = new HttpParams({ encoder: STRICT }).set('match', match);
    if (amount != null) params = params.set('amount', amount.toFixed(2));
    return this.http.delete<void>(`${this.base}/api/title-defaults`, { params });
  }

  // ---- import ----
  parseImport(text: string): Observable<ImportRow[]> {
    return this.http.post<ImportRow[]>(`${this.base}/api/import/parse`, { text });
  }
  commitImport(rows: ImportCommitRow[]): Observable<Todo[]> {
    return this.http.post<Todo[]>(`${this.base}/api/import/commit`, { rows });
  }

  // ---- reports ----
  // `categories` null => all; empty array => none selected.
  /** `subs` are the sub-category ids to count (null = all), whichever way the result is grouped. */
  getReport(from: string, to: string, subs: string[] | null, groupBy: 'main' | 'sub'): Observable<Report> {
    let params = new HttpParams().set('from', from).set('to', to).set('groupBy', groupBy).set('selectBy', 'sub');
    if (subs !== null) params = params.set('categories', subs.join(','));
    return this.http.get<Report>(`${this.base}/api/report`, { params });
  }

  /** The report as an .xlsx workbook (fixed sheets and charts); see ReportExport on the server. */
  exportReport(body: {
    from: string; to: string; groupBy: 'main' | 'sub'; selectBy: 'sub'; categories: string[] | null; labels: Record<string, string>;
  }): Observable<Blob> {
    return this.http.post(`${this.base}/api/export/report`, body, { responseType: 'blob' });
  }

  // ---- backups ----
  getBackups(): Observable<Backup[]> {
    return this.http.get<Backup[]>(`${this.base}/api/backups`);
  }
  createBackup(): Observable<Backup> {
    return this.http.post<Backup>(`${this.base}/api/backups`, null);
  }
  downloadBackup(name: string): Observable<Blob> {
    return this.http.get(`${this.base}/api/backups/${encodeURIComponent(name)}`, { responseType: 'blob' });
  }
  restoreBackup(name: string): Observable<{ restoredFrom: string; safetyBackup: string }> {
    return this.http.post<{ restoredFrom: string; safetyBackup: string }>(
      `${this.base}/api/backups/${encodeURIComponent(name)}/restore`, null);
  }

  // ---- ask claude ----
  /** Claude's categories for these statement texts; ones it can't place are missing from the answer. */
  suggestImport(titles: string[]): Observable<ImportClaudeSuggestion[]> {
    return this.http.post<ImportClaudeSuggestion[]>(`${this.base}/api/import/suggest`, { titles });
  }
  getAskStatus(): Observable<AskStatus> {
    return this.http.get<AskStatus>(`${this.base}/api/ask/status`);
  }
  /**
   * Streams an answer, calling `onEvent` for each event as it arrives — text
   * chunks, the lookups Claude runs, and any failure.
   *
   * Uses fetch rather than HttpClient because we need the body as it downloads,
   * not the whole response at the end. The server sends newline-delimited JSON;
   * a network chunk can split a line, so partial lines are held back until the
   * newline arrives. Abort via `signal` to stop generating.
   */
  async streamAsk(
    messages: AskMessage[],
    onEvent: (e: AskEvent) => void,
    signal: AbortSignal,
  ): Promise<void> {
    const res = await fetch(`${this.base}/api/ask`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ messages: messages.map((m) => ({ role: m.role, content: m.content })) }),
      signal,
    });
    if (!res.ok || !res.body) {
      const detail = await res.text().catch(() => '');
      throw new Error(detail || `Request failed (${res.status})`);
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const drain = (flush = false) => {
      const lines = buffer.split('\n');
      // The trailing piece is incomplete until the stream ends.
      buffer = flush ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          onEvent(JSON.parse(line) as AskEvent);
        } catch {
          // A malformed line is not worth killing the answer over.
        }
      }
    };

    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // stream: true keeps multi-byte characters intact across chunk boundaries.
      buffer += decoder.decode(value, { stream: true });
      drain();
    }
    drain(true);
  }
}
