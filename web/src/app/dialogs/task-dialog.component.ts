import { ChangeDetectionStrategy, Component, OnInit, computed, inject } from '@angular/core';
import { TaskStore } from '../core/task.store';
import { IconComponent } from '../shared/icon.component';
import { NoteCalcButtonComponent } from '../shared/note-calc-button.component';
import { DateInputComponent } from '../shared/date-input.component';
import { toISO, addDays, startOfToday, dueLabel } from '../core/date-util';
import { RECURRENCES } from '../models';
import { fmtMoney } from '../core/money-util';
import { alarmDate, alarmLabel, alarmPresets, alarmTime, defaultAlarm, isPast, withDate, withTime } from '../core/alarm-util';
import { PushService } from '../core/push.service';

@Component({
  selector: 'app-task-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, NoteCalcButtonComponent, DateInputComponent],
  template: `
    @if (store.taskDialog(); as d) {
      <div class="dialog-backdrop" (click)="close()">
        <div class="dialog" (click)="$event.stopPropagation()">
          <h2 class="dialog-title">{{ d.id == null ? store.t('dialog.task.new') : store.t('dialog.task.edit') }}</h2>
          @if (store.voiceHeard(); as heard) {
            <p class="dialog-sub">{{ store.t('dialog.task.heard', { text: heard }) }}</p>
          }

          <label class="field">
            <span class="kicker">{{ store.t('dialog.task.taskLabel') }}</span>
            <input class="input" [value]="d.title" [placeholder]="store.t('dialog.task.titlePlaceholder')"
                   (input)="patch({ title: value($event) })" autofocus>
          </label>
          @if (d.id != null && d.title.trim()) {
            <div class="alias-line">
              @if (store.aliasOf(d.title); as name) {
                <span>{{ store.t('alias.shownAs', { name }) }}</span>
              }
              <button type="button" class="link-btn" (click)="store.openAlias({ title: d.title })">
                {{ store.t(store.aliasOf(d.title) ? 'alias.changeName' : 'alias.nameBtn') }}
              </button>
            </div>
          }

          <div class="field mt switch-row">
            <span class="kicker">
              <app-icon name="receipt" [size]="14" /> {{ store.t('dialog.task.transaction') }}
            </span>
            <button class="switch" [class.on]="d.dateKind === 'transaction'"
                    role="switch" [attr.aria-checked]="d.dateKind === 'transaction'"
                    (click)="patch({ dateKind: d.dateKind === 'transaction' ? 'due' : 'transaction' })">
              <span class="knob"></span>
            </button>
          </div>

          <div class="field mt">
            <span class="kicker">{{ d.dateKind === 'transaction' ? store.t('dialog.task.transactionDate') : store.t('dialog.task.doItDate') }}@if (d.dateKind !== 'transaction') { <span class="req">*</span> }</span>
            @if (d.dateKind !== 'transaction') {
              <div class="presets">
                @for (p of presets(); track p.labelKey) {
                  <button class="btn preset" [class.on]="d.due === p.iso" (click)="patch({ due: p.iso })">{{ store.t(p.labelKey) }}</button>
                }
              </div>
            }
            <div class="date-row">
              <app-date-input [value]="d.due" (valueChange)="patch({ due: $event })" />
              @if (d.dateKind !== 'transaction' && !d.due) {
                <span class="need-date">{{ store.t('dialog.task.dateNeeded') }}</span>
              } @else {
                <span class="human">{{ humanDate() }}</span>
              }
            </div>
          </div>

          @if (d.dateKind !== 'transaction') {
            <div class="field mt">
              <span class="kicker">{{ store.t('dialog.task.repeats') }}</span>
              <div class="presets">
                @for (r of recurrences; track r) {
                  <button class="btn preset" [class.on]="d.recurrence === r" (click)="patch({ recurrence: r })">
                    {{ store.recurrenceLabel(r) }}
                  </button>
                }
              </div>
              @if (d.recurrence === 'daily') {
                <div class="times">
                  <span class="times-label">{{ store.t('dialog.task.times') }}</span>
                  @for (t of d.repeatTimes; track t) {
                    <span class="time-chip">{{ t }}
                      <button type="button" class="chip-x" [attr.aria-label]="store.t('dialog.task.removeTime', { time: t })"
                              (click)="store.removeRepeatTime(t)">×</button>
                    </span>
                  }
                  <input #newTime class="input time" type="time" value="08:00" [attr.aria-label]="store.t('dialog.task.newTime')">
                  <button type="button" class="btn preset" (click)="store.addRepeatTime(newTime.value)">
                    <app-icon name="plus" [size]="12" /> {{ store.t('dialog.task.addTime') }}
                  </button>
                </div>
                @if (!d.repeatTimes.length) {
                  <span class="repeat-hint">{{ store.t('dialog.task.onceADayHint') }}</span>
                }
              }
            </div>
          }

          @if (d.id != null && store.instanceDays().length) {
            <div class="field mt">
              <span class="kicker">{{ store.t('instances.title') }} <span class="hint">{{ store.t('instances.hint') }}</span></span>
              <div class="inst-list" [class.flat]="!store.instanceDays()[0].items[0].time">
                @for (day of store.instanceDays(); track day.due) {
                  <div class="inst-day">
                    @if (day.items[0].time) { <span class="inst-label">{{ day.label }}</span> }
                    @for (i of day.items; track i.time) {
                      <button type="button" class="inst" [class.done]="i.done" [class.current]="i.current"
                              [attr.aria-pressed]="i.done"
                              [attr.aria-label]="store.t(i.done ? 'instances.unmark' : 'instances.mark', { when: day.label + (i.time ? ' ' + i.time : '') })"
                              [title]="i.current ? store.t('instances.current') : ''"
                              (click)="store.toggleInstance(i)">
                        <span class="box">@if (i.done) { <app-icon name="check" [size]="12" /> }</span>
                        {{ i.time ?? day.label }}
                      </button>
                    }
                  </div>
                }
              </div>
            </div>
          }

          @if (d.dateKind !== 'transaction') {
            <div class="field mt">
              <span class="kicker"><app-icon name="bell" [size]="14" /> {{ store.t('alarm.label') }} <span class="hint">{{ store.t('dialog.task.optional') }}</span></span>
              <div class="presets">
                @for (p of alarmPresets(); track p.key) {
                  <button class="btn preset" [class.on]="d.alarmAt === p.at" (click)="patch({ alarmAt: p.at })">{{ store.t(p.key) }}</button>
                }
                @if (!d.alarmAt) {
                  <button class="btn preset" (click)="patch({ alarmAt: defaultAlarm(d.due) })">{{ store.t('alarm.pickTime') }}</button>
                } @else {
                  <button class="btn preset ghost" (click)="patch({ alarmAt: null })">{{ store.t('alarm.remove') }}</button>
                }
              </div>
              @if (d.alarmAt; as a) {
                <div class="date-row">
                  <app-date-input [value]="alarmDate(a)" (valueChange)="patch({ alarmAt: $event ? withDate(a, $event) : null })" />
                  <input class="input time" type="time" [value]="alarmTime(a)" [attr.aria-label]="store.t('alarm.time')"
                         (change)="patch({ alarmAt: withTime(a, value($event)) })">
                </div>
                @if (rang(a)) {
                  <span class="alarm-note">{{ store.t('alarm.rang') }}</span>
                } @else if (isPast(a)) {
                  <span class="alarm-warn">{{ store.t('alarm.past') }}</span>
                } @else {
                  <span class="alarm-note">{{ store.t('alarm.rings', { when: alarmLabel(a) }) }}</span>
                }
                @switch (push.state()) {
                  @case ('unsupported') { <span class="alarm-warn">{{ store.t('alarm.unsupported') }}</span> }
                  @case ('busy') { <span class="alarm-note">{{ store.t('alarm.busy') }}</span> }
                  @case ('denied') { <span class="alarm-warn">{{ store.t('alarm.denied') }}</span> }
                  @case ('off') {
                    <span class="alarm-note">{{ store.t('alarm.off') }}</span>
                    <button class="btn btn-secondary push-on" (click)="enablePush()">
                      <app-icon name="bell" [size]="14" /> {{ store.t('alarm.enable') }}
                    </button>
                  }
                  @case ('on') {
                    <span class="alarm-note on">
                      <app-icon name="check" [size]="12" /> {{ store.t('alarm.on') }}
                      <button type="button" class="link-btn" (click)="testPush()">{{ store.t('alarm.test') }}</button>
                      <button type="button" class="link-btn" (click)="push.disable()">{{ store.t('alarm.turnOff') }}</button>
                    </span>
                  }
                }
              }
            </div>
          }

          @if (d.dateKind === 'transaction') {
            <label class="field mt">
              <span class="kicker">{{ store.t('dialog.task.amount') }} <span class="hint">{{ store.t('dialog.task.amountHint') }}</span></span>
              <input class="input" inputmode="decimal" [value]="d.amountStr" [placeholder]="store.t('dialog.task.amountPlaceholder')"
                     (input)="patch({ amountStr: value($event) })">
            </label>

            @if (store.bankAccounts().length) {
              <label class="field mt">
                <span class="kicker">{{ store.t('dialog.task.bankAccount') }}</span>
                <select class="input acct" [class.missing]="!d.bankAccountId" [value]="d.bankAccountId ?? ''"
                        (change)="patch({ bankAccountId: selectAccount($event) })">
                  <option value="" disabled>{{ store.t('dialog.task.chooseAccount') }}</option>
                  @for (a of store.bankAccounts(); track a.id) {
                    <option [value]="a.id">{{ a.name }}</option>
                  }
                </select>
                @if (!d.bankAccountId) { <span class="acct-need">{{ store.t('dialog.task.accountRequired') }}</span> }
              </label>
            } @else {
              <p class="acct-need mt">{{ store.t('dialog.task.noAccounts') }}</p>
            }
          }

          <!-- required single main category -->
          <div class="field mt">
            <span class="kicker">{{ store.t('dialog.task.category') }} <span class="req">*</span></span>
            <div class="chips">
              @for (m of store.mains(); track m.id) {
                <button class="chip main" [class.on]="d.mainId === m.id"
                        (click)="store.setDraftMain(m.id)">{{ m.name }}</button>
              }
            </div>
          </div>

          <!-- optional subcategories; may belong to any main -->
          <div class="field mt">
            <span class="kicker">{{ store.t('dialog.task.subcategories') }} <span class="hint">{{ store.t('dialog.task.optional') }}</span></span>
            <!-- the chosen category's own subcategories first, ready to pick -->
            @if (store.subsOf(d.mainId).length) {
              <div class="chips">
                @for (s of store.subsOf(d.mainId); track s.id) {
                  <button class="chip" [class.on]="d.catIds.includes(s.id)" (click)="store.toggleDraftCat(s.id)">{{ s.name }}</button>
                }
              </div>
            } @else {
              <span class="subs-none">{{ store.t('dialog.task.subsNone', { main: mainName(d.mainId) }) }}</span>
            }
            <!-- other categories' subcategories, opened one at a time -->
            <span class="subs-other">{{ store.t('dialog.task.subsOther') }}</span>
            <div class="other-mains">
              @for (m of store.mains(); track m.id) {
                @if (m.id !== d.mainId) {
                  <button class="other-main" [class.on]="store.isMainExpanded(m.id)"
                          [attr.aria-expanded]="store.isMainExpanded(m.id)"
                          (click)="store.toggleMainExpand(m.id)">
                    <app-icon [name]="store.isMainExpanded(m.id) ? 'chevron-down' : 'chevron-right'" [size]="12" />{{ m.name }}
                  </button>
                }
              }
            </div>
            @for (m of store.mains(); track m.id) {
              @if (m.id !== d.mainId && store.isMainExpanded(m.id)) {
                <div class="cat-main">{{ m.name }}</div>
                <div class="chips">
                  @for (s of store.subsOf(m.id); track s.id) {
                    <button class="chip" [class.on]="d.catIds.includes(s.id)" (click)="store.toggleDraftCat(s.id)">{{ s.name }}</button>
                  }
                </div>
              }
            }
          </div>

          <!-- optional free-text note -->
          <label class="field mt">
            <span class="kicker">{{ store.t('dialog.task.note') }} <span class="hint">{{ store.t('dialog.task.optional') }}</span></span>
            <textarea class="input note" rows="3" [value]="d.note" [placeholder]="store.t('dialog.task.notePlaceholder')"
                      (input)="patch({ note: value($event) })"></textarea>
          </label>
          <app-note-calc-button [note]="d.note" (calculated)="patch({ note: $event })" />

          <!-- apply this category to every task with a similar name (edit only) -->
          @if (d.id != null) {
            <label class="check mt">
              <input type="checkbox" [checked]="d.applyAll" (change)="toggleApplyAll($event)">
              <span>{{ store.t('dialog.task.applyAll', { count: store.draftMatchCount(), match: d.match }) }}{{ d.onlyAmount && store.draftAmount() != null ? store.t('dialog.atAmount', { amount: money(store.draftAmount()!) }) : '' }}</span>
            </label>
            @if (d.applyAll && store.draftAmount() != null) {
              <label class="check sub-check">
                <input type="checkbox" [checked]="d.onlyAmount" (change)="patch({ onlyAmount: checked($event) })">
                <span>{{ store.t('dialog.task.onlyAmount', { amount: money(store.draftAmount()!) }) }}</span>
              </label>
            }
            @if (d.applyAll) {
              <div class="match-picker">
                <span class="match-hint">{{ store.t('dialog.task.applyAllHint') }}</span>
                <input class="input match-input" [value]="d.match" (input)="patch({ match: value($event) })"
                       (blur)="store.setDraftMatch(value($event))" [attr.aria-label]="store.t('dialog.task.applyAllHint')">
                <span class="match-from">{{ store.t('dialog.matchFrom') }}</span>
                <span class="match-title" (mouseup)="captureSelection()" (dblclick)="captureSelection()">{{ d.title }}</span>
              </div>
            }
          }

          <div class="dialog-actions">
            @if (d.id != null) {
              <button class="btn btn-ghost del" (click)="store.askDeleteFromDialog()">{{ store.t('dialog.task.deleteTask') }}</button>
            }
            <span class="spacer"></span>
            <button class="btn btn-secondary" (click)="close()">{{ store.t('dialog.task.cancel') }}</button>
            <button class="btn btn-primary" [disabled]="!d.title.trim() || (d.dateKind === 'transaction' ? !d.bankAccountId : !d.due)" (click)="store.saveTask()">{{ store.t('dialog.task.save') }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .dialog { max-height: 90vh; overflow-y: auto; }
    .dialog-actions {
      position: sticky;
      bottom: calc(-1 * var(--space-6));
      margin: var(--space-6) calc(-1 * var(--space-6)) calc(-1 * var(--space-6));
      padding: var(--space-4) var(--space-6);
      background: var(--color-surface);
      border-top: 1px solid var(--color-divider);
    }
    .mt { margin-top: var(--space-4); }
    .hint { text-transform: none; letter-spacing: 0; color: var(--muted-strong); }
    .presets { display: flex; flex-wrap: wrap; gap: 6px; }
    .preset { padding: 6px 12px; font-size: 12px; }
    .preset.on { border-color: var(--color-accent); color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 16%, transparent); }
    .preset.ghost { color: var(--muted); }
    .subs-none { display: block; font-size: 12px; color: var(--muted); }
    .subs-other { display: block; font-size: 12px; color: var(--muted-strong); margin: 12px 0 6px; }
    .other-mains { display: flex; flex-wrap: wrap; gap: 4px 12px; }
    .other-main {
      display: inline-flex; align-items: center; gap: 2px; background: none; border: 0; padding: 4px 0;
      font: inherit; font-size: 12px; color: var(--muted-strong); cursor: pointer;
    }
    .other-main:hover, .other-main.on { color: var(--color-accent); }
    .date-row { display: flex; align-items: center; gap: 12px; margin-top: 8px; }
    .date { max-width: 200px; font-family: var(--font-mono); }
    .acct { max-width: 240px; }
    .note { resize: vertical; min-height: 60px; font-family: inherit; line-height: 1.5; }
    .human { font-family: var(--font-mono); font-size: 12px; color: var(--muted); }
    .time { width: 9ch; box-sizing: content-box; font-family: var(--font-mono); }
    .alarm-note { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin-top: 8px; font-size: 12px; color: var(--muted); }
    .alarm-note.on { color: var(--color-income); }
    .alarm-warn { display: block; margin-top: 8px; font-size: 12px; color: var(--color-amber); }
    .push-on { margin-top: 8px; display: inline-flex; align-items: center; gap: 6px; }
    .repeat-hint { display: block; margin-top: 8px; font-size: 12px; color: var(--muted); }
    .times { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin-top: 10px; }
    .times-label { font-size: 12px; color: var(--muted-strong); margin-right: 4px; }
    .time-chip {
      display: inline-flex; align-items: center; gap: 4px; padding: 3px 4px 3px 8px;
      font-family: var(--font-mono); font-size: 12px; color: var(--color-accent-400);
      background: var(--tint-surface); border: 1px solid var(--color-divider);
    }
    .chip-x { background: none; border: 0; padding: 0 4px; color: var(--muted); font-size: 14px; line-height: 1; cursor: pointer; }
    .chip-x:hover { color: var(--text); }
    .inst-list { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
    .inst-list.flat { flex-direction: row; flex-wrap: wrap; }
    .inst-day { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
    .inst-label { width: 110px; font-size: 12px; color: var(--muted-strong); }
    .inst {
      display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px 4px 6px;
      font: inherit; font-family: var(--font-mono); font-size: 12px; color: var(--text);
      background: var(--tint-surface); border: 1px solid var(--color-divider); cursor: pointer;
    }
    .inst:hover { border-color: var(--color-accent-400); }
    .inst.current { border-color: var(--color-accent); }
    .inst.done { color: var(--muted); }
    .inst .box {
      display: inline-flex; align-items: center; justify-content: center; width: 14px; height: 14px;
      border: 1px solid var(--muted); color: #fff;
    }
    .inst.done .box { background: var(--color-accent); border-color: var(--color-accent); }
    .cat-main { font-weight: 700; font-size: 12px; margin: 10px 0 6px; }
    .req { color: var(--color-accent); }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip.main.on { border-color: var(--color-accent); color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 16%, transparent); }
    .switch-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .switch { width: 40px; height: 22px; padding: 0; border-radius: 999px; border: 1px solid var(--color-divider); background: var(--color-surface); cursor: pointer; transition: background .15s, border-color .15s; }
    .switch .knob { display: block; width: 16px; height: 16px; border-radius: 50%; background: var(--muted); margin-left: 2px; transition: transform .15s, background .15s; }
    .switch.on { background: color-mix(in srgb, var(--color-accent) 22%, transparent); border-color: var(--color-accent); }
    .switch.on .knob { transform: translateX(18px); background: var(--color-accent); }
    .spacer { flex: 1; }
    .del { color: var(--muted); }
    .del:hover { color: var(--color-danger); }
    .check { display: flex; align-items: center; gap: 8px; font-size: 13px; cursor: pointer; }
    .check input { accent-color: var(--color-accent); width: 16px; height: 16px; }
    .sub-check { margin: 8px 0 0 24px; }
    .match-input { font-family: var(--font-mono); font-size: 13px; }
    .match-from { font-size: 12px; color: var(--muted); }
    .match-picker { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 0 24px; }
    .match-hint { font-size: 12px; color: var(--muted-strong); }
    .need-date { font-size: 12px; color: var(--color-amber); }
    .acct.missing { border-color: var(--color-amber); }
    .acct-need { display: block; margin-top: 6px; font-size: 12px; color: var(--color-amber); }
    .alias-line { display: flex; gap: 10px; align-items: center; margin-top: 6px; font-size: 13px; color: var(--muted); }
    .link-btn { background: none; border: 0; padding: 0; color: var(--color-accent-400); font: inherit; cursor: pointer; text-decoration: underline; }
    .match-title {
      align-self: flex-start; font-family: var(--font-mono); font-size: 13px;
      padding: 4px 8px; background: var(--tint-surface); border: 1px solid var(--color-divider);
      user-select: text; cursor: text; white-space: pre-wrap; word-break: break-all;
    }
    .match-title::selection { background: var(--color-accent); color: #fff; }
  `],
})
export class TaskDialogComponent implements OnInit {
  store = inject(TaskStore);
  push = inject(PushService);
  readonly recurrences = RECURRENCES;
  readonly alarmDate = alarmDate;
  readonly alarmTime = alarmTime;
  readonly withDate = withDate;
  readonly withTime = withTime;
  readonly defaultAlarm = (due: string | null) => defaultAlarm(due);
  readonly isPast = (a: string) => isPast(a);

