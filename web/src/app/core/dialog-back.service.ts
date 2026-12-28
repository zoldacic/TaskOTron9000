import { DestroyRef, Injectable, computed, effect, inject } from '@angular/core';
import { NavigationEnd, Router } from '@angular/router';
import { TaskStore } from './task.store';

/**
 * Lets the phone's back swipe (or the browser's Back) close the open dialog instead of leaving the
 * page behind it.
 *
 * Opening a dialog adds a "guard" history entry for the same address; going back drops it, and that
 * closes the dialog. A dialog closed any other way leaves its guard in place, for the next dialog to
 * reuse: calling history.back() then could race with a navigation the dialog itself started. Going
 * back over such a leftover guard continues to the page before it, so no swipe seems to do nothing.
 */
@Injectable({ providedIn: 'root' })
export class DialogBackService {
  private store = inject(TaskStore);

  /** Every dialog, the ones that can lie on top of another first. */
  private readonly dialogs: { open: () => boolean; close: () => void }[] = [
    { open: () => this.store.confirm() !== null, close: () => this.store.cancelConfirm() },
    { open: () => this.store.voiceOpen(), close: () => this.store.cancelVoice() },
    { open: () => this.store.importClaude() !== null, close: () => this.store.cancelImportClaude() },
    { open: () => this.store.saveQueryName() !== null, close: () => this.store.cancelSaveQuery() },
    { open: () => this.store.saveReportName() !== null, close: () => this.store.cancelSaveReport() },
    ...[
      this.store.aliasDialog, this.store.taskDialog, this.store.catDialog, this.store.moveSubDialog,
      this.store.importSplit, this.store.importCat, this.store.budgetItemDialog, this.store.budgetDialog, this.store.budgetRecalc,
      this.store.repDrill,
    ].map((s) => ({ open: () => s() !== null, close: () => s.set(null) })),
  ];
  private readonly anyOpen = computed(() => this.dialogs.some((d) => d.open()));

  /** Address of the guard entry we are on, or null when on an ordinary one. */
  private guardUrl: string | null = null;

  constructor() {
    this.track();
    effect(() => { if (this.anyOpen()) this.guard(); });
    const nav = inject(Router).events.subscribe((e) => { if (e instanceof NavigationEnd) this.track(); });
    const onPop = () => this.onPop();
    window.addEventListener('popstate', onPop);
    inject(DestroyRef).onDestroy(() => {
      nav.unsubscribe();
      window.removeEventListener('popstate', onPop);
    });
  }

  private track(): void { this.guardUrl = history.state?.dialogGuard ? location.href : null; }

  private guard(): void {
    if (!history.state?.dialogGuard) history.pushState({ ...history.state, dialogGuard: true }, '');
    this.track();
  }

  private onPop(): void {
    const left = this.guardUrl;
    this.track();
    const top = this.dialogs.find((d) => d.open());
    if (top) {
      top.close();
      if (this.anyOpen()) this.guard(); // one below it is still open
    } else if (left === location.href && !this.guardUrl) {
      history.back();
    }
  }
}
