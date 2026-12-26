import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { TaskStore } from '../core/task.store';
import { sameAmount } from '../core/title-rules';
import { fmtMoney } from '../core/money-util';
import { NoteCalcButtonComponent } from '../shared/note-calc-button.component';
import { ImportVoiceController } from '../features/import/import-voice.controller';

@Component({
  selector: 'app-import-cat-dialog',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NoteCalcButtonComponent],
  template: `
    @if (store.importCat(); as c) {
      <div class="dialog-backdrop" (click)="close()">
        <div class="dialog" (click)="$event.stopPropagation()">
          <h2 class="dialog-title">{{ store.t('dialog.importCat.title') }}</h2>
          <p class="dialog-sub">{{ c.title }}</p>

          <!-- voice: what was heard, while the import view's voice control is on -->
          @if (voice.active()) {
            <div class="voice-line" aria-live="polite">
              <span class="voice-status" [class.live]="voice.listening()">
                <span class="voice-dot"></span>
                {{ voice.listening() ? store.t('import.voice.listening') : store.t('import.voice.waiting') }}
              </span>
              @if (voice.interim() || voice.lastHeard(); as heard) {
                <span class="voice-heard">{{ store.t('import.voice.heard', { text: heard }) }}</span>
              }
              @if (voice.feedback(); as f) {
                <span class="voice-result" [class.warn]="f.tone === 'warn'">{{ f.text }}</span>
              }
            </div>
          }

          <!-- required single main category -->
          <div class="field">
            <span class="kicker">{{ store.t('dialog.importCat.category') }} <span class="req">*</span></span>
            <div class="chips">
              @for (m of store.mains(); track m.id) {
                <button class="chip main" [class.on]="c.mainId === m.id"
                        (click)="store.setImportCatMain(m.id)">{{ m.name }}</button>
              }
            </div>
          </div>

          <!-- optional subcategories; may belong to any main -->
          <div class="field">
            <span class="kicker">{{ store.t('dialog.importCat.subcategories') }} <span class="hint">{{ store.t('dialog.task.optional') }}</span></span>
            @for (m of store.mains(); track m.id) {
              <div class="cat-main">{{ m.name }}</div>
              <div class="chips">
                @for (s of store.subsOf(m.id); track s.id) {
                  <button class="chip" [class.on]="c.catIds.includes(s.id)" (click)="store.toggleImportCat(s.id)">{{ s.name }}</button>
                }
                @if (addingTo() === m.id) {
                  <!-- a real form with a button: phone keyboards often offer "Next" instead of Enter -->
                  <form class="new-sub" (submit)="$event.preventDefault(); addSub(m.id, subName.value)">
                    <input #subName class="input" enterkeyhint="done" autocomplete="off" [disabled]="saving()"
                           [placeholder]="store.t('import.newSubPlaceholder')"
                           [attr.aria-label]="store.t('import.newSubFor', { main: m.name })"
                           (keydown.escape)="$event.stopPropagation(); addingTo.set(null)"
                           (blur)="subName.value.trim() || addingTo.set(null)">
                    <button type="submit" class="btn btn-primary" [disabled]="saving()">{{ store.t('import.add') }}</button>
                  </form>
                } @else {
                  <button class="chip ghost" [attr.aria-label]="store.t('import.newSubFor', { main: m.name })"
                          (click)="addingTo.set(m.id)">+ {{ store.t('import.newSub') }}</button>
                }
              </div>
            }
          </div>

          <!-- optional free-text note -->
          <label class="field">
            <span class="kicker">{{ store.t('dialog.importCat.note') }} <span class="hint">{{ store.t('dialog.task.optional') }}</span></span>
            <textarea class="input note" rows="2" [value]="c.note" [placeholder]="store.t('dialog.importCat.notePlaceholder')"
                      (input)="store.setImportCatNote(value($event))"></textarea>
          </label>
          <app-note-calc-button [note]="c.note" (calculated)="store.setImportCatNote($event)" />

          <label class="check">
            <input type="checkbox" [checked]="c.applyAll" (change)="flag('applyAll', $event)">
            <span>{{ store.t('dialog.importCat.applyAll', { count: matchCount(), match: c.match }) }}{{ atAmount() }}</span>
          </label>
          <label class="check">
            <input type="checkbox" [checked]="c.remember" (change)="flag('remember', $event)">
            <span>{{ store.t('dialog.importCat.remember', { match: c.match }) }}{{ atAmount() }}</span>
          </label>
          @if ((c.applyAll || c.remember) && c.amount != null) {
            <label class="check sub-check">
              <input type="checkbox" [checked]="c.onlyAmount" (change)="flag('onlyAmount', $event)">
              <span>{{ store.t('dialog.importCat.onlyAmount', { amount: money(c.amount) }) }}</span>
            </label>
          }
          @if (c.applyAll || c.remember) {
            <div class="match-picker">
              <span class="match-hint">{{ store.t('dialog.importCat.applyAllHint') }}</span>
              <input class="input match-input" [value]="c.match" (input)="store.typeImportCatMatch(value($event))"
                     (blur)="store.setImportCatMatch(value($event))" [attr.aria-label]="store.t('dialog.importCat.applyAllHint')">
              <span class="match-from">{{ store.t('dialog.matchFrom') }}</span>
              <span class="match-title" (mouseup)="captureSelection()" (dblclick)="captureSelection()">{{ c.title }}</span>
            </div>
          }

          <div class="dialog-actions">
            <button class="btn btn-secondary" (click)="close()">{{ store.t('common.cancel') }}</button>
            <button class="btn btn-primary" [disabled]="!c.mainId" (click)="store.saveImportCat()">{{ store.t('dialog.importCat.apply') }}</button>
          </div>
        </div>
      </div>
    }
  `,
  styles: [`
    .dialog { max-height: 90vh; overflow-y: auto; }
    .field { margin-top: var(--space-4); }
    .req { color: var(--color-accent); }
    .hint { text-transform: none; letter-spacing: 0; color: var(--muted-strong); }
    .cat-main { font-weight: 700; font-size: 12px; margin: 10px 0 6px; }
    .chips { display: flex; flex-wrap: wrap; gap: 6px; }
    .chip.ghost { border-style: dashed; color: var(--muted); }
    .chip.ghost:hover { color: var(--text); border-color: var(--color-accent-400); }
    .new-sub { display: flex; gap: 6px; flex: 1 1 100%; }
    .new-sub .input { flex: 1; min-width: 0; padding: 4px 8px; font-size: 13px; }
    /* 16px keeps iOS from zooming the page when the field gets focus */
    @media (max-width: 760px) { .new-sub .input { padding: 8px; font-size: 16px; } }
    .chip.main.on { border-color: var(--color-accent); color: var(--color-accent); background: color-mix(in srgb, var(--color-accent) 16%, transparent); }
    .note { resize: vertical; min-height: 44px; font-family: inherit; line-height: 1.5; }
    .check { display: flex; align-items: center; gap: 8px; margin-top: 14px; font-size: 13px; cursor: pointer; }
    .check input { accent-color: var(--color-accent); width: 16px; height: 16px; }
    .sub-check { margin: 8px 0 0 24px; }
    .match-input { font-family: var(--font-mono); font-size: 13px; }
    .match-from { font-size: 12px; color: var(--muted); }
    .match-picker { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 0 24px; }
    .match-hint { font-size: 12px; color: var(--muted-strong); }
    .match-title {
      align-self: flex-start; font-family: var(--font-mono); font-size: 13px;
      padding: 4px 8px; background: var(--tint-surface); border: 1px solid var(--color-divider);
      user-select: text; cursor: text; white-space: pre-wrap; word-break: break-all;
    }
    .match-title::selection { background: var(--color-accent); color: #fff; }
    .voice-line {
      display: flex; flex-direction: column; gap: 2px; margin-top: var(--space-3); padding: 8px 12px;
      border: 1px solid color-mix(in srgb, var(--color-accent) 45%, transparent); background: var(--accent-fill);
      font-size: 13px; line-height: 1.5;
    }
    .voice-status {
      display: inline-flex; align-items: center; gap: 6px; font-family: var(--font-mono); font-size: 11px;
      text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted);
    }
    .voice-dot { width: 8px; height: 8px; background: var(--muted-strong); }
    .voice-status.live { color: var(--color-accent); }
    .voice-status.live .voice-dot { background: var(--color-accent); animation: omBlink 1.1s ease-in-out infinite; }
    .voice-heard { font-family: var(--font-mono); font-size: 12px; color: var(--muted); word-break: break-word; }
    .voice-result { font-weight: 600; word-break: break-word; }
    .voice-result.warn { color: var(--color-amber); }
  `],
})
export class ImportCatDialogComponent {
  store = inject(TaskStore);
  /** The main whose "+ New" subcategory field is open, if any. */
  readonly addingTo = signal<string | null>(null);
  readonly saving = signal(false);
  private readonly subName = viewChild<ElementRef<HTMLInputElement>>('subName');

