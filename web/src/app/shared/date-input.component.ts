import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output, viewChild } from '@angular/core';
import { IconComponent } from './icon.component';
import { parseTypedDate } from '../core/date-util';
import { TaskStore } from '../core/task.store';

/**
 * A date field that always shows yyyy-MM-dd, whatever the phone's or browser's locale.
 * The native <input type="date"> renders in the device's own format (e.g. 13/12/2026), so the
 * visible field is plain text, and the calendar button opens a hidden native picker.
 */
@Component({
  selector: 'app-date-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <span class="wrap">
      <input #text class="input date" type="text" inputmode="numeric" maxlength="10"
             placeholder="yyyy-mm-dd" [value]="value() ?? ''"
             (change)="typed(text)" (keydown.enter)="typed(text)">
      <button type="button" class="btn-icon pick" [title]="store.t('date.pick')" (click)="open()">
        <app-icon name="calendar" [size]="16" />
      </button>
      <input #native class="native" type="date" tabindex="-1" aria-hidden="true"
             [value]="value() ?? ''" (change)="picked(native)">
    </span>
  `,
  styles: [`
    :host { display: inline-block; min-width: 0; }
    .wrap { position: relative; display: flex; align-items: center; gap: 4px; }
    .date { font-family: var(--font-mono); width: 13ch; box-sizing: content-box; min-width: 0; }
    .pick { flex: none; width: 32px; height: 32px; }
    .native { position: absolute; right: 0; bottom: 0; width: 32px; height: 32px; opacity: 0; pointer-events: none; border: 0; padding: 0; }
  `],
})
export class DateInputComponent {
  readonly store = inject(TaskStore);
  /** ISO yyyy-MM-dd, or null for no date. */
  readonly value = input<string | null>(null);
  readonly valueChange = output<string | null>();
  private readonly native = viewChild.required<ElementRef<HTMLInputElement>>('native');

  /** Typed by hand: empty clears, a real date is stored as ISO, anything else snaps back. */
  typed(el: HTMLInputElement): void {
    const raw = el.value.trim();
    const iso = raw === '' ? null : parseTypedDate(raw);
    if (raw !== '' && iso === null) { el.value = this.value() ?? ''; return; }
    el.value = iso ?? '';
    if (iso !== this.value()) this.valueChange.emit(iso);
  }

  picked(el: HTMLInputElement): void {
    const iso = el.value || null;
    if (iso !== this.value()) this.valueChange.emit(iso);
  }

  open(): void {
    const el = this.native().nativeElement;
    try { el.showPicker(); } catch { el.focus(); el.click(); }
  }
}
