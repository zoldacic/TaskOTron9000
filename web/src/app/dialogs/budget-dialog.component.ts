import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { Router } from '@angular/router';
import { TaskStore } from '../core/task.store';
import { IconComponent } from '../shared/icon.component';
import { DateInputComponent } from '../shared/date-input.component';
import { I18nService } from '../core/i18n/i18n.service';
import { BUDGET_MAX_MONTHS, BudgetLine, budgetMonthOf, groupByMain, lineAmount, round2 } from '../core/budget-util';
import type { BudgetBill } from '../core/budget-bills';
import { fmtDay, fmtMonth, parseISO, startOfToday, toISO } from '../core/date-util';
import { fmtWhole } from '../core/money-util';

@Component({
  selector: 'app-budget-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DateInputComponent, IconComponent, NgTemplateOutlet],
  template: `
    @if (store.budgetDialog(); as d) {
      <div class="dialog-backdrop" (click)="close()">
        <div class="dialog narrow" (click)="$event.stopPropagation()" (keydown.escape)="close()">
          <h2 class="dialog-title">{{ store.t(d.copy ? 'dialog.budget.next' : d.id == null ? 'dialog.budget.new' : 'dialog.budget.edit') }}</h2>

          <label class="field">
            <span class="kicker">{{ store.t('dialog.budget.name') }}</span>
            <input class="input" [value]="d.name" [placeholder]="store.t('dialog.budget.namePlaceholder')"
                   (input)="patch({ name: value($event) })"
                   (keydown.enter)="save()" autofocus>
          </label>

          <div class="range mt">
            <label class="field">
              <span class="kicker">{{ store.t('dialog.budget.from') }}</span>
              <app-date-input [value]="d.from" (valueChange)="patch({ from: $event ?? '' })" />
            </label>
            <div class="field">
              <span class="kicker">{{ store.t('dialog.budget.length') }}</span>
              <div class="stepper">
                <button type="button" class="btn btn-secondary step" [disabled]="d.length <= 1"
                        [attr.aria-label]="store.t('dialog.budget.fewerMonths')" (click)="patch({ length: d.length - 1 })">−</button>
                <span class="len" aria-live="polite">{{ store.t(d.length === 1 ? 'dialog.budget.oneMonth' : 'dialog.budget.manyMonths', { count: d.length }) }}</span>
                <button type="button" class="btn btn-secondary step" [disabled]="d.length >= maxMonths"
                        [attr.aria-label]="store.t('dialog.budget.moreMonths')" (click)="patch({ length: d.length + 1 })">+</button>
              </div>
            </div>
          </div>
          @if (d.to) { <p class="until">{{ store.t('dialog.budget.until', { from: d.from, to: d.to }) }}</p> }
          <p class="hint">{{ store.t('dialog.budget.rangeHint') }}</p>

          <div class="field mt">
            <span class="kicker">{{ store.t('dialog.budget.months') }}</span>
            @if (store.budgetMonths().length) {
              <p class="hint top">{{ store.t(d.lines && !d.copy ? 'dialog.budget.monthsHint' : 'dialog.budget.monthsHintFilled') }}
                @if (store.budgetStartDay() > 1) { {{ store.t('dialog.budget.monthsFrom', { example: monthSpan(store.budgetMonths()[0].month) }) }} }</p>
              <div class="chips">
                @for (m of store.budgetMonths(); track m.month) {
                  <button type="button" class="chip" [class.on]="d.months.includes(m.month)"
                          [attr.aria-pressed]="d.months.includes(m.month)"
                          [title]="store.t('dialog.budget.monthCount', { count: m.count })"
                          (click)="store.toggleBudgetMonth(m.month)">{{ monthLabel(m.month) }}</button>
                }
              </div>
            } @else {
              <p class="hint top">{{ store.t('dialog.budget.monthsNone') }}</p>
            }
          </div>

          @if (d.lines && (d.months.length || d.copy)) {
            <div class="mt">
              <span class="kicker">{{ store.t(d.copy ? 'dialog.budget.linesNext' : 'dialog.budget.lines') }}</span>
              @if (d.lines.length) {
                <p class="hint top">
                  @if (d.copy) { {{ store.t('dialog.budget.copyHint', { name: d.copy.name }) }} @if (d.copy.running) { {{ store.t('dialog.budget.copyRunning') }} } }
                  @else { {{ store.t('dialog.budget.linesHint') }} }
                  @if (!d.copy && store.budgetSuggestMonths() !== 1) {
                    {{ store.t('dialog.budget.scale', { count: round(store.budgetSuggestMonths()) }) }}
                  }
                </p>
                @if (bills().length) {
                  <div class="sec">{{ store.t('dialog.budget.bills') }}</div>
                  <p class="hint top">{{ store.t('dialog.budget.billsHint') }}</p>
                  @for (l of bills(); track l.key) {
                    <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: l }" />
                  }
                  @if (setAside(); as sum) { <p class="aside">{{ store.t('dialog.budget.setAside', { amount: plain(sum) }) }}</p> }
                }
                @for (g of groups(); track g.id) {
                  <div class="main-line">
                    <label class="pick" [title]="store.t('report.toggleMain', { name: g.name })">
                      <input type="checkbox" [checked]="g.on === g.lines.length" [indeterminate]="g.on > 0 && g.on < g.lines.length"
                             (change)="store.toggleBudgetLines(g.keys)">
                      <span class="what">
                        <span class="name">{{ g.name }}</span>
                        @if (g.last; as last) { <span class="mean" [class.past]="last.over">{{ last.text }}</span> }
                      </span>
                    </label>
                    <button type="button" class="unfold" [attr.aria-expanded]="g.open"
                            [attr.aria-label]="store.t('report.showSubs', { name: g.name })"
                            (click)="store.toggleBudgetMainOpen(g.id)">
                      <span class="sum" [class.in]="g.total > 0" [class.out]="g.total < 0">{{ fmt(g.total) }}</span>
                      <span class="count">{{ g.on }}/{{ g.lines.length }}</span>
                      <app-icon class="chev" [class.open]="g.open" name="chevron-down" [size]="16" />
                    </button>
                  </div>
                  @if (g.open) {
                    @for (l of g.lines; track l.key) {
                      <ng-container [ngTemplateOutlet]="row" [ngTemplateOutletContext]="{ $implicit: l }" />
                    }
                  }
                }
                @for (sec of sections(); track sec.income) {
                  <div class="sec">
                    <span>{{ store.t(sec.income ? 'dialog.budget.in' : 'dialog.budget.out') }}</span>
                    <span class="sum" [class.in]="sec.income" [class.out]="!sec.income">{{ fmt(sec.total) }}</span>
                  </div>
                }
                <div class="sec net">
                  <span>{{ store.t('dialog.budget.net') }}</span>
                  <span class="sum" [class.in]="net() >= 0" [class.out]="net() < 0">{{ fmt(net()) }}</span>
                </div>
              } @else {
                <p class="hint top">{{ store.t(store.budgetSuggesting() ? 'dialog.budget.suggesting' : 'dialog.budget.suggestEmpty') }}</p>
              }
            </div>
          }
          @if (store.budgetError(); as e) { <p class="err">{{ e }}</p> }

          <div class="dialog-actions">
            <button class="btn btn-secondary" (click)="close()">{{ store.t('common.cancel') }}</button>
            <button class="btn btn-primary" [disabled]="store.budgetDraftInvalid()"
                    (click)="save()">{{ store.t('dialog.budget.save') }}</button>
          </div>
        </div>
      </div>
    }

    <ng-template #row let-l>
      <div class="line" [class.off]="!l.on">
        <label class="pick">
          <input type="checkbox" [checked]="l.on" [attr.aria-label]="store.t('dialog.budget.includeLine', { name: store.budgetLineName(l) })"
                 (change)="store.updateBudgetLine(l.key, { on: !l.on })">
          <span class="what" [class.bill]="l.bill">
            <span class="name">{{ l.subId || l.item || l.bill ? store.budgetLineName(l) : store.t('dialog.budget.noSub') }}</span>
            @if (l.bill) { <span class="mean">@if (l.mainId && l.subId) { {{ store.mainName(l.mainId) }} · }{{ billNote(l.bill) }}</span> }
            @if (l.item) { @if (l.actual !== null && l.actual !== undefined) { <span class="mean" [class.past]="wentOver(l)">@if (otherMain(l); as m) { {{ m }} · }{{ lastNote(l) }}</span> } }
            @else if (l.mean) { <span class="mean">@if (otherMain(l); as m) { {{ m }} · }{{ store.t('dialog.budget.mean', { amount: fmt(l.mean) }) }}</span> }
          </span>
        </label>
        <span class="sign" [class.in]="l.income">{{ l.income ? '+' : '−' }}</span>
        <input class="input amount" inputmode="decimal" [value]="l.amountStr" [disabled]="!l.on"
               [class.bad]="l.on && amount(l) === null"
               [attr.aria-label]="store.t('dialog.budget.lineAmount', { name: store.budgetLineName(l) })"
               (input)="store.updateBudgetLine(l.key, { amountStr: value($event) })">
      </div>
    </ng-template>
  `,
  styles: [`
    .narrow { width: 520px; max-height: 90vh; overflow-y: auto; }
    .dialog-actions {
      position: sticky;
      bottom: calc(-1 * var(--space-6));
      margin: var(--space-6) calc(-1 * var(--space-6)) calc(-1 * var(--space-6));
      padding: var(--space-4) var(--space-6);
      background: var(--color-surface);
      border-top: 1px solid var(--color-divider);
    }
    .hint.top { margin: 4px 0 10px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chips .chip { min-height: 34px; }
    .sec { display: flex; justify-content: space-between; padding: 10px 0 0; font-weight: 700; font-size: 13px; }
    .sum { font-family: var(--font-mono); }
    .sum.in { color: var(--color-income); }
    .sum.out { color: var(--color-danger); }
    .line { display: flex; align-items: center; gap: 12px; padding: 6px 0; border-bottom: 1px solid var(--color-divider); }
    .main-line { display: flex; align-items: center; gap: 12px; border-bottom: 1px solid var(--color-divider); }
    .unfold { display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 0; border: 0; background: none; color: inherit; font-size: 13px; font-weight: 700; cursor: pointer; }
    .count { min-width: 38px; text-align: right; font-family: var(--font-mono); font-weight: 400; color: var(--muted-strong); }
    .chev { transition: transform 0.15s; }
    .chev.open { transform: rotate(180deg); }
    .line .pick { padding-left: 28px; }
    .sign { flex: none; font-family: var(--font-mono); color: var(--color-danger); }
    .sign.in { color: var(--color-income); }
    .pick { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 40px; cursor: pointer; }
    .pick input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--color-accent); }
    .what { min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .name { font-size: 14px; font-weight: 700; overflow-wrap: anywhere; }
    .mean { font-size: 12px; color: var(--muted-strong); }
    .mean.past { color: var(--color-danger); }
    .aside { margin: 10px 0 14px; font-size: 13px; font-weight: 700; }
    .line.off .what:not(.bill) { opacity: 0.55; }
    .amount { flex: none; width: 120px; text-align: right; font-family: var(--font-mono); }
    .amount:disabled { opacity: 0.4; }
    .amount.bad { border-color: var(--color-danger); }
    .mt { margin-top: var(--space-4); }
    .range { display: flex; gap: 12px; }
    .range .field { flex: 1; min-width: 0; }
    .stepper { display: flex; align-items: center; gap: 10px; }
    .step { flex: none; width: 44px; min-height: 42px; padding: 0; justify-content: center; font-size: 18px; }
    .len { min-width: 92px; text-align: center; font-size: 14px; font-weight: 700; }
    .until { margin: 10px 0 0; font-family: var(--font-mono); font-size: 13px; }
    .date { font-family: var(--font-mono); min-width: 0; }
    /* Native date inputs won't shrink below their picker width, so stack them on phones. */
    @media (max-width: 640px) {
      .narrow { padding: var(--space-4); }
      .dialog-actions { bottom: calc(-1 * var(--space-4)); margin: var(--space-6) calc(-1 * var(--space-4)) calc(-1 * var(--space-4)); padding: var(--space-4); }
      .amount { width: 104px; }
      .range { flex-direction: column; }
    }
    .hint { margin: 8px 0 0; font-size: 12px; color: var(--muted-strong); line-height: 1.45; }
    .err { margin: 8px 0 0; font-family: var(--font-mono); font-size: 12px; color: var(--color-danger); }
  `],
})
export class BudgetDialogComponent {
  store = inject(TaskStore);
  private router = inject(Router);
  private i18n = inject(I18nService);
  fmt = fmtWhole;
  round = round2;
  amount = lineAmount;
  maxMonths = BUDGET_MAX_MONTHS;

