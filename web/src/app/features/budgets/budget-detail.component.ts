import { ChangeDetectionStrategy, Component, OnDestroy, OnInit, inject, computed } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Subscription } from 'rxjs';
import { TaskStore } from '../../core/task.store';
import { IconComponent } from '../../shared/icon.component';
import { fmtPlan, fmtWhole } from '../../core/money-util';
import { budgetProgress, groupByMain } from '../../core/budget-util';
import { fmtMonth } from '../../core/date-util';
import { I18nService } from '../../core/i18n/i18n.service';
import { BudgetCompareRow, BudgetForecastLine, BudgetItem } from '../../models';
import { UNCATEGORIZED } from '../../core/report-drill';

@Component({
  selector: 'app-budget-detail',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, RouterLink],
  template: `
    <div class="view om-scroll">
      <a class="back" routerLink="/budgets"><app-icon name="arrow-left" [size]="14" /> {{ store.t('budget.back') }}</a>

      @if (store.activeBudget(); as b) {
        <header class="head">
          <div class="title-row">
            <h1 class="view-title">{{ b.name }}</h1>
            <button class="btn-icon" (click)="store.openEditBudget(b.id)" [attr.aria-label]="store.t('budget.edit')">
              <app-icon name="pencil" />
            </button>
            <button class="btn-icon danger" (click)="remove(b.id)" [attr.aria-label]="store.t('budget.delete')">
              <app-icon name="trash" />
            </button>
          </div>
          <div class="view-sub mono">{{ store.t('budget.range', { from: b.from, to: b.to }) }}</div>
          @if (b.items.length) {
            <button class="btn btn-secondary next" (click)="store.openNextBudget()">
              <app-icon name="plus" [size]="14" /> {{ store.t('budget.next') }}
            </button>
          }
        </header>

        <!-- planned totals -->
        <section class="stats">
          <div class="stat"><span class="kicker">{{ store.t('budget.plannedIn') }}</span><span class="fig" [class.in]="store.budgetPlannedIn() > 0">{{ amt(store.budgetPlannedIn()) }}</span></div>
          <div class="stat"><span class="kicker">{{ store.t('budget.plannedOut') }}</span><span class="fig">{{ amt(store.budgetPlannedOut()) }}</span></div>
          <div class="stat"><span class="kicker">{{ store.t('budget.plannedNet') }}</span><span class="fig" [class.in]="store.budgetPlannedTotal() > 0">{{ fmt(store.budgetPlannedTotal()) }}</span></div>
        </section>

        @if (forecast(); as f) {
          <section class="block rule-2">
            <div class="kicker">{{ store.t('budget.forecast') }}</div>
            <p class="heading-for">{{ store.t('budget.headingFor', { forecast: plain(f.forecast), planned: plain(f.planned) }) }}
              @if (f.diff) { <strong [class.in]="f.diff > 0" [class.out]="f.diff < 0">{{ store.t(f.diff < 0 ? 'budget.overBudget' : 'budget.underBudget', { amount: plain(f.diff) }) }}</strong> }
            </p>
            @if (f.over.length) {
              <p class="fc-line">{{ store.t('budget.forecastOver') }}</p>
              <ul class="fc">
                @for (l of f.over; track $index) {
                  <li><span>{{ lineName(l) }}</span><span class="out">{{ store.t('budget.overBudget', { amount: plain(l.planned - l.forecast) }) }}</span></li>
                }
              </ul>
            }
            @if (f.outside.length) {
              <p class="fc-line">{{ store.t('budget.forecastOutside') }}</p>
              <ul class="fc">
                @for (l of f.outside; track $index) { <li><span>{{ lineName(l) }}</span><span>{{ plain(l.actual) }}</span></li> }
              </ul>
            }
            <p class="hint">{{ store.t('budget.forecastHint') }}</p>
          </section>
        }

        <!-- planned vs actual -->
        <section class="block rule-2">
          <div class="block-head">
            <div class="kicker">{{ store.t('budget.vsActual') }}</div>
            <div class="segs">
            <div class="seg">
              <button class="seg-opt" [class.active]="store.budgetView() === 'numbers'" [attr.aria-pressed]="store.budgetView() === 'numbers'"
                      (click)="store.setBudgetView('numbers')">{{ store.t('budget.viewNumbers') }}</button>
              <button class="seg-opt" [class.active]="store.budgetView() === 'progress'" [attr.aria-pressed]="store.budgetView() === 'progress'"
                      (click)="store.setBudgetView('progress')">{{ store.t('budget.viewProgress') }}</button>
            </div>
            <div class="seg">
              <button class="seg-opt" [class.active]="store.budgetCompareMode() === 'main'"
                      (click)="store.setBudgetCompareMode('main')">{{ store.t('budget.byMain') }}</button>
              <button class="seg-opt" [class.active]="store.budgetCompareMode() === 'sub'"
                      (click)="store.setBudgetCompareMode('sub')">{{ store.t('budget.bySub') }}</button>
            </div>
            </div>
          </div>
          @if (store.budgetView() === 'numbers') {
            <p class="hint">{{ store.t('budget.vsActualHint') }}@if (b.baselineMonths.length) { {{ store.t('budget.usualBasis', { months: monthList(b.baselineMonths) }) }} @if (startDay(b.from) > 1) { {{ store.t('budget.monthsFrom', { day: startDay(b.from) }) }} }}</p>
          }

          @if (store.budgetCompare(); as c) {
            @if (c.today && c.rows.length && store.budgetView() === 'numbers') {
              <p class="hint">{{ store.t(b.baselineMonths.length ? 'budget.paceHint' : 'budget.paceHintEven', { date: c.today }) }}</p>
            }
            @if (c.rows.length === 0) {
              <p class="empty-line">{{ store.t('budget.compareEmpty') }}</p>
            } @else if (store.budgetView() === 'progress') {
              <p class="hint">{{ store.t('budget.progressHint') }}
                @if (c.today) { <span class="key"><span class="key-mark"></span>{{ store.t('budget.progressToday') }}</span> }
              </p>
              @for (x of bars(); track x.r.id) {
                <div class="prog open-row">
                  <div class="prog-line">
                    <button type="button" class="row-open" (click)="store.openBudgetDrill(x.r)"
                            [attr.aria-label]="store.t('report.showTransactions', { name: rowName(x.r) })">
                      {{ rowName(x.r) }}
                      @if (rowMain(x.r); as m) { <span class="row-main">{{ m }}</span> }
                    </button>
                    <span class="prog-num">
                      @if (x.p) { {{ store.t('budget.progressOf', { actual: size(x.r.actual, x.r.planned), planned: size(x.r.planned, x.r.planned) }) }} }
                      @else { {{ amt(x.r.actual) }} }
                    </span>
                  </div>
                  @if (x.p; as p) {
                    <div class="track" aria-hidden="true">
                      <span class="bar {{ p.state }}" [class.whole]="!p.over" [style.width.%]="p.fill * 100"></span>
                      @if (p.over) { <span class="bar past" [style.width.%]="p.over * 100"></span> }
                      @if (p.mark !== null) { <span class="mark" [style.left.%]="p.mark * 100"></span> }
                    </div>
                    <div class="prog-line sub">
                      <span>{{ p.percent }}% · {{ verdict(x.r) }}</span>
                      <span>{{ left(x.r) }}</span>
                    </div>
                  } @else {
                    <div class="prog-line sub"><span>{{ store.t('budget.notPlanned') }}</span></div>
                  }
                </div>
              }
              <div class="prog-line total">
                @if (spending(); as s) {
                  <span>{{ store.t('budget.spending') }}</span>
                  <span class="prog-num">{{ store.t('budget.progressOf', { actual: amt(s.actual), planned: amt(s.planned) }) }}</span>
                } @else {
                  <span>{{ store.t('budget.net') }}</span>
                  <span class="prog-num">{{ store.t('budget.progressOf', { actual: fmt(c.actual), planned: fmt(c.planned) }) }}</span>
                }
              </div>
            } @else {
              <div class="table-wrap om-scroll">
                <table class="grid compare">
                  <thead>
                    <tr>
                      <th>{{ store.t('budget.col.category') }}</th>
                      <th class="num">{{ store.t('budget.col.planned') }}</th>
                      <th class="num">{{ store.t('budget.col.actual') }}</th>
                      <th class="num">{{ store.t(c.today ? 'budget.col.diffToday' : 'budget.col.diff') }}</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of c.rows; track r.id) {
                      <tr class="open-row">
                        <td>
                          <button type="button" class="row-open" (click)="store.openBudgetDrill(r)"
                                  [attr.aria-label]="store.t('report.showTransactions', { name: rowName(r) })">
                            {{ rowName(r) }}
                            @if (rowMain(r); as m) { <span class="row-main">{{ m }}</span> }
                          </button>
                        </td>
                        <td class="num">
                          <span [class.in]="r.planned > 0">{{ amt(r.planned) }}</span>
                          @if (r.usual !== null) { <span class="pricing">{{ store.t('budget.usual', { amount: amt(r.usual) }) }}</span> }
                        </td>
                        <td class="num">
                          <span [class.in]="r.actual > 0">{{ amt(r.actual) }}</span>
                          @if (r.expected !== null) { <span class="pricing">{{ store.t('budget.expected', { amount: amt(r.expected) }) }}</span> }
                        </td>
                        <td class="num">
                          <span [class.in]="diff(r) > 0" [class.out]="diff(r) < 0">{{ plain(diff(r)) }}</span>
                          <span class="verdict">{{ verdict(r) }}</span>
                          @if (remaining(r); as left) { <span class="pricing wrap">{{ left }}</span> }
                        </td>
                      </tr>
                    }
                  </tbody>
                  <tfoot>
                    @if (spending(); as s) {
                    <tr>
                      <td>{{ store.t('budget.spending') }}</td>
                      <td class="num">{{ amt(s.planned) }}</td>
                      <td class="num">
                        {{ amt(s.actual) }}
                        @if (s.expected !== null) { <span class="pricing">{{ store.t('budget.expected', { amount: amt(s.expected) }) }}</span> }
                      </td>
                      <td class="num">
                        <span [class.in]="diff(s) > 0" [class.out]="diff(s) < 0">{{ plain(diff(s)) }}</span>
                        <span class="verdict">{{ verdict(s) }}</span>
                      </td>
                    </tr>
                    } @else {
                    <tr>
                      <td>{{ store.t('budget.net') }}</td>
                      <td class="num">{{ fmt(c.planned) }}</td>
                      <td class="num">
                        {{ fmt(c.actual) }}
                        @if (c.expected !== null) { <span class="pricing">{{ store.t('budget.expected', { amount: fmt(c.expected) }) }}</span> }
                      </td>
                      <td class="num" [class.in]="diff(c) > 0" [class.out]="diff(c) < 0">{{ fmt(diff(c)) }}</td>
                    </tr>
                    }
                  </tfoot>
                </table>
              </div>
            }
          }
        </section>

        <!-- items -->
        <section class="block">
          <div class="block-head">
            <div class="kicker">{{ store.t('budget.items') }}</div>
            <div class="item-acts">
              @if (b.items.length && b.baselineMonths.length) {
                <button class="btn btn-secondary add" (click)="store.openRecalc()">{{ store.t('budget.recalc') }}</button>
              }
              <button class="btn btn-secondary add" (click)="store.openNewBudgetItem()">
                <app-icon name="plus" [size]="14" /> {{ store.t('budget.addItem') }}
              </button>
            </div>
          </div>

          @if (b.items.length) { <p class="hint">{{ store.t('budget.itemsHint') }}</p> }
          @if (b.items.length === 0) {
            <div class="empty">
              <h2>{{ store.t('budget.noItems.title') }}</h2>
              <p>{{ store.t('budget.noItems.body') }}</p>
              <button class="btn btn-primary fill" (click)="store.openEditBudget(b.id)">{{ store.t('budget.fillFromMonths') }}</button>
            </div>
          } @else {
            <div class="table-wrap om-scroll">
              <table class="grid">
                <thead>
                  <tr>
                    <th>{{ store.t('budget.col.item') }}</th>
                    <th>{{ store.t('budget.col.category') }}</th>
                    <th class="num">{{ store.t('budget.col.amount') }}</th>
                    <th class="acts"></th>
                  </tr>
                </thead>
                <tbody>
                  @for (i of items(); track i.id) {
                    <tr>
                      <td>
                        <span class="item-title">{{ i.title }}</span>
                        @if (i.note) { <span class="note">{{ i.note }}</span> }
                      </td>
                      <td class="cat">{{ catLabel(i) }}</td>
                      <td class="num">
                        <span [class.in]="i.amount > 0">{{ amt(i.amount) }}</span>
                        @if (i.quantity !== null && i.unitPrice !== null) {
                          <span class="pricing">{{ i.quantity }} × {{ amt(i.unitPrice) }}</span>
                        }
                      </td>
                      <td class="acts">
                        <div class="acts-row">
                          <button class="btn-icon" (click)="store.openEditBudgetItem(i.id)" [attr.aria-label]="store.t('budget.editItem')">
                            <app-icon name="pencil" />
                          </button>
                          <button class="btn-icon danger" (click)="store.askRemoveBudgetItem(i.id)" [attr.aria-label]="store.t('budget.deleteItem')">
                            <app-icon name="trash" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
                <tfoot>
                  <tr>
                    <td colspan="2">{{ store.t('budget.net') }}</td>
                    <td class="num" [class.in]="store.budgetPlannedTotal() > 0">
                      {{ fmt(store.budgetPlannedTotal()) }}
                    </td>
                    <td class="acts"></td>
                  </tr>
                </tfoot>
              </table>
            </div>
          }
        </section>
      } @else if (store.budgetError(); as e) {
        <p class="load-error">{{ e }}</p>
      }
    </div>
  `,
  styles: [`
    .next { display: inline-flex; align-items: center; gap: 6px; margin-top: 12px; }
    .heading-for { margin: 8px 0 12px; font-size: 18px; line-height: 1.4; }
    .fc-line { margin: 0 0 4px; font-size: 13px; font-weight: 700; }
    .fc { list-style: none; margin: 0 0 12px; padding: 0; max-width: 520px; font-size: 13px; }
    .fc li { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; }
    .fc li > :first-child { min-width: 0; overflow-wrap: anywhere; }
    .fc li > :last-child { flex: none; font-family: var(--font-mono); }
    .item-acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 8px; }
    .view { height: 100%; overflow-y: auto; padding-bottom: 32px; }
    .back {
      display: inline-flex; align-items: center; gap: 6px; margin: 16px 24px 0;
      font-family: var(--font-mono); font-size: 12px; color: var(--muted-strong); text-decoration: none;
    }
    .back:hover { color: var(--color-accent); }
    .head { padding: 12px 24px 16px; }
    .title-row { display: flex; align-items: center; gap: 8px; }
    .title-row .view-title { flex: none; }
    .mono { font-family: var(--font-mono); }
    .stats { display: flex; flex-wrap: wrap; gap: 12px; padding: 0 24px 20px; }
    .stat {
      flex: 1; min-width: 160px; display: flex; flex-direction: column; gap: 6px;
      padding: 14px 16px; background: var(--color-surface); border: 1px solid var(--color-divider);
    }
    .fig { font-family: var(--font-mono); font-size: 18px; }
    .block { padding: 20px 24px; }
    .block-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 12px; }
    .add { display: inline-flex; align-items: center; gap: 6px; }
    .hint { margin: 0 0 14px; font-size: 12px; color: var(--muted-strong); line-height: 1.5; max-width: 70ch; }
    /* Tables get their own scroller so the page itself never scrolls sideways. */
    .table-wrap { overflow-x: auto; }
    .grid { width: 100%; border-collapse: collapse; font-size: 13px; }
    .grid th {
      text-align: left; font-family: var(--font-heading); font-size: 11px; font-weight: 800;
      text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted-strong);
      padding: 8px 10px; border-bottom: 2px solid var(--color-divider); white-space: nowrap;
    }
    .grid td { padding: 10px; border-bottom: 1px solid var(--color-divider); vertical-align: top; }
    .grid tfoot td { border-bottom: 0; border-top: 2px solid var(--color-divider); font-weight: 700; }
    .num { text-align: right; font-family: var(--font-mono); white-space: nowrap; }
    /* .grid th sets text-align:left and outranks .num on its own. */
    .grid th.num { text-align: right; }
    /* The global .btn-icon is display:grid, so the two buttons need a row to sit in. */
    .acts { width: 1%; white-space: nowrap; }
    .acts-row { display: flex; justify-content: flex-end; }
    .item-title { display: block; }
    .note { display: block; margin-top: 3px; font-size: 12px; color: var(--muted); }
    .cat { color: var(--muted-strong); }
    .pricing { display: block; margin-top: 3px; font-size: 11px; color: var(--muted); }
    .wrap { white-space: normal; }
    .verdict { display: block; margin-top: 3px; font-size: 11px; color: var(--muted); text-transform: uppercase; }
    /* One button per row, stretched over all of it. */
    .open-row { position: relative; }
    .open-row:hover { background: var(--tint-hover); }
    .row-open { padding: 0; background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .row-open::after { content: ''; position: absolute; inset: 0; }
    .row-open:focus-visible { outline: none; }
    .row-open:focus-visible::after { outline: 2px solid var(--color-accent); outline-offset: -2px; }
    .row-main { margin-left: 6px; font-size: 12px; color: var(--muted-strong); }
    .segs { display: flex; flex-wrap: wrap; gap: 8px; }
    .prog { padding: 12px 0; border-bottom: 1px solid var(--color-divider); }
    .prog-line { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; font-size: 14px; }
    .prog-line .row-open { font-weight: 700; min-width: 0; overflow-wrap: anywhere; }
    .prog-line.sub { font-size: 12px; color: var(--muted); }
    .prog-line.total { padding: 12px 0; font-weight: 700; }
    .prog-num { flex: none; font-family: var(--font-mono); font-size: 13px; }
    .track { position: relative; display: flex; gap: 2px; height: 10px; margin: 8px 0; border-radius: 4px;
             background: color-mix(in srgb, var(--color-text) 10%, transparent); }
    .bar { flex: none; background: var(--color-accent); }
    .bar.whole, .bar.past { border-radius: 0 4px 4px 0; }
    .bar.past { flex: 0 1 auto; background: var(--color-danger); }
    .bar.fast { background: var(--color-amber); }
    .bar.income { background: var(--color-income); }
    .mark, .key-mark { width: 2px; background: var(--color-text); box-shadow: 0 0 0 2px var(--color-bg); }
    .mark { position: absolute; top: -4px; bottom: -4px; transform: translateX(-1px); }
    .key { display: inline-flex; align-items: center; gap: 8px; margin-left: 4px; }
    .key-mark { display: inline-block; height: 14px; }
    .in { color: var(--color-income); }
    .out { color: var(--color-danger); }
    .empty { max-width: 520px; }
    .empty h2 { font-size: 16px; margin: 0 0 8px; }
    .empty p { color: var(--muted-strong); line-height: 1.5; margin: 0; }
    .fill { margin-top: 14px; }
    .empty-line, .load-error { color: var(--muted-strong); font-size: 13px; }
    .load-error { padding: 24px; color: var(--color-danger); }

    @media (max-width: 760px) {
      .back { margin: 12px 16px 0; }
      .head { padding: 12px 16px; }
      .stats { padding: 0 16px 16px; }
      .block { padding: 16px; }
      .block-head { flex-wrap: wrap; }
      /* The category gets a line of its own, so all three figures fit without scrolling sideways. */
      .compare, .compare thead, .compare tbody, .compare tfoot { display: block; }
      .compare tr { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); padding: 8px 0; border-bottom: 1px solid var(--color-divider); }
      .compare tfoot tr { border-bottom: 0; border-top: 2px solid var(--color-divider); }
      .compare th, .compare td, .compare tfoot td { padding: 2px 0; border: 0; }
      .compare tr > :first-child { grid-column: 1 / -1; font-weight: 700; }
      .compare thead th:first-child { display: none; }
      .compare .num { font-size: 12px; }
    }
  `],
})
export class BudgetDetailComponent implements OnInit, OnDestroy {
  store = inject(TaskStore);
  private router = inject(Router);
  private i18n = inject(I18nService);
  private route = inject(ActivatedRoute);

