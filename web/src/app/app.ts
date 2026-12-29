import { ChangeDetectionStrategy, Component, OnInit, effect, inject } from '@angular/core';
import { Router, RouterOutlet } from '@angular/router';
import { AliasDialogComponent } from './dialogs/alias-dialog.component';
import { TaskStore } from './core/task.store';
import { AuthService } from './core/auth.service';
import { ConnectionService } from './core/connection.service';
import { DialogBackService } from './core/dialog-back.service';
import { LoginViewComponent } from './features/auth/login-view.component';
import { TitleBarComponent } from './shell/title-bar.component';
import { SidebarComponent } from './shell/sidebar.component';
import { TaskDialogComponent } from './dialogs/task-dialog.component';
import { CategoryRenameDialogComponent } from './dialogs/category-rename-dialog.component';
import { MoveSubDialogComponent } from './dialogs/move-sub-dialog.component';
import { ImportCatDialogComponent } from './dialogs/import-cat-dialog.component';
import { ImportClaudeDialogComponent } from './dialogs/import-claude-dialog.component';
import { ImportSplitDialogComponent } from './dialogs/import-split-dialog.component';
import { ConfirmDialogComponent } from './dialogs/confirm-dialog.component';
import { SaveQueryDialogComponent } from './dialogs/save-query-dialog.component';
import { SaveReportDialogComponent } from './dialogs/save-report-dialog.component';
import { VoiceDialogComponent } from './dialogs/voice-dialog.component';
import { ReportDrillDialogComponent } from './dialogs/report-drill-dialog.component';
import { BudgetDialogComponent } from './dialogs/budget-dialog.component';
import { BudgetRecalcDialogComponent } from './dialogs/budget-recalc-dialog.component';
import { BudgetItemDialogComponent } from './dialogs/budget-item-dialog.component';
import { IconComponent } from './shared/icon.component';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet, LoginViewComponent, TitleBarComponent, SidebarComponent,
    TaskDialogComponent, CategoryRenameDialogComponent, MoveSubDialogComponent,
    ImportCatDialogComponent, ImportClaudeDialogComponent, ImportSplitDialogComponent, ConfirmDialogComponent,
    SaveQueryDialogComponent, SaveReportDialogComponent, VoiceDialogComponent, ReportDrillDialogComponent,
    BudgetDialogComponent, BudgetItemDialogComponent, BudgetRecalcDialogComponent, IconComponent, AliasDialogComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  store = inject(TaskStore);
  private router = inject(Router);
  auth = inject(AuthService);
  conn = inject(ConnectionService);

  constructor() {
    inject(DialogBackService); // back closes an open dialog
    // Loads the real data only once access is established — a remote caller with no login
    // cookie never even asks the (gated) data endpoints, and starts fetching the moment
    // login succeeds.
    effect(() => {
      if (this.auth.hasAccess()) void this.store.loadAll().then(() => this.openLinkedTask(new URL(location.href), true));
    });
    // A link opened while the installed app is already running (a widget row, a notification) may
    // reach the open window as a launch instead of a new page load; act on it the same way. Before
    // the data has loaded the address itself is read above, so such an early launch is skipped.
    const queue = (window as { launchQueue?: { setConsumer(fn: (p: { targetURL?: string }) => void): void } }).launchQueue;
    queue?.setConsumer((p) => {
      if (!p.targetURL || !this.store.todos().length) return;
      const url = new URL(p.targetURL);
      if (url.pathname.startsWith('/budgets')) void this.router.navigateByUrl(url.pathname); // the widget's budget part
      else this.openLinkedTask(url, false);
    });
  }

  /**
   * Links into the app, then tidy the address: /?task=<id> (a tapped alarm notification) opens that
   * task; /tasks?list=today (the app icon's "Today" shortcut) shows that list; ?new=1 starts a task.
   */
  private openLinkedTask(url: URL, tidy: boolean): void {
    const p = url.searchParams;
    if (!p.has('task') && !p.has('list') && !p.has('new')) return;
    const id = Number(p.get('task'));
    const list = p.get('list');
    const isNew = p.has('new');
    for (const k of ['task', 'list', 'new']) p.delete(k);
    if (tidy) history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    if (list && ['all', 'today', 'upcoming', 'done'].includes(list)) this.store.pickFilter(list);
    if (Number.isInteger(id) && id > 0 && this.store.todos().some((t) => t.id === id)) this.store.openEdit(id);
    else if (isNew) this.store.openNew();
  }

  ngOnInit(): void {
    void this.auth.refreshStatus().catch(() => undefined);
    // Back in touch with the PC after being offline: replace the cached copy with live data.
    this.conn.start(async () => {
      await this.auth.refreshStatus().catch(() => undefined);
      if (this.auth.hasAccess()) await this.store.loadAll();
    }, () => this.idle());
  }

  /**
   * Safe to reload for a new version: no dialog open, no import being worked on, and not typing.
   * Reloading then loses nothing (all data lives on the server).
   */
  private idle(): boolean {
    if (document.querySelector('.dialog-backdrop')) return false;
    if (this.store.flash()?.undo) return false; // a reload would lose the chance to undo
    if (this.store.importText().trim() || this.store.importRows()) return false;
    const el = document.activeElement;
    return !(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement);
  }
}
