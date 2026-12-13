import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TaskStore } from '../../core/task.store';
import { IconComponent } from '../../shared/icon.component';
import { FilterInputComponent } from '../../shared/filter-input.component';
import { aliasApplies, phoneKey } from '../../core/title-alias';
import { TitleAlias } from '../../models';

interface AliasRow { alias: TitleAlias; phone: boolean; matches: number; examples: string }

/** The readable names for bank texts and phone numbers: list, search, create, change, delete. */
@Component({
  selector: 'app-title-aliases',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, FilterInputComponent],
  template: `
    <section class="names">
      <p class="intro">{{ store.t('alias.intro') }}</p>
      <div class="bar">
        <app-filter-input class="search" [placeholder]="store.t('alias.search')"
                          [value]="query()" (valueChange)="query.set($event)" />
        <button class="btn btn-secondary" (click)="store.openAlias()">
          <app-icon name="plus" [size]="14" /> {{ store.t('alias.new') }}
        </button>
        <span class="count">{{ store.t('alias.count', { count: store.titleAliases().length }) }}</span>
      </div>
      @if (rows().length === 0) {
        <p class="empty">{{ query().trim() ? store.t('alias.noMatch', { query: query().trim() }) : store.t('alias.none') }}</p>
      }
      @for (r of rows(); track r.alias.match) {
        <div class="row rule-1">
          <div class="what">
            <span class="match">{{ r.phone ? '☎ ' : '' }}“{{ r.alias.match }}”</span>
            <span class="arrow">→</span>
            <span class="name">{{ r.alias.name }}</span>
          </div>
          <span class="uses" [class.zero]="r.matches === 0" [title]="r.examples">
            {{ store.t('rules.matches', { count: r.matches }) }}
          </span>
          <button class="btn-icon" (click)="store.openAlias({ alias: r.alias })"
                  [attr.aria-label]="store.t('alias.edit')" [title]="store.t('alias.edit')">
            <app-icon name="pencil" />
          </button>
          <button class="btn-icon danger" (click)="store.deleteAlias(r.alias)"
                  [attr.aria-label]="store.t('alias.delete')" [title]="store.t('alias.delete')">
            <app-icon name="trash" />
          </button>
        </div>
      }
    </section>
  `,
  styles: [`
    .names { padding: 20px 24px; max-width: 980px; }
    .intro { color: var(--muted); font-size: 13px; margin: 0 0 16px; max-width: 70ch; }
    .bar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
    .search { flex: 1; min-width: 200px; max-width: 360px; }
    .bar .btn { display: inline-flex; align-items: center; gap: 6px; }
    .count { font-family: var(--font-mono); font-size: 11px; color: var(--muted); }
    .empty { color: var(--muted); font-family: var(--font-mono); font-size: 13px; }
    .row { display: flex; align-items: center; gap: 10px; padding: 10px 0; flex-wrap: wrap; }
    .what { flex: 1; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 220px; }
    .match { font-family: var(--font-mono); font-size: 13px; }
    .arrow { color: var(--muted); }
    .name { font-weight: 700; }
    .uses { font-family: var(--font-mono); font-size: 11px; color: var(--muted); cursor: help; }
    .uses.zero { color: var(--color-amber); }
    @media (max-width: 760px) { .names { padding: 16px; } }
  `],
})
export class TitleAliasesComponent {
  store = inject(TaskStore);
  readonly query = signal('');

  readonly rows = computed<AliasRow[]>(() => {
    const q = this.query().trim().toLowerCase();
    const todos = this.store.todos();
    return this.store.titleAliases()
      .filter((a) => !q || a.match.includes(q) || a.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, 'sv'))
      .map((alias) => {
        const hits = todos.filter((t) => aliasApplies(alias, t.title)).map((t) => t.title);
        return { alias, phone: phoneKey(alias.match) !== null, matches: hits.length, examples: [...new Set(hits)].slice(0, 5).join('\n') };
      });
  });
}
