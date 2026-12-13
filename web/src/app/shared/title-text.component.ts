import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TaskStore } from '../core/task.store';

/**
 * A bank text as shown in lists: its readable name (alias) when one is set, with the bank's
 * own text small after it; otherwise just the text.
 */
@Component({
  selector: 'app-title-text',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (alias(); as a) {
      <span class="alias">{{ a }}</span><span class="raw">{{ text() }}</span>
    } @else {
      {{ text() }}
    }
  `,
  styles: [`
    .raw {
      margin-left: 8px; font-family: var(--font-mono); font-size: 0.72em; font-weight: 400;
      color: var(--muted); letter-spacing: 0;
    }
  `],
})
export class TitleTextComponent {
  private readonly store = inject(TaskStore);
  readonly text = input.required<string>();
  protected readonly alias = computed(() => this.store.aliasOf(this.text()));
}