  private params?: Subscription;

  ngOnInit(): void {
    // Followed, not read once: the next period's budget opens in this same view.
    this.params = this.route.paramMap.subscribe((p) => {
      const id = p.get('id');
      if (id) void this.store.openBudget(id);
    });
  }
  ngOnDestroy(): void { this.params?.unsubscribe(); this.store.closeBudget(); }

  /** Where the period is heading, with the categories that go furthest over. */
  readonly forecast = computed(() => {
    const f = this.store.budgetCompare()?.forecast;
    if (!f) return null;
    return {
      ...f, diff: Math.round(f.forecast - f.planned),
      over: f.lines.filter((l) => l.planned - l.forecast >= 100).sort((a, b) => (b.planned - b.forecast) - (a.planned - a.forecast)).slice(0, 3),
      outside: f.outside.filter((l) => l.actual <= -100).slice(0, 3),
    };
  });
  /** The bottom row: only the budgeted spending, so income and transfers don't blur it. */
  readonly spending = computed(() => {
    const s = this.store.budgetCompare()?.spending;
    return s ? { ...s, diff: s.actual - s.planned, paceDiff: s.expected === null ? null : s.actual - s.expected } : null;
  });
  plain(n: number): string { return fmtWhole(Math.abs(n)).replace('+', ''); }
  lineName(l: BudgetForecastLine): string {
    const id = (l.subId && this.store.mainOfSub(l.subId)) || l.mainId;
    const main = id ? this.store.mainName(id) : this.store.t('budget.uncategorized');
    return l.subId ? `${this.store.subName(l.subId)} · ${main}` : main;
  }

