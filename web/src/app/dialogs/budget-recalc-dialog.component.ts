import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TaskStore } from '../core/task.store';
import { I18nService } from '../core/i18n/i18n.service';
import { fmtMonth } from '../core/date-util';
import { fmtWhole } from '../core/money-util';
import { groupByMain } from '../core/budget-util';

/** Old and new planned amounts of a saved budget, to approve before anything is changed. */
@Component({
  selector: 'app-budget-recalc-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.budgetRecalc(); as d) {
      <div class="dialog-backdrop" (click)="close()">
        <div class="dialog narrow" (click)="$event.stopPropagation()" (keydown.escape)="close()">
          <h2 class="dialog-title">{{ store.t('dialog.recalc.title') }}</h2>
          @if (d.rows === null) {
            @if (!store.budgetError()) { <p class="hint">{{ store.t('dialog.budget.suggesting') }}</p> }
          } @else {
            <p class="hint">{{ store.t('dialog.recalc.basis', { months: months() }) }}</p>
            @if (d.rows.length) {
              <p class="hint">{{ store.t('dialog.recalc.hint') }}</p>
              @for (g of groups(); track g.mainId) {
                <div class="sec">{{ g.mainId ? store.mainName(g.mainId) : store.t('budget.uncategorized') }}</div>
                @for (r of g.lines; track r.id) {
                  <label class="line" [class.off]="!r.on">
                    <input type="checkbox" [checked]="r.on" (change)="store.toggleRecalcRow(r.id)">
                    <span class="name">{{ r.title }}</span>
                    <span class="nums"><span class="old">{{ fmt(r.old) }}</span> → <strong>{{ fmt(r.now) }}</strong></span>
                  </label>
                }
              }
              <div class="sec net">
                <span>{{ store.t('budget.plannedNet') }}</span>
                <span class="nums"><span class="old">{{ fmt(store.budgetPlannedTotal()) }}</span> → <strong>{{ fmt(net()) }}</strong></span>
              </div>
            } @else {
              <p class="hint">{{ store.t('dialog.recalc.none') }}</p>
            }
            @if (d.kept) { <p class="hint">{{ store.t('dialog.recalc.kept', { count: d.kept }) }}</p> }
          }
          @if (store.budgetError(); as e) { <p class="err">{{ e }}</p> }

          <div class="dialog-actions">
            <button class="btn btn-secondary" (click)="close()">{{ store.t('common.cancel') }}</button>
            @if (d.rows?.length) {
              <button class="btn btn-primary" [disabled]="!picked() || d.saving"
                      (click)="store.applyRecalc()">{{ store.t('dialog.recalc.apply', { count: picked() }) }}</button>
            }
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .narrow { width: 520px; max-height: 90vh; overflow-y: auto; }
    .dialog-actions {
      position: sticky; bottom: calc(-1 * var(--space-6));
      margin: var(--space-6) calc(-1 * var(--space-6)) calc(-1 * var(--space-6));
      padding: var(--space-4) var(--space-6);
      background: var(--color-surface); border-top: 1px solid var(--color-divider);
    }
    .hint { margin: 8px 0 0; font-size: 12px; color: var(--muted-strong); line-height: 1.45; }
    .sec { display: flex; justify-content: space-between; gap: 12px; padding: 14px 0 6px; font-weight: 700; font-size: 13px;
           border-bottom: 2px solid var(--color-divider); }
    .sec.net { border-bottom: 0; }
    .line { display: flex; align-items: center; gap: 10px; min-height: 44px; border-bottom: 1px solid var(--color-divider); cursor: pointer; }
    .line input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--color-accent); }
    .name { flex: 1; min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
    .nums { font-family: var(--font-mono); font-size: 13px; white-space: nowrap; }
    .old { color: var(--muted-strong); }
    .line.off .name, .line.off strong { opacity: 0.5; }
    .err { margin: 8px 0 0; font-family: var(--font-mono); font-size: 12px; color: var(--color-danger); }
    @media (max-width: 640px) {
      .narrow { padding: var(--space-4); }
      .dialog-actions { bottom: calc(-1 * var(--space-4)); margin: var(--space-6) calc(-1 * var(--space-4)) calc(-1 * var(--space-4)); padding: var(--space-4); }
    }
  `],
})
export class BudgetRecalcDialogComponent {
  store = inject(TaskStore);
  private i18n = inject(I18nService);
  fmt = fmtWhole;

  readonly groups = computed(() => groupByMain(this.store.budgetRecalc()?.rows ?? [], this.store.mains(), this.store.subs()));
  readonly picked = computed(() => this.store.budgetRecalc()?.rows?.filter((r) => r.on).length ?? 0);
  readonly net = computed(() => this.store.budgetPlannedTotal()
    + (this.store.budgetRecalc()?.rows ?? []).reduce((s, r) => s + (r.on ? r.now - r.old : 0), 0));
  months(): string {
    return (this.store.activeBudget()?.baselineMonths ?? []).map((m) => fmtMonth(m, this.i18n.lang())).join(', ');
  }
  close(): void { this.store.budgetRecalc.set(null); }
}
