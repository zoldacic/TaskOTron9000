import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TaskStore } from '../core/task.store';
import { phoneKey } from '../core/title-alias';

/** Create or change a readable name for a bank text or phone number. */
@Component({
  selector: 'app-alias-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (store.aliasDialog(); as d) {
      <div class="dialog-backdrop" (click)="close()">
        <div class="dialog narrow" (click)="$event.stopPropagation()">
          <h2 class="dialog-title">{{ store.t(d.original == null ? 'alias.newTitle' : 'alias.editTitle') }}</h2>
          <label class="field">
            <span class="kicker">{{ store.t('alias.matchLabel') }}</span>
            <input class="input mono" [value]="d.match" [placeholder]="store.t('alias.matchPlaceholder')"
                   (input)="store.patchAlias({ match: value($event) })">
            <span class="help">
              {{ store.t(isPhone() ? 'alias.matchHelpPhone' : 'alias.matchHelp', { count: matches() }) }}
            </span>
          </label>
          <label class="field mt">
            <span class="kicker">{{ store.t('alias.nameLabel') }}</span>
            <input class="input" [value]="d.name" [placeholder]="store.t('alias.namePlaceholder')"
                   (input)="store.patchAlias({ name: value($event) })" (keydown.enter)="store.saveAlias()" autofocus>
          </label>
          @if (d.error) { <p class="error">{{ d.error }}</p> }
          <div class="dialog-actions">
            @if (d.original != null) {
              <button class="btn btn-ghost del" (click)="remove(d.original, d.name)">{{ store.t('alias.delete') }}</button>
            }
            <span class="spacer"></span>
            <button class="btn btn-secondary" (click)="close()">{{ store.t('common.cancel') }}</button>
            <button class="btn btn-primary" [disabled]="!d.match.trim() || !d.name.trim()" (click)="store.saveAlias()">
              {{ store.t('common.save') }}
            </button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .narrow { width: 420px; }
    .mt { margin-top: 14px; }
    .mono { font-family: var(--font-mono); }
    .help { display: block; margin-top: 6px; font-size: 12px; color: var(--muted); }
    .error { color: var(--color-danger); font-size: 13px; margin: 12px 0 0; }
    .spacer { flex: 1; }
    .del { color: var(--color-danger); }
  `],
})
export class AliasDialogComponent {
  store = inject(TaskStore);
  readonly isPhone = computed(() => phoneKey(this.store.aliasDialog()?.match ?? '') !== null);
  readonly matches = computed(() => this.store.aliasMatchCount(this.store.aliasDialog()?.match ?? ''));

  remove(match: string, name: string): void {
    const a = this.store.titleAliases().find((x) => x.match === match);
    void this.store.deleteAlias(a ?? { match, name });
  }
  close(): void { this.store.aliasDialog.set(null); }
  value(e: Event): string { return (e.target as HTMLInputElement).value; }
}
