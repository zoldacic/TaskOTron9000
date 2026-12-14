import { ChangeDetectionStrategy, Component, OnInit, effect, inject } from '@angular/core';
import { AliasDialogComponent } from './dialogs/alias-dialog.component';
import { RouterOutlet } from '@angular/router';
import { TaskStore } from './core/task.store';
import { AuthService } from './core/auth.service';
import { ConnectionService } from './core/connection.service';
import { LoginViewComponent } from './features/auth/login-view.component';
import { TitleBarComponent } from './shell/title-bar.component';
import { SidebarComponent } from './shell/sidebar.component';
import { TaskDialogComponent } from './dialogs/task-dialog.component';
import { CategoryRenameDialogComponent } from './dialogs/category-rename-dialog.component';
import { MoveSubDialogComponent } from './dialogs/move-sub-dialog.component';
import { ImportCatDialogComponent } from './dialogs/import-cat-dialog.component';
import { ImportSplitDialogComponent } from './dialogs/import-split-dialog.component';
import { ConfirmDialogComponent } from './dialogs/confirm-dialog.component';
import { SaveQueryDialogComponent } from './dialogs/save-query-dialog.component';
import { VoiceDialogComponent } from './dialogs/voice-dialog.component';
import { ReportDrillDialogComponent } from './dialogs/report-drill-dialog.component';
import { BudgetDialogComponent } from './dialogs/budget-dialog.component';
import { BudgetItemDialogComponent } from './dialogs/budget-item-dialog.component';
import { IconComponent } from './shared/icon.component';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    RouterOutlet, LoginViewComponent, TitleBarComponent, SidebarComponent,
    TaskDialogComponent, CategoryRenameDialogComponent, MoveSubDialogComponent,
    ImportCatDialogComponent, ImportSplitDialogComponent, ConfirmDialogComponent,
    SaveQueryDialogComponent, VoiceDialogComponent, ReportDrillDialogComponent,
    BudgetDialogComponent, BudgetItemDialogComponent, IconComponent, AliasDialogComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App implements OnInit {
  store = inject(TaskStore);
  auth = inject(AuthService);
  conn = inject(ConnectionService);

  constructor() {
    // Loads the real data only once access is established — a remote caller with no login
    // cookie never even asks the (gated) data endpoints, and starts fetching the moment
    // login succeeds.
    effect(() => {
      if (this.auth.hasAccess()) void this.store.loadAll().then(() => this.openLinkedTask());
    });
  }

  /** A tapped alarm notification opens the app at /?task=<id>: show that task, then tidy the address. */
  private openLinkedTask(): void {
    const url = new URL(location.href);
    const id = Number(url.searchParams.get('task'));
    if (!url.searchParams.has('task')) return;
    url.searchParams.delete('task');
    history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    if (Number.isInteger(id) && this.store.todos().some((t) => t.id === id)) this.store.openEdit(id);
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