  constructor() {
    // A field left open on one row should not greet the next.
    effect(() => { if (!this.store.importCat()) this.addingTo.set(null); });
    // The autofocus attribute is unreliable for fields added after page load.
    effect(() => this.subName()?.nativeElement.focus());
  }

  async addSub(mainId: string, name: string): Promise<void> {
    if (!name.trim() || this.saving()) return;
    this.saving.set(true);
    try {
      if (await this.store.addImportSub(mainId, name)) this.addingTo.set(null);
    } finally {
      this.saving.set(false);
    }
  }
  readonly voice = inject(ImportVoiceController);

  /** How many import rows contain the current match substring (drives the "apply to all" count). */
  matchCount(): number {
    const c = this.store.importCat();
    if (!c) return 0;
    const m = c.match.trim().toLowerCase();
    if (!m) return 0;
    const amount = c.onlyAmount ? c.amount : null;
    return (this.store.importRows() ?? []).filter((r) => r.title.trim().toLowerCase().includes(m)
      && (amount == null || sameAmount(r.amount, amount))).length;
  }

  /** Use the user's text selection within the title as the match; a bare click (no selection) leaves it unchanged. */
  captureSelection(): void {
    const text = window.getSelection()?.toString() ?? '';
    if (text.trim()) this.store.setImportCatMatch(text);
  }

  value(e: Event): string { return (e.target as HTMLTextAreaElement).value; }

  money(n: number): string { return fmtMoney(n); }

  /** " at −2 500.00" after both labels while the amount limit is on, so each says what it will do. */
  atAmount(): string {
    const c = this.store.importCat();
    return c?.onlyAmount && c.amount != null ? this.store.t('dialog.atAmount', { amount: fmtMoney(c.amount) }) : '';
  }

  flag(k: 'applyAll' | 'remember' | 'onlyAmount', e: Event): void {
    this.store.setImportCatFlag(k, (e.target as HTMLInputElement).checked);
  }
  close(): void { this.store.importCat.set(null); }
}
