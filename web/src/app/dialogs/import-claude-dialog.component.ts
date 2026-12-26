import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TaskStore } from '../core/task.store';

/** Shows exactly which statement texts go to Claude, so the user can leave some out first. */
@Component({
  selector: 'app-import-claude-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.importClaude(); as d) {
      <div class="dialog-backdrop" (click)="store.cancelImportClaude()">
        <div class="dialog" (click)="$event.stopPropagation()" (keydown.escape)="store.cancelImportClaude()">
          <h2 class="dialog-title">{{ store.t('import.claude.title') }}</h2>
          <p class="msg">{{ store.t('import.claude.msg') }}</p>
          @if (store.askConfigured() === false) { <p class="err">{{ store.t('ask.notConfigured') }}</p> }
          <div class="texts">
            @for (x of d.texts; track x.text; let i = $index) {
              <label class="check">
                <input type="checkbox" [checked]="x.on" [disabled]="d.busy" (change)="store.toggleImportClaude(i)">
                <span>{{ x.text }}</span>
                @if (x.keys.length > 1) { <span class="n">×{{ x.keys.length }}</span> }
              </label>
            }
          </div>
          @if (d.failed) { <p class="err" role="alert">{{ store.t('import.claude.failed') }}</p> }
          @if (d.busy) { <p class="msg" role="status">{{ store.t('import.claude.busy') }}</p> }
          <div class="dialog-actions">
            <button class="btn btn-secondary" (click)="store.cancelImportClaude()">{{ store.t('common.cancel') }}</button>
            <button class="btn btn-primary" [disabled]="d.busy || !count() || !store.askConfigured()"
                    (click)="store.sendImportClaude()">{{ store.t('import.claude.send', { count: count() }) }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .msg { margin: 4px 0 12px; font-size: 13px; line-height: 1.5; color: var(--muted-strong); }
    .err { margin: 8px 0; font-size: 13px; line-height: 1.5; color: var(--color-danger); }
    .texts { max-height: 45vh; overflow-y: auto; margin-bottom: 12px; border: 1px solid var(--color-divider); padding: 4px 10px; }
    .check { display: flex; align-items: center; gap: 10px; padding: 6px 0; font-size: 13px; cursor: pointer; }
    .check span { min-width: 0; overflow-wrap: anywhere; }
    .check input { flex: none; accent-color: var(--color-accent); width: 16px; height: 16px; }
    .check .n { margin-left: auto; font-family: var(--font-mono); font-size: 12px; color: var(--muted); }
  `],
})
export class ImportClaudeDialogComponent {
  store = inject(TaskStore);
  readonly count = computed(() => this.store.importClaude()?.texts.filter((x) => x.on).length ?? 0);
}
