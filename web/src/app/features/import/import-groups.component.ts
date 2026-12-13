import { ChangeDetectionStrategy, Component, computed, inject, input, output } from '@angular/core';
import { TitleTextComponent } from '../../shared/title-text.component';
import { TaskStore } from '../../core/task.store';
import { IconComponent } from '../../shared/icon.component';
import { fmtMoney } from '../../core/money-util';
import { ImportGroup, groupImportRows } from '../../core/import-groups';
import { ImportRow } from '../../models';

/**
 * The import preview grouped by text: one line per merchant with its row count, total and
 * category. "Edit categories" opens the usual dialog with "Apply to all" already ticked, so one
 * choice covers the whole group; "Show rows" goes back to the rows, filtered to this text.
 */
@Component({
  selector: 'app-import-groups',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, TitleTextComponent],
  template: `
    @for (g of groups(); track g.key) {
      <div class="grow rule-1" [class.dim]="!anySelected(g)">
        <div class="cells">
          <input type="checkbox" class="sel-box" [title]="store.t('import.groups.select')"
                 [checked]="allSelected(g)" [indeterminate]="anySelected(g) && !allSelected(g)"
                 [disabled]="okKeys(g).length === 0" (change)="select(g, $event)" />
          <span class="g-title" [title]="g.title"><app-title-text [text]="g.title" /></span>
          <span class="g-count">×{{ g.rows.length }}</span>
          <span class="g-total" [style.color]="color(g.total)">{{ g.total == null ? '—' : money(g.total) }}</span>
        </div>
        <div class="row-cats">
          <button class="cat-edit" (click)="edit(g)">{{ store.t('import.editCategories') }}</button>
          <button class="cat-edit" (click)="showRows.emit(g.title)">{{ store.t('import.groups.showRows') }}</button>
          @if (dupCount(g); as d) {
            <span class="tag tag-warn" [title]="store.t('import.duplicateHint')">
              <app-icon name="alert-triangle" [size]="11" /> {{ store.t('import.groups.dups', { count: d }) }}
            </span>
          }
          @if (g.mixed) {
            <span class="tag tag-neutral">{{ store.t('import.groups.mixed') }}</span>
          } @else {
            @if (store.mainName(g.mainId); as mn) { <span class="tag tag-main">{{ mn }}</span> }
            @for (id of g.catIds; track id) {
              @if (store.subName(id); as n) { <span class="tag tag-neutral">{{ n }}</span> }
            }
          }
        </div>
      </div>
    }
  `,
  styles: [`
    .grow { padding: 10px 12px; }
    .grow.dim { opacity: .6; }
    .cells { display: grid; grid-template-columns: auto 1fr auto auto; gap: 10px; align-items: center; }
    .g-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .g-count { font-family: var(--font-mono); font-size: 12px; color: var(--muted); }
    .g-total { font-family: var(--font-mono); font-size: 13px; font-weight: 700; text-align: right; min-width: 90px; }
    .row-cats { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
  `],
})
export class ImportGroupsComponent {
  readonly store = inject(TaskStore);
  /** The rows to group (the preview after its filters). */
  readonly rows = input.required<ImportRow[]>();
  /** "Show rows": switch back to rows, filtered to this text. */
  readonly showRows = output<string>();

  readonly groups = computed(() => groupImportRows(this.rows()));

  okKeys(g: ImportGroup): number[] { return g.rows.filter((r) => r.ok).map((r) => r.key); }
  allSelected(g: ImportGroup): boolean {
    const keys = this.okKeys(g);
    return keys.length > 0 && keys.every((k) => this.store.importSelected().has(k));
  }
  anySelected(g: ImportGroup): boolean { return this.okKeys(g).some((k) => this.store.importSelected().has(k)); }
  select(g: ImportGroup, e: Event): void {
    this.store.setImportSelected(this.okKeys(g), (e.target as HTMLInputElement).checked);
  }
  dupCount(g: ImportGroup): number {
    const dups = this.store.importDuplicates();
    return g.rows.filter((r) => dups.has(r.key)).length;
  }
  /** The categories dialog for the group: its first row, "Apply to all" on, matching the group's text. */
  edit(g: ImportGroup): void {
    this.store.openImportCat(g.rows[0].key, { applyAll: true, match: g.title });
  }
  money(n: number): string { return fmtMoney(n); }
  color(n: number | null): string {
    return n == null ? 'var(--muted-strong)' : n >= 0 ? 'var(--color-income)' : 'var(--color-danger)';
  }
}
