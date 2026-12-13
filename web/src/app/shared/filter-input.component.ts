import { ChangeDetectionStrategy, Component, ElementRef, inject, input, output, viewChild } from '@angular/core';
import { IconComponent } from './icon.component';
import { TaskStore } from '../core/task.store';

/** A text filter with an × inside it that empties the field (shown only while it has text). */
@Component({
  selector: 'app-filter-input',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <input #box class="input" type="text" [placeholder]="placeholder()" [value]="value()"
           (input)="valueChange.emit(box.value)" (keydown.escape)="clear()">
    @if (value()) {
      <button type="button" class="btn-icon x" [title]="store.t('filter.clear')" [attr.aria-label]="store.t('filter.clear')"
              (click)="clear()">
        <app-icon name="x" [size]="14" />
      </button>
    }
  `,
  styles: [`
    :host { position: relative; display: flex; align-items: center; min-width: 0; }
    .input { flex: 1; min-width: 0; padding-right: 36px; }
    .x {
      position: absolute; right: 4px; top: 50%; transform: translateY(-50%);
      width: 28px; height: 28px; color: var(--muted);
    }
    .x:hover { color: var(--color-text); }
  `],
})
export class FilterInputComponent {
  protected readonly store = inject(TaskStore);
  readonly value = input<string>('');
  readonly placeholder = input<string>('');
  readonly valueChange = output<string>();
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');

  clear(): void {
    this.valueChange.emit('');
    this.box().nativeElement.focus();
  }
}
