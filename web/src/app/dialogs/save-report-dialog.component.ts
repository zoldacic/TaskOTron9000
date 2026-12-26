import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TaskStore } from '../core/task.store';

@Component({
  selector: 'app-save-report-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.saveReportName() !== null) {
      <div class="dialog-backdrop" (click)="store.cancelSaveReport()">
        <div class="dialog narrow" (click)="$event.stopPropagation()"
             (keydown.escape)="store.cancelSaveReport()">
          <h2 class="dialog-title">{{ store.t('dialog.saveReport.title') }}</h2>
          <p class="msg">{{ store.t('dialog.saveReport.msg') }}</p>
          <p class="msg">{{ period() }}</p>
          <input class="input" [value]="store.saveReportName() ?? ''" [placeholder]="store.t('dialog.saveReport.placeholder')"
                 [attr.aria-label]="store.t('dialog.saveReport.title')"
                 (input)="store.saveReportName.set(value($event))"
                 (keydown.enter)="store.confirmSaveReport()" autofocus>
          @if (store.repSaveError(); as err) {
            <p class="err">{{ err }}</p>
          }
          <div class="dialog-actions">
            <button class="btn btn-secondary" (click)="store.cancelSaveReport()">{{ store.t('common.cancel') }}</button>
            <button class="btn btn-primary" [disabled]="store.repSaving() || !(store.saveReportName() ?? '').trim()"
                    (click)="store.confirmSaveReport()">{{ store.t('common.save') }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .narrow { width: 380px; }
    .msg { margin: 4px 0 12px; color: var(--muted-strong); line-height: 1.45; }
    .err { margin: 8px 0 0; font-family: var(--font-mono); font-size: 12px; color: var(--color-danger); }
  `],
})
export class SaveReportDialogComponent {
  store = inject(TaskStore);
  /** Whether the saved period moves with today's date or stays on the dates chosen. */
  readonly period = computed(() => {
    const p = this.store.repPeriod();
    if (p === 'custom') {
      return this.store.t('dialog.saveReport.fixed', { from: this.store.repStart(), to: this.store.repEnd() });
    }
    const name = this.store.t(p === 'month' ? 'report.thisMonth' : p === 'last30' ? 'report.last30' : 'report.year');
    return this.store.t('dialog.saveReport.follows', { period: name.toLowerCase() });
  });
  value(e: Event): string { return (e.target as HTMLInputElement).value; }
}
