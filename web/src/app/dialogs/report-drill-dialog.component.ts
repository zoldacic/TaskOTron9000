import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TitleTextComponent } from '../shared/title-text.component';
import { TaskStore } from '../core/task.store';
import { Todo } from '../models';
import { UNCATEGORIZED } from '../core/report-drill';
import { fmtMoney, fmtWhole } from '../core/money-util';
import { IconComponent } from '../shared/icon.component';

/**
 * The transactions behind one bar of the report's "net by category" chart. Read-only: the
 * report is for explaining a number, not for editing the tasks that make it up.
 */
@Component({
  selector: 'app-report-drill-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TitleTextComponent],
  template: `
    @if (store.repDrill(); as d) {
      <div class="dialog-backdrop" (click)="close()">
        <div class="dialog wide" (click)="$event.stopPropagation()" (keydown.escape)="close()">
          <h2 class="dialog-title">{{ name() }}</h2>
          <p class="dialog-sub">
            {{ store.t('dialog.reportDrill.range', { from: d.budget?.from ?? store.repStart(), to: d.budget?.to ?? store.repEnd() }) }}
            · {{ rows().length === 1 ? store.t('dialog.reportDrill.countOne') : store.t('dialog.reportDrill.count', { count: rows().length }) }}
          </p>

          @if (rows().length === 0) {
            <p class="empty">{{ store.t(d.budget ? 'dialog.reportDrill.budgetEmpty' : 'dialog.reportDrill.empty') }}</p>
          } @else {
            <ul class="rows">
              @for (t of rows(); track t.id) {
                <li class="row rule-1">
                  <span class="date">{{ t.due ?? store.t('dialog.reportDrill.noDate') }}</span>
                  <span class="body">
                    <span class="title" [class.done]="t.done"><app-title-text [text]="t.title" /></span>
                    @for (n of subNames(t); track n) {
                      <span class="tag tag-neutral">{{ n }}</span>
                    } @empty {
                      <span class="tag tag-none">{{ store.t('dialog.reportDrill.noSub') }}</span>
                    }
                    @if (store.accountName(t.bankAccountId); as acct) {
                      <span class="tag tag-account"><app-icon name="upload" [size]="11" /> {{ acct }}</span>
                    }
                    @if (t.note) { <span class="note">{{ t.note }}</span> }
                  </span>
                  <span class="amount" [class.in]="t.amount! >= 0" [class.out]="t.amount! < 0">{{ fmt(t.amount!) }}</span>
                </li>
              }
            </ul>

            <div class="total">
              <span class="t-label">{{ store.t('dialog.reportDrill.total') }}</span>
              <span class="amount" [class.in]="total() >= 0" [class.out]="total() < 0">{{ fmt(total()) }}</span>
            </div>
          }

          @if (d.budget?.row; as r) {
            <div class="plan">
              <span class="t-label">{{ store.t('budget.col.planned') }}</span><span class="amount">{{ whole(r.planned) }}</span>
              @if (r.usual !== null) {
                <span class="t-label">{{ store.t('dialog.reportDrill.usual') }}</span><span class="amount">{{ whole(r.usual) }}</span>
              }
              @if (r.expected !== null && r.paceDiff !== null) {
                <span class="t-label">{{ store.t('dialog.reportDrill.expected') }}</span><span class="amount">{{ whole(r.expected) }}</span>
                <span class="t-label">{{ store.t('dialog.reportDrill.diffToday') }}</span>
                <span class="amount" [class.in]="r.paceDiff > 0" [class.out]="r.paceDiff < 0">{{ whole(r.paceDiff) }}</span>
              }
              <span class="t-label">{{ store.t(r.expected === null ? 'budget.col.diff' : 'dialog.reportDrill.diffFull') }}</span>
              <span class="amount" [class.in]="r.diff > 0" [class.out]="r.diff < 0">{{ whole(r.diff) }}</span>
            </div>
          }

          <div class="dialog-actions">
            <button class="btn btn-primary" (click)="close()" autofocus>{{ store.t('common.close') }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .wide { width: 560px; max-height: 90vh; overflow-y: auto; }
    .empty { margin: 4px 0; color: var(--muted-strong); line-height: 1.45; }
    .rows { list-style: none; margin: 0; padding: 0; }
    .row { display: flex; align-items: flex-start; gap: 12px; padding: 10px 0; }
    .date { flex: none; width: 88px; font-family: var(--font-mono); font-size: 12px; color: var(--muted); padding-top: 2px; }
    .body { flex: 1; min-width: 0; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .title { font-size: 14px; line-height: 1.3; }
    .title.done { text-decoration: line-through; color: color-mix(in srgb, var(--color-text) 42%, transparent); }
    /* Full basis so the note wraps onto its own line below the title and tags. */
    .note { flex-basis: 100%; font-size: 13px; line-height: 1.4; color: var(--muted); white-space: pre-wrap; }
    /* A row with no sub category still says so, so a gap reads as data and not as a rendering bug. */
    .tag-none { background: none; border: 1px dashed var(--color-divider); color: var(--muted); }
    .amount { flex: none; font-family: var(--font-mono); font-size: 14px; font-weight: 700; white-space: nowrap; }
    .in { color: var(--color-income); }
    .out { color: var(--color-danger); }
    .total { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 0 0; }
    .plan { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 8px 12px; padding: 12px 0 0; }
    .plan .amount { text-align: right; }
    .t-label { font-family: var(--font-mono); font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
    @media (max-width: 560px) {
      .date { width: 72px; font-size: 11px; white-space: nowrap; }
    }
  `],
})
export class ReportDrillDialogComponent {
  store = inject(TaskStore);

  fmt = fmtMoney;
  whole = fmtWhole;

  readonly rows = this.store.repDrillRows;

  /** The server sends the uncategorized row with an English name; show the translated one. */
  readonly name = computed(() => {
    const d = this.store.repDrill();
    if (!d) return '';
    if (d.id === UNCATEGORIZED) return this.store.t('report.uncategorized');
    // Several mains can have a sub of the same name.
    const main = d.budget?.mode === 'sub' ? this.store.mainOfSub(d.id) : null;
    return main ? `${d.name} · ${this.store.mainName(main)}` : d.name;
  });

  readonly total = computed(() => this.rows().reduce((s, t) => s + (t.amount ?? 0), 0));

  /** Sub category names for a row, dropping ids the store no longer knows (deleted subs). */
  subNames(t: Todo): string[] {
    return t.catIds.map((id) => this.store.subName(id)).filter((n) => !!n);
  }

  close(): void { this.store.repDrill.set(null); }
}