  /** The items in category order, as everywhere else. */
  readonly items = computed(() => groupByMain(
    this.store.budgetItems().map((item) => ({ item, mainId: item.mainId, subId: item.catIds[0] ?? null })),
    this.store.mains(), this.store.subs()).flatMap((g) => g.lines.map((l) => l.item)));

  /** Nets, which can go either way; everything else is shown with amt. */
  fmt(n: number): string { return fmtWhole(n); }
  amt = fmtPlan;

  /** An item's category: its main and any subs, or nothing. */
  catLabel(i: BudgetItem): string {
    if (i.catIds.length) {
      const subs = i.catIds.map((id) => this.store.subName(id)).join(', ');
      return i.mainId ? `${this.store.mainName(i.mainId)} · ${subs}` : subs;
    }
    return i.mainId ? this.store.mainName(i.mainId) : this.store.t('budget.noCategory');
  }

  startDay(from: string): number { return Number(from.slice(8)); }

  monthList(months: string[]): string {
    return months.map((m) => fmtMonth(m, this.i18n.lang())).join(', ');
  }

  rowName(r: BudgetCompareRow): string {
    return r.id === UNCATEGORIZED ? this.store.t('budget.uncategorized') : r.name;
  }

  /** The main a sub-category row belongs to: several mains can have a sub of the same name. */
  rowMain(r: BudgetCompareRow): string | null {
    const main = this.store.budgetCompareMode() === 'sub' ? this.store.mainOfSub(r.id) : null;
    return main ? this.store.mainName(main) : null;
  }