  ngOnInit(): void { void this.push.check(); }

  /** Quick alarm picks, worked out when the dialog shows them (they depend on the time now). */
  alarmPresets() { return alarmPresets(); }
  alarmLabel(a: string): string { return alarmLabel(a, this.store.lang()); }

  /** The saved task's alarm already rang and the dialog still shows that same time. */
  rang(a: string): boolean {
    const id = this.store.taskDialog()?.id;
    const t = id == null ? undefined : this.store.todos().find((x) => x.id === id);
    return !!t?.alarmSent && t.alarmAt === a;
  }

  async enablePush(): Promise<void> {
    if (!(await this.push.enable())) this.store.notify(this.store.t('alarm.enableFailed'));
  }
  async testPush(): Promise<void> {
    const ok = await this.push.test('TASK-O-TRON 9000', this.store.t('alarm.testBody'));
    this.store.notify(this.store.t(ok ? 'alarm.testSent' : 'alarm.testFailed'));
  }

  presets = computed(() => {
    const now = startOfToday();
    return [
      { labelKey: 'date.preset.today' as const, iso: toISO(now) },
      { labelKey: 'date.preset.tomorrow' as const, iso: toISO(addDays(now, 1)) },
      { labelKey: 'date.preset.nextWeek' as const, iso: toISO(addDays(now, 7)) },
    ];
  });

  mainName(id: string): string { return this.store.mains().find((m) => m.id === id)?.name ?? ''; }

  humanDate(): string {
    const due = this.store.taskDialog()?.due;
    return due ? dueLabel(due, this.store.lang()) : this.store.t('dialog.task.noDate');
  }

  toggleApplyAll(e: Event): void { this.patch({ applyAll: (e.target as HTMLInputElement).checked }); }

  /** Use the user's text selection within the title as the match; a bare click leaves it unchanged. */
  captureSelection(): void {
    const text = window.getSelection()?.toString() ?? '';
    if (text.trim()) this.store.setDraftMatch(text);
  }

  checked(e: Event): boolean { return (e.target as HTMLInputElement).checked; }
  money(n: number): string { return fmtMoney(n); }
  value(e: Event): string { return (e.target as HTMLInputElement).value; }
  selectAccount(e: Event): string | null { return (e.target as HTMLSelectElement).value || null; }
  patch(p: Parameters<TaskStore['updateDialog']>[0]): void { this.store.updateDialog(p); }
  close(): void { this.store.taskDialog.set(null); }
}
