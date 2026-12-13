import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FilterInputComponent } from '../../shared/filter-input.component';
import { TaskStore } from '../../core/task.store';
import { IconComponent } from '../../shared/icon.component';
import { TitleDefault } from '../../models';
import { parseRuleAmount, ruleApplies, ruleKey } from '../../core/title-rules';
import { fmtMoney } from '../../core/money-util';

/** The rule being created (original null) or changed. */
interface RuleDraft {
  original: { match: string; amount: number | null } | null;
  match: string;
  /** As typed; empty = any amount. */
  amount: string;
  mainId: string;
  catIds: string[];
}

/** A rule with the saved tasks it matches (title contains its text; amount equal, if limited). */
interface RuleRow {
  rule: TitleDefault;
  matches: number;
  examples: string;
}

/**
 * The saved categories ("Remember" rules) that pre-fill bank-import rows: a list with search,
 * how many saved tasks each rule matches, and create / edit / delete. Until now a rule could
 * only be seen by opening a matching row during an import.
 */
@Component({
  selector: 'app-saved-rules',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, FilterInputComponent],
  template: `
    <section class="rules">
      <p class="intro">{{ store.t('rules.intro') }}</p>
      <div class="bar">
        <app-filter-input class="search" [placeholder]="store.t('rules.search')"
                          [value]="query()" (valueChange)="query.set($event)" />
        <button class="btn btn-secondary" (click)="startNew()">
          <app-icon name="plus" [size]="14" /> {{ store.t('rules.new') }}
        </button>
        <span class="count">{{ store.t('rules.count', { count: store.titleDefaults().length }) }}</span>
      </div>

      @if (draft(); as d) {
        <div class="editor rule-2">
          <div class="kicker">{{ d.original ? store.t('rules.editTitle') : store.t('rules.newTitle') }}</div>
          <label class="field">
            <span class="label">{{ store.t('rules.matchLabel') }}</span>
            <input class="input" [value]="d.match" (input)="patch({ match: value($event) })"
                   [placeholder]="store.t('rules.matchPlaceholder')" />
            <span class="help">{{ store.t('rules.matchHelp', { count: draftMatches() }) }}</span>
          </label>
          <label class="field">
            <span class="label">{{ store.t('rules.amountLabel') }}</span>
            <input class="input amount" inputmode="decimal" [value]="d.amount" (input)="patch({ amount: value($event) })"
                   [placeholder]="store.t('rules.amountPlaceholder')" />
            <span class="help">{{ store.t('rules.amountHelp') }}</span>
          </label>
          <label class="field">
            <span class="label">{{ store.t('rules.mainLabel') }}</span>
            <select class="input" [value]="d.mainId" (change)="patch({ mainId: value($event) })">
              @for (m of store.mains(); track m.id) {
                <option [value]="m.id" [selected]="m.id === d.mainId">{{ m.name }}</option>
              }
            </select>
          </label>
          <div class="field">
            <span class="label">{{ store.t('rules.subsLabel') }}</span>
            @for (m of store.mains(); track m.id) {
              @if (store.subsOf(m.id).length) {
                <div class="sub-group">
                  <span class="sub-main">{{ m.name }}</span>
                  @for (s of store.subsOf(m.id); track s.id) {
                    <button type="button" class="chip" [class.on]="d.catIds.includes(s.id)" (click)="toggleSub(s.id)">
                      {{ s.name }}
                    </button>
                  }
                </div>
              }
            }
          </div>
          @if (error(); as e) { <p class="error">{{ e }}</p> }
          <div class="actions">
            <button class="btn btn-ghost" (click)="cancel()">{{ store.t('rules.cancel') }}</button>
            <button class="btn" [disabled]="saving() || !d.match.trim()" (click)="save()">{{ store.t('rules.save') }}</button>
          </div>
        </div>
      }

      @if (rows().length === 0) {
        <p class="empty">{{ query().trim() ? store.t('rules.noMatch', { query: query().trim() }) : store.t('rules.none') }}</p>
      }
      @for (r of rows(); track key(r.rule)) {
        <div class="row rule-1">
          <div class="what">
            <span class="match">“{{ r.rule.normalizedTitle }}”</span>
            @if (r.rule.amount != null) { <span class="amt">{{ store.t('rules.amountTag', { amount: money(r.rule.amount) }) }}</span> }
            <span class="arrow">→</span>
            @if (store.mainName(r.rule.mainId); as mn) { <span class="tag tag-main">{{ mn }}</span> }
            @for (id of r.rule.catIds; track id) {
              @if (store.subName(id); as n) { <span class="tag tag-neutral">{{ n }}</span> }
            }
          </div>
          <span class="uses" [class.zero]="r.matches === 0" [title]="r.examples">
            {{ store.t('rules.matches', { count: r.matches }) }}
          </span>
          <button class="btn-icon" (click)="edit(r.rule)" [attr.aria-label]="store.t('rules.edit')" [title]="store.t('rules.edit')">
            <app-icon name="pencil" />
          </button>
          <button class="btn-icon danger" (click)="store.askDeleteTitleDefault(r.rule.normalizedTitle, r.rule.amount ?? null)"
                  [attr.aria-label]="store.t('rules.delete')" [title]="store.t('rules.delete')">
            <app-icon name="trash" />
          </button>
        </div>
      }
    </section>
  `,
  styles: [`
    .rules { padding: 20px 24px; max-width: 980px; }
    .intro { color: var(--muted); font-size: 13px; margin: 0 0 16px; max-width: 70ch; }
    .bar { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; margin-bottom: 16px; }
    .search { flex: 1; min-width: 200px; max-width: 360px; }
    .bar .btn { display: inline-flex; align-items: center; gap: 6px; }
    .count { font-family: var(--font-mono); font-size: 11px; color: var(--muted); }
    .editor { padding: 16px; margin-bottom: 20px; border: 1px solid var(--color-accent); background: var(--accent-fill); display: grid; gap: 14px; }
    .field { display: grid; gap: 6px; }
    .label { font-size: 12px; font-weight: 700; }
    .help { font-size: 12px; color: var(--muted); }
    .sub-group { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 6px; }
    .sub-main { font-family: var(--font-mono); font-size: 11px; color: var(--muted); min-width: 80px; }
    .chip { border: 1px solid var(--color-divider); background: transparent; color: inherit; padding: 4px 10px; cursor: pointer; font: inherit; font-size: 13px; }
    .chip.on { border-color: var(--color-accent); background: var(--color-accent); color: var(--on-accent, #fff); }
    .actions { display: flex; justify-content: flex-end; gap: 10px; }
    .error { color: var(--color-danger); font-size: 13px; margin: 0; }
    .empty { color: var(--muted); font-family: var(--font-mono); font-size: 13px; }
    .row { display: flex; align-items: center; gap: 10px; padding: 10px 0; flex-wrap: wrap; }
    .what { flex: 1; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 220px; }
    .match { font-family: var(--font-mono); font-size: 13px; }
    .amt { font-family: var(--font-mono); font-size: 12px; color: var(--color-accent); }
    .amount { max-width: 220px; font-family: var(--font-mono); }
    .arrow { color: var(--muted); }
    .uses { font-family: var(--font-mono); font-size: 11px; color: var(--muted); cursor: help; }
    .uses.zero { color: var(--color-amber); }
    @media (max-width: 760px) { .rules { padding: 16px; } }
  `],
})
export class SavedRulesComponent {
  store = inject(TaskStore);