  /** The total of the ticked lines: spending, then income. */
  readonly sections = computed(() => {
    const lines = this.store.budgetDialog()?.lines ?? [];
    return [false, true].map((income) => {
      const own = lines.filter((l) => l.income === income);
      return { income, any: own.length > 0, total: this.sum(own) };
    }).filter((s) => s.any);
  });
  /** The lines under their categories; one with a bad amount stays unfolded, so it can be found. */
  readonly groups = computed(() => {
    const open = this.store.budgetMainsOpen();
    return groupByMain((this.store.budgetDialog()?.lines ?? []).filter((l) => !l.bill), this.store.mains(), this.store.subs()).map(({ mainId, lines }) => ({
      id: mainId ?? '', name: mainId ? this.store.mainName(mainId) : this.store.t('budget.uncategorized'), lines,
      keys: lines.map((l) => l.key), on: lines.filter((l) => l.on).length, total: this.sum(lines), last: this.lastOf(lines),
      open: open.has(mainId ?? '') || lines.some((l) => l.on && lineAmount(l) === null),
    }));
  });
  /** Bills that don't come every month, apart from the rest: those in the period first. */
  readonly bills = computed(() => {
    const order = { due: 0, lastYear: 1, later: 2 };
    return (this.store.budgetDialog()?.lines ?? []).filter((l) => l.bill)
      .sort((a, b) => order[a.bill!.kind] - order[b.bill!.kind] || b.bill!.amount - a.bill!.amount);
  });
  /** A month's share of the bills that come later and aren't planned for. */
  readonly setAside = computed(() => this.bills().reduce((s, l) => s + (l.bill!.kind === 'later' && !l.on ? l.bill!.perMonth : 0), 0));
  readonly net = computed(() => this.sum(this.store.budgetDialog()?.lines ?? []));
  private sum(lines: readonly BudgetLine[]): number {
    return round2(lines.reduce((s, l) => s + (l.on ? lineAmount(l) ?? 0 : 0), 0));
  }

