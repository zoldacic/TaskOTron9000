import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TitleAliasesComponent } from './title-aliases.component';
import { TaskStore } from '../../core/task.store';
import { IconComponent } from '../../shared/icon.component';
import { SavedRulesComponent } from './saved-rules.component';

@Component({
  selector: 'app-categories-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, SavedRulesComponent, TitleAliasesComponent],
  template: `
    <div class="view">
      <header class="head">
        <h1 class="view-title">{{ store.t('cat.title') }}</h1>
        <div class="view-sub">{{ store.t('cat.sub') }}</div>
        <div class="seg tabs">
          <button type="button" class="seg-opt" [class.active]="tab() === 'cats'" (click)="tab.set('cats')">{{ store.t('cat.tabCategories') }}</button>
          <button type="button" class="seg-opt" [class.active]="tab() === 'rules'" (click)="tab.set('rules')">
            {{ store.t('cat.tabRules') }} <span class="tab-count">{{ store.titleDefaults().length }}</span>
          </button>
          <button type="button" class="seg-opt" [class.active]="tab() === 'names'" (click)="tab.set('names')">
            {{ store.t('cat.tabNames') }} <span class="tab-count">{{ store.titleAliases().length }}</span>
          </button>
        </div>
      </header>

      @if (tab() === 'rules') {
        <div class="rules-scroll"><app-saved-rules /></div>
      } @else if (tab() === 'names') {
        <div class="rules-scroll"><app-title-aliases /></div>
      } @else {
      <div class="cols">
        <!-- main categories -->
        <section class="col mains">
          <div class="kicker col-kicker">{{ store.t('cat.mainCategories') }}</div>
          <p class="default-hint"><app-icon name="star" [size]="12" [filled]="true" /> {{ store.t('cat.defaultHint') }}</p>
          @for (m of store.mains(); track m.id) {
            <div class="main-row" [class.sel]="store.selectedMain() === m.id" (click)="store.selectMain(m.id)">
              <span class="name">{{ m.name }}@if (store.isNewTaskDefault(m.id, null)) { <span class="default-badge">{{ store.t('cat.defaultBadge') }}</span> }</span>
              <span class="sub-count">{{ store.t('cat.subsCount', { count: store.subsOf(m.id).length }) }}</span>
              <button class="btn-icon star" [class.on]="store.isNewTaskDefault(m.id, null)"
                      [attr.aria-pressed]="store.isNewTaskDefault(m.id, null)"
                      [attr.aria-label]="store.t(store.isNewTaskDefault(m.id, null) ? 'cat.isDefault' : 'cat.makeDefault')"
                      [attr.title]="store.t(store.isNewTaskDefault(m.id, null) ? 'cat.isDefault' : 'cat.makeDefault')"
                      (click)="store.toggleNewTaskDefault(m.id, null); $event.stopPropagation()">
                <app-icon name="star" [filled]="store.isNewTaskDefault(m.id, null)" />
              </button>
              <button class="btn-icon" (click)="rename('main', m.id, m.name); $event.stopPropagation()" [attr.aria-label]="store.t('cat.rename')"><app-icon name="pencil" /></button>
              <button class="btn-icon danger" (click)="store.askRemoveMain(m.id); $event.stopPropagation()" [attr.aria-label]="store.t('cat.delete')"><app-icon name="trash" /></button>
            </div>
          }
          <div class="add">
            <input class="input" [placeholder]="store.t('cat.newMainPlaceholder')" [value]="store.newMain()"
                   (input)="store.newMain.set(value($event))" (keydown.enter)="store.addMain()">
            <button class="btn btn-secondary" [disabled]="!store.newMain().trim()" (click)="store.addMain()">{{ store.t('cat.add') }}</button>
          </div>
          @if (store.catError(); as e) { <p class="cat-error">{{ e }}</p> }
        </section>

        <!-- sub categories -->
        <section class="col subs">
          <div class="kicker col-kicker">{{ store.t('cat.subsOf') }} <span class="accent">{{ selMainName() }}</span></div>
          @if (store.selectedMain(); as mid) {
            @if (store.subsOf(mid).length === 0) {
              <p class="empty">{{ store.t('cat.noSubs') }}</p>
            } @else {
              @for (s of store.subsOf(mid); track s.id) {
                <div class="sub-row rule-1">
                  <span class="dot"></span>
                  <span class="name">{{ s.name }}@if (store.isNewTaskDefault(s.mainId, s.id)) { <span class="default-badge">{{ store.t('cat.defaultBadge') }}</span> }</span>
                  <span class="task-count">{{ store.t('cat.tasksCount', { count: s.taskCount }) }}</span>
                  <button class="btn-icon star" [class.on]="store.isNewTaskDefault(s.mainId, s.id)"
                          [attr.aria-pressed]="store.isNewTaskDefault(s.mainId, s.id)"
                          [attr.aria-label]="store.t(store.isNewTaskDefault(s.mainId, s.id) ? 'cat.isDefault' : 'cat.makeDefault')"
                          [attr.title]="store.t(store.isNewTaskDefault(s.mainId, s.id) ? 'cat.isDefault' : 'cat.makeDefault')"
                          (click)="store.toggleNewTaskDefault(s.mainId, s.id)">
                    <app-icon name="star" [filled]="store.isNewTaskDefault(s.mainId, s.id)" />
                  </button>
                  @if (store.mains().length > 1) {
                    <button class="btn-icon" (click)="store.openMoveSub(s.id)" [attr.aria-label]="store.t('cat.move')"><app-icon name="move" /></button>
                  }
                  <button class="btn-icon" (click)="rename('sub', s.id, s.name)" [attr.aria-label]="store.t('cat.rename')"><app-icon name="pencil" /></button>
                  <button class="btn-icon danger" (click)="store.askRemoveSub(s.id)" [attr.aria-label]="store.t('cat.delete')"><app-icon name="trash" /></button>
                </div>
              }
            }
            <div class="add sub-add">
              <input class="input" [placeholder]="store.t('cat.newSubPlaceholder')" [value]="store.newSub()"
                     (input)="store.newSub.set(value($event))" (keydown.enter)="store.addSub()">
              <button class="btn btn-secondary" [disabled]="!store.newSub().trim()" (click)="store.addSub()">{{ store.t('cat.add') }}</button>
            </div>
          }
        </section>
      </div>
      }
    </div>
  `,
  styles: [`
    .view { display: flex; flex-direction: column; height: 100%; }
    .head { padding: 24px 24px 16px; }
    .tabs { margin-top: 14px; display: inline-flex; }
    .tab-count { font-family: var(--font-mono); font-size: 11px; opacity: 0.7; margin-left: 4px; }
    .rules-scroll { flex: 1; min-height: 0; overflow-y: auto; border-top: 2px solid var(--color-divider); }
    .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: 300px 1fr; }
    .col { padding: 20px 24px; overflow-y: auto; }
    .mains { border-right: 2px solid var(--color-divider); }
    .col-kicker { margin-bottom: 16px; }
    .accent { color: var(--color-accent); }
    .main-row {
      display: flex; align-items: center; gap: 8px; padding: 10px; cursor: pointer;
      border: 1px solid transparent; margin-bottom: 4px;
    }
    .main-row.sel { border-color: var(--color-accent); background: var(--accent-fill); }
    .main-row .name { flex: 1; font-weight: 700; }
    .sub-count, .task-count { font-family: var(--font-mono); font-size: 11px; color: var(--muted); white-space: nowrap; }
    .sub-row { display: flex; align-items: center; gap: 8px; padding: 10px 0; }
    .sub-row .dot { width: 8px; height: 8px; background: var(--color-accent); flex: none; }
    .sub-row .name { flex: 1; }
    .add { display: flex; gap: 10px; margin-top: 16px; }
    .sub-add { max-width: 420px; }
    .empty { color: var(--muted); font-family: var(--font-mono); font-size: 13px; }
    .cat-error { color: var(--color-danger); font-size: 12px; margin-top: 10px; }
    .default-hint { display: flex; align-items: center; gap: 6px; margin: -8px 0 12px; font-size: 12px; color: var(--muted); }
    .default-hint app-icon { color: var(--color-accent); flex: none; }
    .star { color: var(--muted); }
    .star.on { color: var(--color-accent); }
    .default-badge {
      margin-left: 8px; padding: 1px 6px; font-size: 10px; font-weight: 700; letter-spacing: 0.04em;
      text-transform: uppercase; color: var(--color-accent); border: 1px solid var(--color-accent);
      vertical-align: middle;
    }

    @media (max-width: 760px) {
      .head { padding: 16px 16px 12px; }
      /* Stack the two columns and scroll them as one panel on narrow screens. */
      .cols { grid-template-columns: 1fr; overflow-y: auto; }
      .col { overflow-y: visible; padding: 16px; }
      .mains { border-right: 0; border-bottom: 2px solid var(--color-divider); }
    }
  `],
})
export class CategoriesViewComponent {
  store = inject(TaskStore);
  /** Categories, or the saved categories that pre-fill bank imports. */
  readonly tab = signal<'cats' | 'rules' | 'names'>('cats');

  value(e: Event): string { return (e.target as HTMLInputElement).value; }
  rename(kind: 'main' | 'sub', id: string, value: string): void { this.store.openRename(kind, id, value); }

  selMainName = computed(() =>
    this.store.mains().find((m) => m.id === this.store.selectedMain())?.name ?? '—');
}