  readonly query = signal('');
  readonly draft = signal<RuleDraft | null>(null);
  readonly error = signal<string | null>(null);
  readonly saving = signal(false);

  /** Rules sorted by their text, narrowed by the search (text or category names). */
  readonly rows = computed<RuleRow[]>(() => {
    const q = this.query().trim().toLowerCase();
    const todos = this.store.todos();
    return this.store.titleDefaults()
      .filter((r) => !q || r.normalizedTitle.includes(q) || this.categoryText(r).includes(q))
      .sort((a, b) => a.normalizedTitle.localeCompare(b.normalizedTitle) || (a.amount ?? 0) - (b.amount ?? 0))
      .map((rule) => {
        const hits = todos.filter((t) => ruleApplies(rule, t.title, t.amount)).map((t) => t.title);
        return { rule, matches: hits.length, examples: [...new Set(hits)].slice(0, 5).join('\n') };
      });
  });

  /** How many saved tasks the text being edited would match. */
  readonly draftMatches = computed(() => {
    const d = this.draft();
    const m = d?.match.trim().toLowerCase();
    if (!d || !m) return 0;
    const amount = parseRuleAmount(d.amount);
    if (Number.isNaN(amount)) return 0;
    const rule: TitleDefault = { normalizedTitle: m, amount, catIds: [], mainId: null };
    return this.store.todos().filter((t) => ruleApplies(rule, t.title, t.amount)).length;
  });

  startNew(): void {
    this.error.set(null);
    this.draft.set({ original: null, match: this.query().trim(), amount: '', mainId: this.store.firstMainId(), catIds: [] });
  }

  edit(rule: TitleDefault): void {
    this.error.set(null);
    this.draft.set({
      original: { match: rule.normalizedTitle, amount: rule.amount ?? null }, match: rule.normalizedTitle,
      amount: rule.amount == null ? '' : rule.amount.toFixed(2),
      mainId: rule.mainId ?? this.store.firstMainId(), catIds: [...rule.catIds],
    });
  }

  patch(p: Partial<RuleDraft>): void {
    const d = this.draft();
    if (d) this.draft.set({ ...d, ...p });
  }

  toggleSub(id: string): void {
    const d = this.draft();
    if (!d) return;
    const catIds = d.catIds.includes(id) ? d.catIds.filter((x) => x !== id) : [...d.catIds, id];
    // Picking the first sub of another main moves the rule's category along with it.
    const owner = this.store.subs().find((s) => s.id === id)?.mainId;
    const mainId = !d.catIds.includes(id) && catIds.length === 1 && owner ? owner : d.mainId;
    this.draft.set({ ...d, catIds, mainId });
  }

  cancel(): void {
    this.draft.set(null);
    this.error.set(null);
  }

  async save(): Promise<void> {
    const d = this.draft();
    if (!d || this.saving()) return;
    const amount = parseRuleAmount(d.amount);
    if (Number.isNaN(amount)) {
      this.error.set(this.store.t('rules.errorAmount'));
      return;
    }
    this.saving.set(true);
    try {
      const err = await this.store.saveTitleDefault(d.original, d.match, amount, d.mainId, d.catIds);
      this.error.set(err);
      if (!err) this.draft.set(null);
    } catch {
      this.error.set(this.store.t('rules.errorSave'));
    } finally {
      this.saving.set(false);
    }
  }

  value(e: Event): string { return (e.target as HTMLInputElement).value; }
  key(r: TitleDefault): string { return ruleKey(r); }
  money(n: number): string { return fmtMoney(n); }

  private categoryText(r: TitleDefault): string {
    return [this.store.mainName(r.mainId), ...r.catIds.map((id) => this.store.subName(id))].join(' ').toLowerCase();
  }
}