  plain(n: number): string { return fmtWhole(Math.abs(n)).replace('+', ''); }

  billNote(b: BudgetBill): string {
    const date = fmtDay(parseISO(b.date), this.i18n.lang());
    return this.store.t(`dialog.budget.bill.${b.kind}`, { every: b.every, date, amount: this.plain(b.amount), perMonth: this.plain(b.perMonth) });
  }

  /** Whether a copied item cost clearly more than planned: by a tenth, and by 100. */
  wentOver(l: BudgetLine): boolean { return !!l.item && l.actual != null && this.isOver(l.item.amount, l.actual); }
  private isOver(planned: number, actual: number): boolean {
    return planned < 0 && planned - actual >= Math.max(100, -planned / 10);
  }
  lastNote(l: BudgetLine): string { return this.last(l.item!.amount, l.actual!); }
  private last(planned: number, actual: number): string {
    const size = (n: number) => (n * planned < 0 ? fmtWhole(n) : this.plain(n));
    return this.store.t('dialog.budget.last', { actual: size(actual), planned: size(planned) });
  }
  /** What a category's copied items came to together, leaving out those that can't be told. */
  private lastOf(lines: readonly BudgetLine[]): { text: string; over: boolean } | null {
    const known = lines.filter((l) => l.item && l.actual != null);
    if (!known.length) return null;
    const planned = known.reduce((s, l) => s + l.item!.amount, 0), actual = known.reduce((s, l) => s + l.actual!, 0);
    return { text: this.last(planned, actual), over: this.isOver(planned, actual) };
  }

