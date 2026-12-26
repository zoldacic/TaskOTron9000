import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { TaskStore } from '../../core/task.store';
import { fmtMoney } from '../../core/money-util';
import { ReportBucket, ReportCategory } from '../../models';
import { UNCATEGORIZED } from '../../core/report-drill';
import { IconComponent } from '../../shared/icon.component';
import { DateInputComponent } from '../../shared/date-input.component';

@Component({
  selector: 'app-report-view',
  imports: [IconComponent, DateInputComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="view om-scroll">
      <header class="head">
        <h1 class="view-title">{{ store.t('report.title') }}</h1>
        <div class="view-sub">{{ store.t('report.sub') }}</div>
        <div class="head-actions">
          <button class="btn" (click)="store.openSaveReport()">
            <app-icon name="star" [size]="14" />
            {{ store.t('report.saved.save') }}
          </button>
          <button class="btn" [disabled]="store.repExporting()" [title]="store.t('export.hint')" (click)="store.exportReport()">
            <app-icon name="bar-chart" [size]="14" />
            {{ store.repExporting() ? store.t('export.working') : store.t('export.button') }}
          </button>
          @if (store.repExportError(); as err) { <span class="export-error">{{ err }}</span> }
        </div>
      </header>

      <!-- saved reports -->
      @if (store.savedReports().length) {
        <section class="block rule-2">
          <div class="kicker">{{ store.t('report.saved.list') }}</div>
          <div class="saved">
            @for (s of store.savedReports(); track s.id) {
              <div class="saved-item" [class.on]="store.repSavedId() === s.id">
                <button type="button" class="saved-open" [attr.aria-pressed]="store.repSavedId() === s.id"
                        (click)="store.openSavedReport(s.id)">{{ s.name }}</button>
                <button type="button" class="saved-del" [attr.aria-label]="store.t('report.saved.delete', { name: s.name })"
                        [title]="store.t('report.saved.delete', { name: s.name })" (click)="store.askRemoveSavedReport(s.id)">
                  <app-icon name="trash" [size]="14" />
                </button>
              </div>
            }
          </div>
          @if (store.repSavedChanged()) {
            <button class="btn saved-update" [disabled]="store.repSaving()" (click)="store.updateSavedReport()">
              {{ store.t('report.saved.update', { name: store.repSaved()?.name ?? '' }) }}
            </button>
          }
          @if (store.saveReportName() === null && store.repSaveError(); as err) { <p class="export-error">{{ err }}</p> }
        </section>
      }

      <!-- range -->
      <section class="block rule-2">
        <div class="range">
          <label class="field"><span class="kicker">{{ store.t('report.from') }}</span>
            <app-date-input [value]="store.repStart()" (valueChange)="store.setRange($event ?? '', store.repEnd())" /></label>
          <label class="field"><span class="kicker">{{ store.t('report.to') }}</span>
            <app-date-input [value]="store.repEnd()" (valueChange)="store.setRange(store.repStart(), $event ?? '')" /></label>
          <div class="quick">
            <button class="btn" [class.on]="store.repPeriod() === 'month'" [attr.aria-pressed]="store.repPeriod() === 'month'"
                    (click)="store.quickRange('month')">{{ store.t('report.thisMonth') }}</button>
            <button class="btn" [class.on]="store.repPeriod() === 'last30'" [attr.aria-pressed]="store.repPeriod() === 'last30'"
                    (click)="store.quickRange('last30')">{{ store.t('report.last30') }}</button>
            <button class="btn" [class.on]="store.repPeriod() === 'year'" [attr.aria-pressed]="store.repPeriod() === 'year'"
                    (click)="store.quickRange('year')">{{ store.t('report.year') }}</button>
          </div>
        </div>
      </section>

      <!-- what to include: folded to one line until opened, so the charts stay in view -->
      <section class="block rule-2">
        <button type="button" class="fold" [attr.aria-expanded]="store.repSelOpen()"
                (click)="store.repSelOpen.set(!store.repSelOpen())">
          <span class="fold-text">
            <span class="kicker">{{ store.t('report.include') }}</span>
            <span class="fold-sum">{{ store.repSelSummary() }}</span>
          </span>
          <app-icon class="chev" [class.open]="store.repSelOpen()" name="chevron-down" [size]="18" />
        </button>
        @if (store.repSelOpen()) {
          <div class="sel-actions">
            <button class="btn" (click)="store.repAll()">{{ store.t('report.all') }}</button>
            <button class="btn" (click)="store.repNone()">{{ store.t('report.none') }}</button>
          </div>
          @for (m of store.mains(); track m.id) {
            <div class="sel-row">
              <div class="sel-line">
                <label class="sel-main" [title]="store.t('report.toggleMain', { name: m.name })">
                  <input type="checkbox" [disabled]="!store.subsOf(m.id).length"
                         [checked]="store.repMainState(m.id) === 'all'" [indeterminate]="store.repMainState(m.id) === 'some'"
                         (change)="store.repToggleMain(m.id)" />
                  <span>{{ m.name }}</span>
                </label>
                @if (store.subsOf(m.id).length; as total) {
                  <button type="button" class="sel-open" [attr.aria-expanded]="store.repMainsOpen().has(m.id)"
                          [attr.aria-label]="store.t('report.showSubs', { name: m.name })"
                          (click)="store.toggleRepMainOpen(m.id)">
                    <span class="sel-count">{{ store.repMainCount(m.id) }}/{{ total }}</span>
                    <app-icon class="chev" [class.open]="store.repMainsOpen().has(m.id)" name="chevron-down" [size]="16" />
                  </button>
                }
              </div>
              @if (store.repMainsOpen().has(m.id)) {
                <div class="chips">
                  @for (s of store.subsOf(m.id); track s.id) {
                    <button class="chip" [class.on]="isSel(s.id)" [attr.aria-pressed]="isSel(s.id)"
                            (click)="store.repToggle(s.id)">{{ s.name }}</button>
                  }
                </div>
              }
            </div>
          }
          <div class="sel-row">
            <div class="sel-line">
              <label class="sel-main">
                <input type="checkbox" [checked]="isSel('__none__')" (change)="store.repToggle('__none__')" />
                <span>{{ store.t('report.uncategorized') }}</span>
              </label>
            </div>
          </div>
        }
      </section>

      @if (store.report(); as r) {
        <!-- stat cards -->
        <section class="stats">
          <div class="stat"><span class="kicker">{{ store.t('report.moneyIn') }}</span><span class="fig in">{{ fmt(r.moneyIn) }}</span></div>
          <div class="stat"><span class="kicker">{{ store.t('report.moneyOut') }}</span><span class="fig out">{{ fmt(r.moneyOut) }}</span></div>
          <div class="stat"><span class="kicker">{{ store.t('report.netChange') }}</span><span class="fig" [class.in]="r.net >= 0" [class.out]="r.net < 0">{{ fmt(r.net) }}</span></div>
        </section>

        @if (r.categoryBreakdown.length === 0) {
          <div class="empty">
            <h2>{{ store.t('report.emptyTitle') }}</h2>
            <p>{{ store.t('report.emptyBody') }}</p>
          </div>
        } @else {
          <!-- how to show it: applies to every chart below -->
          <section class="block split">
            <span class="kicker">{{ store.t('report.splitBy') }}</span>
            <div class="seg">
              <button class="seg-opt" [class.active]="store.repMode() === 'main'" [attr.aria-pressed]="store.repMode() === 'main'"
                      (click)="store.setRepMode('main')">{{ store.t('report.byMain') }}</button>
              <button class="seg-opt" [class.active]="store.repMode() === 'sub'" [attr.aria-pressed]="store.repMode() === 'sub'"
                      (click)="store.setRepMode('sub')">{{ store.t('report.bySub') }}</button>
            </div>
          </section>

          <!-- net over time -->
          <section class="block">
            <div class="chart-head">
              <div class="kicker chart-kicker">
                {{ store.t(store.repChart() === 'cumulative' ? 'report.runningBalance' : 'report.netOverTime') }} · {{ granLabel(store.repChart() === 'bars' ? r.granularity : 'day') }}
              </div>
              <div class="seg">
                <button class="seg-opt" [class.active]="store.repChart() === 'bars'"
                        (click)="store.setRepChart('bars')">{{ store.t('report.chart.bars') }}</button>
                <button class="seg-opt" [class.active]="store.repChart() === 'line'"
                        (click)="store.setRepChart('line')">{{ store.t('report.chart.line') }}</button>
                <button class="seg-opt" [class.active]="store.repChart() === 'cumulative'"
                        (click)="store.setRepChart('cumulative')">{{ store.t('report.chart.cumulative') }}</button>
              </div>
            </div>

            @if (store.repChart() === 'bars') {
              <div class="chart">
                @for (b of r.buckets; track $index) {
                  <div class="bucket">
                    @if (multiColor()) {
                      <div class="pos-area" [style.flex-grow]="barScale().up"><div class="stack up">
                        @for (seg of segsUp(b); track seg.ci) {
                          <div class="seg-block" [style.height.%]="seg.pct" [style.background]="catColor(seg.ci)"></div>
                        }
                      </div></div>
                      <div class="axis"></div>
                      <div class="neg-area" [style.flex-grow]="barScale().down"><div class="stack down">
                        @for (seg of segsDown(b); track seg.ci) {
                          <div class="seg-block" [style.height.%]="seg.pct" [style.background]="catColor(seg.ci)"></div>
                        }
                      </div></div>
                    } @else {
                      <div class="pos-area" [style.flex-grow]="barScale().up"><div class="bar pos" [style.height.%]="b.net > 0 ? b.net / barScale().up * 100 : 0"></div></div>
                      <div class="axis"></div>
                      <div class="neg-area" [style.flex-grow]="barScale().down"><div class="bar neg" [style.height.%]="b.net < 0 ? -b.net / barScale().down * 100 : 0"></div></div>
                    }
                    <div class="b-label" [class.hide]="!showAxisLabel($index)">{{ b.label }}</div>
                  </div>
                }
              </div>
            } @else {
              @if (traces(); as tg) {
                <div class="line-wrap">
                  <div class="line-main">
                    <!-- Y-axis value scale: without it the line's shape is readable
                         but its magnitude isn't. Ticks label the top/bottom of the
                         plotted range and the zero axis. -->
                    <div class="y-axis" aria-hidden="true">
                      @for (t of tg.yTicks; track t.y) {
                        <span class="y-tick" [style.top.%]="t.y">{{ fmt(t.v) }}</span>
                      }
                    </div>
                    <div class="line-plot">
                      <svg class="linechart" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
                        <line class="zero-line" x1="0" [attr.y1]="tg.zeroY" x2="100" [attr.y2]="tg.zeroY"></line>
                        @if (tg.area) {
                          <path class="area" [attr.d]="tg.area" [class.balance]="store.repChart() === 'cumulative'"></path>
                        }
                        @for (ln of tg.lines; track ln.name) {
                          <polyline class="line"
                                    [class.balance]="!tg.multi && store.repChart() === 'cumulative'"
                                    [class.total]="ln.total && tg.multi"
                                    [style.stroke]="ln.color"
                                    [attr.points]="ln.points"></polyline>
                        }
                      </svg>
                      <div class="line-labels">
                        @for (b of r.dailyBuckets; track $index) {
                          <span class="b-label" [class.hide]="!showDailyAxisLabel($index)">{{ b.label }}</span>
                        }
                      </div>
                    </div>
                  </div>
                  @if (tg.multi) {
                    <ul class="line-legend">
                      @for (ln of tg.lines; track ln.name) {
                        <li>
                          <span class="swatch" [style.background]="ln.color ?? 'var(--color-text)'"></span>
                          <span class="l-name">{{ ln.name }}</span>
                        </li>
                      }
                    </ul>
                  }
                </div>
              }
            }
          </section>

          <!-- net by category -->
          <section class="block">
            <div class="chart-head">
              <div class="kicker chart-kicker">{{ store.t(store.repMode() === 'sub' ? 'report.netBySubcategory' : 'report.netByCategory') }}</div>
              <div class="seg">
                <button class="seg-opt" [class.active]="store.repCatChart() === 'bars'"
                        (click)="store.setRepCatChart('bars')">{{ store.t('report.chart.bars') }}</button>
                <button class="seg-opt" [class.active]="store.repCatChart() === 'donut'"
                        (click)="store.setRepCatChart('donut')">{{ store.t('report.chart.donut') }}</button>
              </div>
            </div>

            @if (store.repCatChart() === 'bars') {
              @for (c of r.categoryBreakdown; track c.id; let i = $index) {
                <button type="button" class="cat-bar" (click)="store.openRepDrill(c)"
                        [attr.aria-label]="store.t('report.showTransactions', { name: catLabel(c) })">
                  @if (multiColor()) {
                    <span class="swatch" [style.background]="catColor(i)"></span>
                  }
                  <span class="cat-name">{{ catLabel(c) }}</span>
                  <div class="track">
                    <div class="track-axis"></div>
                    <div class="cbar" [class.pos]="c.net >= 0" [class.neg]="c.net < 0"
                         [style.background]="barColor(i)"
                         [style.width.%]="absPct(c.net)"
                         [style.left]="c.net >= 0 ? '50%' : null" [style.right]="c.net < 0 ? '50%' : null"></div>
                  </div>
                  <span class="cat-net" [class.in]="c.net >= 0" [class.out]="c.net < 0">{{ fmt(c.net) }}</span>
                </button>
              }
            } @else if (donut(); as d) {
              <div class="donut-wrap">
                <svg class="donut" viewBox="0 0 42 42" aria-hidden="true">
                  <circle class="donut-hole" cx="21" cy="21" r="15.91549431"></circle>
                  @for (s of d.slices; track s.name) {
                    <circle class="donut-seg" cx="21" cy="21" r="15.91549431"
                            [attr.stroke]="s.color"
                            [attr.stroke-dasharray]="s.dash"
                            [attr.stroke-dashoffset]="s.offset"></circle>
                  }
                  <text class="donut-center-lbl" x="21" y="19.5">{{ store.t('report.netChange') }}</text>
                  <text class="donut-center-val" x="21" y="23.6" [style.font-size.px]="d.centerFs" [class.in]="d.total >= 0" [class.out]="d.total < 0">{{ fmt(d.total) }}</text>
                </svg>
                <ul class="donut-legend">
                  @for (s of d.slices; track s.id) {
                    <li>
                      <button type="button" class="legend-row" (click)="store.openRepDrill(s.cat)"
                              [attr.aria-label]="store.t('report.showTransactions', { name: s.name })">
                        <span class="swatch" [style.background]="s.color"></span>
                        <span class="cat-name l-name">{{ s.name }}</span>
                        <span class="l-pct">{{ s.pct }}% {{ store.t('report.chart.share') }}</span>
                        <span class="cat-net" [class.in]="s.net >= 0" [class.out]="s.net < 0">{{ fmt(s.net) }}</span>
                      </button>
                    </li>
                  }
                </ul>
              </div>
            }
          </section>
        }
      }
    </div>
  `,
  styles: [`
    .view { height: 100%; overflow-y: auto; padding-bottom: 40px; }
    .head { padding: 24px 24px 16px; }
    .head-actions { display: flex; align-items: center; gap: 12px; margin-top: 14px; flex-wrap: wrap; }
    .head-actions .btn { display: inline-flex; align-items: center; gap: 6px; }
    .export-error { color: var(--color-danger); font-size: 13px; }
    .block { padding: 18px 24px; }
    .range { display: flex; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
    .date { max-width: 190px; font-family: var(--font-mono); }
    .quick { display: flex; gap: 8px; }
    .quick .btn.on { border-color: var(--color-accent); color: var(--color-accent); }
    .saved { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; }
    .saved-item { display: flex; max-width: 100%; border: 1px solid var(--color-divider); }
    .saved-item.on { border-color: var(--color-accent); }
    .saved-item.on .saved-open { color: var(--color-accent); }
    .saved-open, .saved-del { background: none; border: 0; color: inherit; font: inherit; cursor: pointer; min-height: 36px; }
    .saved-open { min-width: 0; padding: 6px 4px 6px 12px; font-size: 14px; font-weight: 700; text-align: left; overflow-wrap: anywhere; }
    .saved-del { flex: none; display: flex; align-items: center; padding: 0 12px; color: var(--muted-strong); }
    .saved-open:hover, .saved-del:hover { background: var(--tint-hover); }
    .saved-open:focus-visible, .saved-del:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
    .saved-update { margin-top: 10px; max-width: 100%; white-space: normal; height: auto; }
    .fold { display: flex; align-items: center; justify-content: space-between; gap: 12px; width: 100%; padding: 0;
            background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .fold-text { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
    .fold-sum { font-weight: 700; font-size: 15px; overflow-wrap: anywhere; }
    .fold:focus-visible, .sel-open:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
    .chev { flex: none; display: inline-flex; color: var(--muted-strong); transition: transform .15s; }
    .chev.open { transform: rotate(180deg); }
    .sel-actions { display: flex; gap: 8px; margin: 14px 0 6px; }
    .sel-row { max-width: 720px; border-top: 1px solid var(--color-divider); }
    .sel-actions + .sel-row { border-top: 0; }
    .sel-line { display: flex; align-items: stretch; justify-content: space-between; }
    .sel-main { flex: 1; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 40px;
                font-weight: 700; font-size: 14px; cursor: pointer; }
    .sel-main input { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--color-accent); cursor: inherit; }
    .sel-main span { min-width: 0; overflow-wrap: anywhere; }
    .sel-open { display: flex; align-items: center; gap: 8px; padding: 0 4px 0 16px; background: none; border: 0;
                color: var(--muted-strong); cursor: pointer; }
    .sel-count { font-family: var(--font-mono); font-size: 12px; }
    .sel-row .chips { padding: 4px 0 14px 28px; }
    .split { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding-bottom: 0; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 2px; background: var(--color-divider); margin: 8px 24px; }
    .stat { background: var(--color-bg); padding: 20px; display: flex; flex-direction: column; gap: 10px; }
    .fig { font-family: var(--font-mono); font-size: 26px; font-weight: 700; }
    .in { color: var(--color-income); }
    .out { color: var(--color-danger); }
    .chart-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; margin-bottom: 16px; }
    .chart-kicker { margin-bottom: 0; }
    .chart { display: flex; align-items: stretch; gap: 6px; height: 200px; }
    .bucket { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .pos-area { flex: 1 1 0; min-height: 0; display: flex; align-items: flex-end; justify-content: center; }
    .neg-area { flex: 1 1 0; min-height: 0; display: flex; align-items: flex-start; justify-content: center; }
    .bar { width: 66%; }
    .bar.pos { background: var(--color-income); box-shadow: 0 0 12px -4px var(--color-income); }
    .bar.neg { background: var(--color-danger); box-shadow: 0 0 12px -4px var(--color-danger); }
    .stack { width: 66%; height: 100%; display: flex; }
    .stack.up { flex-direction: column-reverse; }
    .stack.down { flex-direction: column; }
    .seg-block { width: 100%; }
    .axis { height: 2px; background: var(--color-divider); }
    .b-label { text-align: center; font-family: var(--font-mono); font-size: 10px; color: var(--muted); margin-top: 6px; }
    /* Thinned-out axis ticks keep their box (alignment/spacing) but hide the text. */
    .b-label.hide { visibility: hidden; }
    /* line / balance charts */
    .line-wrap { display: flex; flex-direction: column; }
    /* Y-axis gutter beside the plot; ticks are absolutely placed over its 200px
       height so they line up with the same 0..100 space the SVG is stretched into. */
    .line-main { display: flex; align-items: flex-start; }
    .y-axis { position: relative; width: 68px; height: 200px; flex: none; }
    .y-tick { position: absolute; right: 8px; transform: translateY(-50%);
              font-family: var(--font-mono); font-size: 10px; color: var(--muted); white-space: nowrap; }
    .line-plot { flex: 1; min-width: 0; }
    .linechart { width: 100%; height: 200px; overflow: visible; }
    .zero-line { stroke: var(--color-divider); stroke-width: 2px; vector-effect: non-scaling-stroke; }
    .line { fill: none; stroke: var(--color-accent); stroke-width: 2px;
            stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
    .line.balance { stroke: var(--color-income); }
    /* The combined total line (only shown alongside per-category lines): a bolder,
       neutral stroke so it reads as the aggregate rather than another category. */
    .line.total { stroke: var(--color-text); stroke-width: 3px; }
    .area { fill: color-mix(in srgb, var(--color-accent) 16%, transparent); stroke: none; }
    .area.balance { fill: color-mix(in srgb, var(--color-income) 16%, transparent); }
    .line-labels { display: flex; margin-top: 6px; }
    .line-labels .b-label { flex: 1; min-width: 0; margin-top: 0; }
    .line-legend { list-style: none; display: flex; flex-wrap: wrap; gap: 8px 16px; margin-top: 12px; }
    .line-legend li { display: flex; align-items: center; gap: 7px; }
    .line-legend .l-name { width: auto; flex: none; font-size: 12px; }
    /* donut / share chart */
    .donut-wrap { display: flex; align-items: center; gap: 28px; flex-wrap: wrap; padding-top: 6px; }
    .donut { width: 200px; height: 200px; flex: none; }
    .donut-hole { fill: transparent; stroke: var(--tint-surface); stroke-width: 5; }
    .donut-seg { fill: transparent; stroke-width: 5; }
    .donut-center-lbl { font-family: var(--font-mono); font-size: 2.6px; letter-spacing: .2px;
                        text-transform: uppercase; text-anchor: middle; fill: var(--muted); }
    .donut-center-val { font-family: var(--font-mono); font-size: 5px; font-weight: 700;
                        text-anchor: middle; fill: var(--color-text); }
    .donut-center-val.in { fill: var(--color-income); }
    .donut-center-val.out { fill: var(--color-danger); }
    .donut-legend { list-style: none; display: flex; flex-direction: column; gap: 7px; flex: 1; min-width: 240px; }
    .donut-legend li { display: flex; }
    .legend-row { flex: 1; display: flex; align-items: center; gap: 10px; padding: 3px 6px; margin: 0 -6px; }
    .l-name { width: auto; flex: 1; text-align: left; }
    .l-pct { font-family: var(--font-mono); font-size: 12px; color: var(--muted); flex: none; }
    /* Padded + pulled back out so the hover tint extends past the row content. */
    .cat-bar { display: flex; align-items: center; gap: 12px; padding: 6px 8px; margin: 0 -8px; width: calc(100% + 16px); }
    /* Both breakdown rows drill into the transactions behind them, so they are buttons. */
    .cat-bar, .legend-row {
      background: none; border: 0; font: inherit; color: inherit; text-align: left; cursor: pointer;
    }
    .cat-bar:hover, .legend-row:hover { background: var(--tint-hover); }
    .cat-bar:focus-visible, .legend-row:focus-visible { outline: 2px solid var(--color-accent); outline-offset: 2px; }
    .swatch { width: 10px; height: 10px; flex: none; border-radius: 2px; }
    .cat-name { width: 110px; flex: none; text-align: right; font-size: 13px; }
    .track { flex: 1; position: relative; height: 22px; background: var(--tint-surface); }
    .track-axis { position: absolute; left: 50%; top: 0; bottom: 0; width: 2px; background: var(--color-divider); }
    .cbar { position: absolute; top: 3px; bottom: 3px; }
    .cbar.pos { background: var(--color-income); }
    .cbar.neg { background: var(--color-danger); }
    .cat-net { width: 90px; flex: none; font-family: var(--font-mono); font-size: 13px; font-weight: 700; text-align: right; }
    .empty { text-align: center; padding: 60px 24px; color: var(--muted); }
    .empty h2 { font-family: var(--font-heading); font-weight: 800; text-transform: uppercase; color: var(--color-text); margin-bottom: 8px; }
    .empty p { font-family: var(--font-mono); font-size: 13px; }

    @media (max-width: 760px) {
      .head { padding: 16px 16px 12px; }
      .block { padding: 16px; }
      .stats { grid-template-columns: 1fr; margin: 8px 16px; }
      .stat { padding: 10px 0; flex-direction: row; align-items: baseline; justify-content: space-between; }
      .fig { font-size: 18px; }
      .saved-open, .saved-del { min-height: 44px; }
      .sel-main { min-height: 44px; }
      .sel-main input { width: 20px; height: 20px; }
      .sel-row .chips { padding-left: 0; }
      .cat-name { width: 88px; overflow-wrap: anywhere; }
      .cat-net { width: 86px; font-size: 12px; }
      /* A year is 52 weekly bars: give the narrow width to the bars, not the gaps. */
      .chart { gap: 1px; }
      .chart .bar, .chart .stack { width: 86%; }
      /* Tighter Y-axis gutter so the plot keeps most of the narrow width. */
      .y-axis { width: 52px; }
      .y-tick { right: 6px; font-size: 9px; }
    }`],
})
export class ReportViewComponent implements OnInit {
  store = inject(TaskStore);
  fmt = fmtMoney;

  ngOnInit(): void { void this.store.loadReport(); }

  value(e: Event): string { return (e.target as HTMLInputElement).value; }

  isSel(id: string): boolean {
    const sel = this.store.repSel();
    return sel === null ? true : sel.includes(id);
  }

  /** The server names the uncategorized row in English; translate that one, pass the rest through. */
  catLabel(c: ReportCategory): string {
    return c.id === UNCATEGORIZED ? this.store.t('report.uncategorized') : c.name;
  }

  granLabel(g: string): string {
    return this.store.t(g === 'day' ? 'report.gran.daily' : g === 'week' ? 'report.gran.weekly' : 'report.gran.monthly');
  }

  // With finer granularity a range can carry dozens of buckets, so only label every
  // Nth tick (~a dozen total) — enough to read the axis without the text colliding.
  private axisStep = computed(() => {
    const n = this.store.report()?.buckets.length ?? 0;
    return Math.max(1, Math.ceil(n / 12));
  });
  showAxisLabel(i: number): boolean { return i % this.axisStep() === 0; }

  // The line/balance chart plots the daily series, which can carry a point per day
  // (hundreds over a year), so thin its axis labels to ~a dozen independently.
  private dailyAxisStep = computed(() => {
    const n = this.store.report()?.dailyBuckets.length ?? 0;
    return Math.max(1, Math.ceil(n / 12));
  });
  showDailyAxisLabel(i: number): boolean { return i % this.dailyAxisStep() === 0; }

  // SVG geometry for the line / balance charts, in a 0..100 viewBox (stretched to
  // fit via preserveAspectRatio="none"). 'line' plots each bucket's net around a
  // centred zero axis; 'cumulative' plots the running balance across the window.
  // With several categories charted we draw one line per category (b.parts[ci],
  // aligned to categoryBreakdown) plus a combined total line, all sharing one Y
  // axis; with a single category it stays the one filled line as before.
  readonly traces = computed(() => {
    const r = this.store.report();
    const buckets = r?.dailyBuckets ?? [];
    const n = buckets.length;
    if (n === 0) return null;

    const cats = r!.categoryBreakdown;
    const multi = cats.length > 1;
    const cumulative = this.store.repChart() === 'cumulative';

    // Per-bucket values for one series: raw net, or the running balance if cumulative.
    const runSeries = (pick: (b: ReportBucket) => number): number[] => {
      const vals: number[] = [];
      let run = 0;
      for (const b of buckets) { const v = pick(b); run += v; vals.push(cumulative ? run : v); }
      return vals;
    };

    // Cap how many category lines we draw: past MAX_CAT_LINES the chart turns into
    // spaghetti, so keep the biggest movers (by |net|) and fold the rest into a
    // single muted "Other" line. Kept categories stay in breakdown order (and keep
    // their palette index) so their colours still match the bars/donut below.
    const MAX_CAT_LINES = 6;
    const fold = cats.length > MAX_CAT_LINES;
    const rankedByNet = cats.map((_, ci) => ci).sort((a, b) => Math.abs(cats[b].net) - Math.abs(cats[a].net));
    const keep = new Set(fold ? rankedByNet.slice(0, MAX_CAT_LINES - 1) : rankedByNet);

    // One value-series per kept category (only when several are charted), then the
    // folded "Other" line if we capped, then the always-present combined total.
    const series: { name: string; color: string | null; total: boolean; vals: number[] }[] = [];
    if (multi) {
      cats.forEach((c, ci) => {
        if (!keep.has(ci)) return;
        series.push({ name: this.catLabel(c), color: this.catColor(ci), total: false, vals: runSeries((b) => b.parts[ci] ?? 0) });
      });
      if (fold) {
        series.push({
          name: this.store.t('report.otherCats'),
          color: 'var(--muted)',
          total: false,
          vals: runSeries((b) => b.parts.reduce((s, v, ci) => (keep.has(ci) ? s : s + (v ?? 0)), 0)),
        });
      }
    }
    series.push({ name: this.store.t('report.total'), color: null, total: true, vals: runSeries((b) => b.net) });

    // Shared Y mapping across every series so the lines are directly comparable.
    const all = series.flatMap((s) => s.vals);
    let toY: (v: number) => number;
    let domMin: number, domMax: number;
    if (cumulative) {
      domMin = Math.min(0, ...all);
      domMax = Math.max(0, ...all);
      const span = Math.max(1e-9, domMax - domMin);
      toY = (v) => 100 - ((v - domMin) / span) * 100;
    } else {
      const maxAbs = Math.max(1, ...all.map((v) => Math.abs(v)));
      domMin = -maxAbs;
      domMax = maxAbs;
      toY = (v) => 50 - (v / maxAbs) * 50; // net 0 sits on the mid axis
    }

    const x = (i: number) => (n === 1 ? 50 : (i / (n - 1)) * 100);
    const zeroY = toY(0);

    // Y-axis value labels: the top and bottom of the domain plus the zero axis,
    // deduped by position so a domain that ends exactly on zero (e.g. an all-
    // positive balance) doesn't stack two labels on the same line.
    const yTicks: { v: number; y: string }[] = [];
    const seenY = new Set<string>();
    for (const v of [domMax, 0, domMin]) {
      const y = toY(v);
      const key = y.toFixed(1);
      if (seenY.has(key)) continue;
      seenY.add(key);
      yTicks.push({ v, y: y.toFixed(2) });
    }
    const lines = series.map((s) => ({
      name: s.name,
      color: s.color,
      total: s.total,
      points: s.vals.map((v, i) => `${x(i).toFixed(2)},${toY(v).toFixed(2)}`).join(' '),
    }));

    // The soft area fill only reads well for a single line; with several overlapping
    // category lines it would just muddy the chart, so drop it in the multi case.
    let area: string | null = null;
    if (!multi) {
      const pts = series[0].vals.map((v, i) => `${x(i).toFixed(2)},${toY(v).toFixed(2)}`);
      area = `M ${x(0).toFixed(2)},${zeroY.toFixed(2)} L ${pts.join(' L ')} L ${x(n - 1).toFixed(2)},${zeroY.toFixed(2)} Z`;
    }

    return { lines, area, multi, zeroY: zeroY.toFixed(2), yTicks };
  });

  // The tallest bar above and below the axis. The chart's height is shared out in that
  // proportion, so spending-only selections use all of it while both sides keep one scale.
  // When stacking per-category segments a bucket can carry both inflow and outflow, so
  // those count gross (not net).
  readonly barScale = computed(() => {
    let up = 0, down = 0;
    for (const b of this.store.report()?.buckets ?? []) {
      let pos = 0, neg = 0;
      for (const p of this.multiColor() ? b.parts : [b.net]) { if (p > 0) pos += p; else neg -= p; }
      up = Math.max(up, pos);
      down = Math.max(down, neg);
    }
    // A side without bars keeps a sliver, so nothing is divided by zero.
    const min = Math.max(1, (up + down) / 1000);
    return { up: Math.max(up, min), down: Math.max(down, min) };
  });

  segsUp(b: ReportBucket) { return this.segs(b, +1); }
  segsDown(b: ReportBucket) { return this.segs(b, -1); }

  // Positive (sign +1) or negative (sign -1) per-category segments for one bucket,
  // as a stack-height percentage keyed by category index (for its palette color).
  private segs(b: ReportBucket, sign: number) {
    const scale = sign > 0 ? this.barScale().up : this.barScale().down;
    const out: { ci: number; pct: number }[] = [];
    b.parts.forEach((v, ci) => {
      if (Math.sign(v) === sign) out.push({ ci, pct: Math.abs(v) / scale * 100 });
    });
    return out;
  }

  private maxCat = computed(() =>
    Math.max(1, ...(this.store.report()?.categoryBreakdown ?? []).map((c) => Math.abs(c.net))));

  absPct(net: number): number { return Math.abs(net) / this.maxCat() * 50; }

  // Donut geometry: each category's share of the total net movement (by |net|),
  // as stroke-dash percentages on a circumference-100 ring. Slices start at 12
  // o'clock (offset 25) and each one is pushed on by the running total before it.
  readonly donut = computed(() => {
    const cats = this.store.report()?.categoryBreakdown ?? [];
    const totalAbs = cats.reduce((sum, c) => sum + Math.abs(c.net), 0);
    if (totalAbs <= 0) return null;
    let cum = 0;
    const slices = cats.map((c, i) => {
      const share = (Math.abs(c.net) / totalAbs) * 100;
      const slice = {
        id: c.id,
        cat: c, // the breakdown row itself, so the legend can drill into it
        name: this.catLabel(c),
        net: c.net,
        color: this.catColor(i),
        pct: Math.round(share),
        dash: `${share.toFixed(3)} ${(100 - share).toFixed(3)}`,
        offset: (25 - cum).toFixed(3),
      };
      cum += share;
      return slice;
    });
    const total = cats.reduce((sum, c) => sum + c.net, 0);
    // Shrink the center value to fit inside the hole (clear width ~24 units in
    // the 42-unit viewBox). Mono glyphs advance ~0.6em, so a long amount like
    // "−1,730.88" would overflow the ring at the base 5px size — scale down.
    const len = this.fmt(total).length;
    const centerFs = Math.min(5, 23 / (len * 0.6));
    return { slices, total, centerFs: centerFs.toFixed(2) };
  });

  // Distinct per-category colors, used when more than one category is charted.
  private readonly palette = [
    '#3b82f6', // accent blue
    '#37e07a', // income green
    '#ffb020', // amber
    '#a855f7', // purple
    '#14b8a6', // teal
    '#ec4899', // pink
    '#f97316', // orange
    '#ff3b1e', // red
  ];

  multiColor = computed(() => (this.store.report()?.categoryBreakdown.length ?? 0) > 1);

  catColor(index: number): string { return this.palette[index % this.palette.length]; }

  // Override the bar background with a per-category color only when charting
  // several categories; otherwise fall back to the .pos/.neg income/danger tint.
  barColor(index: number): string | null { return this.multiColor() ? this.catColor(index) : null; }
}