  /** The difference shown: against today's share of the plan while the period runs, else all of it. */
  diff(r: { diff: number; paceDiff: number | null }): number {
    return Math.round(r.paceDiff ?? r.diff); // whole kronor, as shown
  }

  readonly bars = computed(() => (this.store.budgetCompare()?.rows ?? []).map((r) => ({ r, p: budgetProgress(r) })));

  /** An amount without its sign, as the bar's direction is known; money the other way keeps it. */
  size(n: number, planned: number): string {
    return n * planned < 0 ? fmtWhole(n) : fmtWhole(Math.abs(n)).replace('+', '');
  }

  /** What is left of a bar's budget, or how far past it is, also once the period is over. */
  left(r: BudgetCompareRow): string {
    const whole = Math.round(r.diff);
    if (whole === 0) return '';
    const amount = fmtWhole(Math.abs(r.diff)).replace('+', '');
    if (r.planned > 0) return whole < 0 && r.paceDiff !== null ? this.store.t('budget.toCome', { amount }) : '';
    return this.store.t(whole < 0 ? 'budget.overBudget' : 'budget.left', { amount });
  }

  /** While the period runs, where the row stands against its whole budget. */
  remaining(r: BudgetCompareRow): string | null {
    if (r.paceDiff === null || r.planned === 0 || Math.round(r.diff) === 0) return null;
    const amount = fmtWhole(Math.abs(r.diff)).replace('+', '');
    if (r.planned > 0) return r.diff < 0 ? this.store.t('budget.toCome', { amount }) : null;
    return this.store.t(r.diff < 0 ? 'budget.overBudget' : 'budget.left', { amount });
  }

  /** Plain-language read on the difference; the sign alone is easy to misread. */
  verdict(r: Pick<BudgetCompareRow, 'planned' | 'actual' | 'diff' | 'paceDiff'>): string {
    const diff = this.diff(r);
    if (diff === 0) return this.store.t('budget.onPlan');
    // Income short of the plan is not "over" it, though the difference is negative too.
    if (r.planned > 0 || (r.planned === 0 && r.actual > 0)) {
      return this.store.t(diff < 0 ? 'budget.incomeBelow' : 'budget.incomeAbove');
    }
    if (r.paceDiff !== null) return this.store.t(diff < 0 ? 'budget.overPace' : 'budget.underPace');
    return this.store.t(diff < 0 ? 'budget.over' : 'budget.under');
  }

  remove(id: string): void {
    this.store.askRemoveBudget(id, () => void this.router.navigate(['/budgets']));
  }
}