  /** "Nov 2026 = Nov 3 – Dec 2" */
  monthSpan(month: string): string {
    const day = this.store.budgetStartDay(), lang = this.i18n.lang();
    const [y, m] = month.split('-').map(Number);
    const start = (yy: number, mm: number) => new Date(yy, mm, Math.min(day, new Date(yy, mm + 1, 0).getDate()));
    const next = start(m === 12 ? y + 1 : y, m % 12);
    return `${fmtMonth(month, lang)} = ${fmtDay(start(y, m - 1), lang)} – ${fmtDay(new Date(next.getFullYear(), next.getMonth(), next.getDate() - 1), lang)}`;
  }

  /** "Nov 2026"; the month we are in is marked as not finished. */
  monthLabel(month: string): string {
    const label = fmtMonth(month, this.i18n.lang());
    return month === budgetMonthOf(toISO(startOfToday()), this.store.budgetStartDay()) ? this.store.t('dialog.budget.monthSoFar', { month: label }) : label;
  }

  /** The category a line's sub really belongs to, when it is another than the line's own. */
  otherMain(l: BudgetLine): string | null {
    const main = l.subId ? this.store.mainOfSub(l.subId) : null;
    return main && main !== l.mainId ? this.store.mainName(main) : null;
  }

  value(e: Event): string { return (e.target as HTMLInputElement).value; }
  patch(p: Parameters<TaskStore['updateBudgetDialog']>[0]): void { this.store.updateBudgetDialog(p); }
  close(): void { this.store.budgetDialog.set(null); }

  /** A brand-new budget opens straight away — there is nothing to see in the list yet. */
  async save(): Promise<void> {
    const isNew = this.store.budgetDialog()?.id == null;
    const id = await this.store.saveBudget();
    if (id && isNew) await this.router.navigate(['/budgets', id]);
  }
}
