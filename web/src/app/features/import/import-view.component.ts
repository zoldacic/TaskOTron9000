import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { TitleTextComponent } from '../../shared/title-text.component';
import { FilterInputComponent } from '../../shared/filter-input.component';
import { Router } from '@angular/router';
import { TaskStore } from '../../core/task.store';
import { TranslationKey } from '../../core/i18n/en';
import { ImportVoiceController } from './import-voice.controller';
import { BankAccount, ImportRow } from '../../models';
import { IconComponent } from '../../shared/icon.component';
import { fmtMoney } from '../../core/money-util';
import { BankFileType, decodeBankFile, detectBankFileType, parseBankFile } from '../../core/bank-import';
import { isOkq8PdfText, isPdf, isSebPdfText, parseOkq8PdfLines, parseSebPdfLines, pdfTextLines } from '../../core/bank-pdf';
import { textsForClaude } from '../../core/import-claude';
import { importGap, rowsCoverage } from '../../core/import-coverage';
import { ImportGroupsComponent } from './import-groups.component';
import { bestRule } from '../../core/title-rules';

// Preview filter on whether a row already carries subcategories.
type SubFilter = 'any' | 'has' | 'none';
// Preview filter on whether a saved task already covers the row.
type DupFilter = 'any' | 'only' | 'none';

@Component({
  selector: 'app-import-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent, ImportGroupsComponent, FilterInputComponent, TitleTextComponent],
  template: `
    <div class="view">
      <header class="head">
        <h1 class="view-title">{{ store.t('import.title') }}</h1>
        <div class="view-sub">{{ store.t('import.sub') }}</div>
      </header>

      <div class="cols">
        <!-- paste -->
        <section class="col">
          <div class="kicker col-kicker">{{ store.t('import.pasteTransactions') }}</div>
          <div class="acct-field">
            <span class="acct-label">{{ store.t('import.mainCategory') }}</span>
            <select class="input acct-select" [value]="store.importMainId() ?? ''"
                    (change)="store.setImportMain(selectValueStr($event) || null)">
              @for (m of store.mains(); track m.id) {
                <option [value]="m.id" [selected]="m.id === store.importMainId()">{{ m.name }}</option>
              }
            </select>
            <span class="acct-hint">{{ store.t('import.mainCategoryHint') }}</span>
          </div>
          <div class="acct-field">
            <span class="acct-label">{{ store.t('import.bankAccount') }}</span>
            <div class="acct-row">
              <select class="input acct-select" [class.missing]="!store.importAccountId()" [value]="store.importAccountId() ?? ''"
                      [disabled]="store.importBank() !== null && store.importAccountChoices().length < 2"
                      (change)="store.setImportAccount(selectAccount($event))">
                <option value="" disabled>{{ store.t('import.chooseAccount') }}</option>
                @for (a of store.importAccountChoices(); track a.id) {
                  <option [value]="a.id" [selected]="a.id === store.importAccountId()">{{ a.name }}</option>
                }
              </select>
              @if (selectedAccount(); as a) {
                <button class="btn btn-ghost acct-del" [disabled]="a.taskCount > 0"
                        [title]="a.taskCount > 0
                          ? store.t(a.taskCount === 1 ? 'import.accountUsedOne' : 'import.accountUsedMany', { count: a.taskCount })
                          : store.t('import.deleteAccount')"
                        (click)="store.removeBankAccount(a.id)">{{ store.t('import.delete') }}</button>
              }
            </div>
            @if (store.importBank(); as bank) {
              @switch (store.importAccountChoices().length) {
                @case (0) { <span class="file-error acct-bank" role="alert">{{ store.t('import.bankNoAccount', { bank }) }}</span> }
                @case (1) { <span class="acct-hint acct-bank">{{ store.t('import.bankLocked', { bank }) }}</span> }
                @default { <span class="acct-hint acct-bank">{{ store.t('import.bankChoose', { bank }) }}</span> }
              }
            }
            <div class="acct-add">
              <input class="input acct-new" type="text" [placeholder]="store.t('import.addAccountPlaceholder')"
                     [value]="store.newBankAccount()" (input)="store.newBankAccount.set(value($event))"
                     (keyup.enter)="store.addBankAccount()">
              <button class="btn btn-secondary" [disabled]="!store.newBankAccount().trim()"
                      (click)="store.addBankAccount()">{{ store.t('import.add') }}</button>
            </div>
            @if (store.bankAccountError(); as e) { <span class="file-error">{{ e }}</span> }
            <span class="acct-hint">
              @if (store.importedUpTo(); as up) { {{ store.t('import.importedUpTo', { date: up }) }} }
              @else { {{ store.t('import.importedNothing') }} }
            </span>
          </div>
          <div class="file-import">
            <span class="file-label">{{ store.t('import.importFile') }}</span>
            <input #fileInput type="file" accept=".csv,text/csv,.pdf,application/pdf" hidden (change)="onFile($event)" />
            <button class="btn btn-secondary" (click)="fileInput.click()">{{ store.t('import.chooseFile') }}</button>
            @if (fileError()) { <span class="file-error">{{ fileError() }}</span> }
            @if (fileInfo()) { <span class="file-info">{{ fileInfo() }}</span> }
          </div>
          <textarea class="input paste" placeholder="2026-07-15    ACME CORP PAYROLL    +4200.00"
                    [value]="store.importText()" (input)="store.importText.set(value($event))"></textarea>
          <div class="buttons">
            <button class="btn btn-primary" [disabled]="!store.parseWouldChange()" [title]="parseHint()" (click)="parse()">
              {{ store.t(store.importRows() && store.parseWouldChange() ? 'import.parseAgain' : 'import.parseRows') }}
            </button>
            <button class="btn btn-secondary" (click)="store.loadSampleImport()">{{ store.t('import.loadSample') }}</button>
            <button class="btn btn-ghost" (click)="store.clearImport()">{{ store.t('import.clear') }}</button>
          </div>
          <label class="check skip-dups">
            <input type="checkbox" [checked]="store.importSkipDuplicates()" (change)="store.setImportSkipDuplicates(checked($event))">
            <span>{{ store.t('import.skipDuplicates') }}</span>
          </label>
          @if (parseInfo()) { <p class="parse-info" role="status">{{ parseInfo() }}</p> }
          @if (gapInfo()) { <p class="gap-info" role="alert"><app-icon name="alert-triangle" [size]="13" /> {{ gapInfo() }}</p> }
          <p class="help">{{ store.t('import.help') }}</p>
        </section>

        <!-- preview -->
        <section class="col" #preview>
          <div class="kicker col-kicker">{{ store.t('import.preview') }}</div>
          @if (store.importRows() === null) {
            <div class="empty-box">{{ store.t('import.nothingParsedBefore') }}<b>{{ store.t('import.parseRows') }}</b>{{ store.t('import.nothingParsedAfter') }}</div>
          } @else {
            <!-- voice control: adjust the highlighted row by speaking. Sticks to the top while
                 on, so what was heard stays in view as the highlight moves down the list. -->
            <div class="voice-dock" [class.stuck]="voice.active()">
            <div class="voice-bar">
              <button type="button" class="btn" [class.btn-primary]="voice.active()" [class.btn-secondary]="!voice.active()"
                      [title]="store.t('import.voice.startHint')" (click)="voice.toggle()">
                <app-icon name="mic" [size]="14" />
                {{ voice.active() ? store.t('import.voice.stop') : store.t('import.voice.start') }}
              </button>
              @if (voice.active()) {
                <div class="seg voice-lang" [attr.aria-label]="store.t('dialog.voice.spokenLanguage')">
                  <button type="button" class="seg-opt" [class.active]="store.voiceLang() === 'sv'"
                          (click)="voice.setLang('sv')">SV</button>
                  <button type="button" class="seg-opt" [class.active]="store.voiceLang() === 'en'"
                          (click)="voice.setLang('en')">EN</button>
                </div>
                <span class="voice-status" [class.live]="voice.listening()">
                  <span class="voice-dot"></span>
                  {{ voice.listening() ? store.t('import.voice.listening') : store.t('import.voice.waiting') }}
                </span>
              }
              <button type="button" class="cat-edit voice-help-btn" (click)="showVoiceHelp.set(!showVoiceHelp())">
                {{ showVoiceHelp() ? store.t('import.voice.hideCommands') : store.t('import.voice.showCommands') }}
              </button>
            </div>
            @if (voice.error(); as err) {
              <div class="voice-strip warn">{{ err }}</div>
            } @else if (voice.active()) {
              <div class="voice-strip" aria-live="polite">
                @if (voice.interim() || voice.lastHeard(); as heard) {
                  <div class="voice-heard">{{ store.t('import.voice.heard', { text: heard }) }}</div>
                }
                @if (voice.feedback(); as f) {
                  <div class="voice-result" [class.warn]="f.tone === 'warn'">{{ f.text }}</div>
                } @else {
                  <div class="voice-heard">{{ store.t('import.voice.prompt') }}</div>
                }
              </div>
            }
            </div>
            @if (showVoiceHelp()) {
              <ul class="voice-help">
                @for (k of voiceHelpKeys; track k) { <li>{{ store.t(k) }}</li> }
              </ul>
            }
            <div class="filters">
              <app-filter-input class="filter" [placeholder]="store.t('import.filterTitle')"
                                [value]="titleFilter()" (valueChange)="titleFilter.set($event)" />
              <div class="seg filter-seg">
                @for (o of subFilterOptions; track o.value) {
                  <button type="button" class="seg-opt" [class.active]="subFilter() === o.value"
                          (click)="subFilter.set(o.value)">{{ store.t(o.label) }}</button>
                }
              </div>
              <div class="seg filter-seg">
                @for (o of dupFilterOptions; track o.value) {
                  <button type="button" class="seg-opt" [class.active]="dupFilter() === o.value"
                          (click)="dupFilter.set(o.value)">{{ store.t(o.label) }}</button>
                }
              </div>
              <div class="seg filter-seg">
                <button type="button" class="seg-opt" [class.active]="!grouped()" (click)="grouped.set(false)">{{ store.t('import.view.rows') }}</button>
                <button type="button" class="seg-opt" [class.active]="grouped()" (click)="grouped.set(true)">{{ store.t('import.view.groups') }}</button>
              </div>
              @if (dupCount() > 0 && dupFilter() !== 'none') {
                <span class="tag tag-warn" [title]="store.t('import.duplicateHint')">
                  <app-icon name="alert-triangle" [size]="11" />
                  {{ store.t('import.duplicateCount', { count: dupCount() }) }}
                </span>
              }
            </div>
            @if (grouped()) {
              <div class="table">
                <app-import-groups [rows]="filteredRows()" (showRows)="showGroupRows($event)" />
              </div>
            } @else {
            <div class="table">
              <div class="thead">
                <input type="checkbox" class="sel-box" [title]="store.t('import.selectAll')"
                       [checked]="allVisibleSelected()" [indeterminate]="someVisibleSelected()"
                       [disabled]="visibleOkCount() === 0" (change)="setAllVisibleSelected(checked($event))" />
                <button type="button" class="sort-h" [class.active]="sortCol() === 'title'" (click)="toggleSort('title')">
                  {{ store.t('import.colTitle') }}<span class="sort-caret">{{ sortCaret('title') }}</span>
                </button>
                <button type="button" class="sort-h" [class.active]="sortCol() === 'date'" (click)="toggleSort('date')">
                  {{ store.t('import.colDate') }}<span class="sort-caret">{{ sortCaret('date') }}</span>
                </button>
                <button type="button" class="sort-h sort-h-end" [class.active]="sortCol() === 'amount'" (click)="toggleSort('amount')">
                  {{ store.t('import.colAmount') }}<span class="sort-caret">{{ sortCaret('amount') }}</span>
                </button>
                <span></span>
              </div>
              @for (r of filteredRows(); track r.key; let i = $index) {
                <div class="trow rule-1" [class.dup]="isDuplicate(r)" [class.cur]="voice.currentKey() === r.key"
                     [attr.data-key]="r.key"
                     [style.opacity]="voice.currentKey() === r.key ? 1 : r.ok ? (isSelected(r) ? 1 : 0.5) : 0.45">
                  <div class="cells">
                    <input type="checkbox" class="sel-box" [checked]="isSelected(r)" [disabled]="!r.ok"
                           [title]="store.t('import.selectRow')" (change)="store.toggleImportSelected(r.key)" />
                    <span class="t-title" [title]="r.title">
                      @if (voice.active()) {
                        <span class="row-num" [title]="store.t('import.voice.rowNumber', { n: i + 1 })">{{ i + 1 }}</span>
                      }
                      <app-title-text [text]="r.title" />
                    </span>
                    <span class="t-date">{{ r.date ?? '—' }}</span>
                    <span class="t-amount" [style.color]="amountColor(r)">{{ amountLabel(r) }}</span>
                    <button type="button" class="btn-icon danger row-del" [title]="store.t('import.removeRow')"
                            (click)="store.removeImportRows([r.key])">
                      <app-icon name="trash" [size]="13" />
                    </button>
                  </div>
                  <div class="row-cats">
                    <button class="cat-edit" (click)="store.openImportCat(r.key)">{{ store.t('import.editCategories') }}</button>
                    <button class="cat-edit" [title]="store.t('alias.nameHint')" (click)="store.openAlias({ title: r.title })">{{ store.t('alias.nameBtn') }}</button>
                    @if (r.amount != null) {
                      <button class="cat-edit" (click)="store.openImportSplit(r.key)">{{ store.t('import.split') }}</button>
                    }
                    @if (isDuplicate(r)) {
                      <span class="tag tag-warn" [title]="store.t('import.duplicateHint')">
                        <app-icon name="alert-triangle" [size]="11" /> {{ store.t('import.duplicate') }}
                      </span>
                    } @else if (isRepeated(r)) {
                      <span class="tag tag-neutral" [title]="store.t('import.repeatedHint')">
                        {{ store.t('import.repeated') }}
                      </span>
                    }
                    @if (store.mainName(r.mainId); as mn) { <span class="tag tag-main">{{ mn }}</span> }
                    @for (id of r.catIds; track id) {
                      @if (store.subName(id); as n) { <span class="tag tag-neutral">{{ n }}</span> }
                    }
                    @if (isDefault(r)) { <span class="saved"><app-icon name="star" [size]="12" /> {{ store.t('import.saved') }}</span> }
                    @else if (r.origin === 'suggested' && r.suggestion; as sg) {
                      <span class="suggested" [title]="suggestionHint(sg)">
                        <app-icon name="sparkles" [size]="12" /> {{ store.t('merchant' in sg ? 'import.suggestedClaude' : 'import.suggested') }}
                      </span>
                    }
                  </div>
                  @if (r.note) { <div class="row-note">{{ r.note }}</div> }
                </div>
              }
              @if (filterHidesEverything()) {
                <div class="filter-empty">
                  @if (titleFilter().trim()) {
                    {{ store.t('import.filterNoMatch', { query: titleFilter().trim() }) }}
                  } @else {
                    {{ store.t('import.filterNoMatchFilters') }}
                  }
                </div>
              }
            </div>
            }
            <div class="foot">
              <span class="ready">{{ store.t('import.rowsSelected', { selected: selectedCount(), ok: okCount() }) }}</span>
              @if (hiddenSelectedCount() > 0) {
                <span class="hidden-sel">
                  <app-icon name="alert-triangle" [size]="13" />
                  {{ store.t(hiddenSelectedCount() === 1 ? 'import.hiddenSelectedOne' : 'import.hiddenSelected', { count: hiddenSelectedCount() }) }}
                  <button type="button" class="link-btn" (click)="showAllRows()">{{ store.t('import.showAllRows') }}</button>
                </span>
              }
              <div class="foot-actions">
                @if (claudeCount(); as n) {
                  <button class="btn btn-ghost" [title]="store.t('import.claude.hint')" (click)="store.openImportClaude()">
                    <app-icon name="sparkles" [size]="14" /> {{ store.t('import.claude.ask', { count: n }) }}
                  </button>
                }
                @if (acceptKeys().length) {
                  <button class="btn btn-ghost foot-accept" [title]="store.t('import.acceptHint')" (click)="acceptSuggestions()">
                    <app-icon name="sparkles" [size]="14" /> {{ store.t('import.accept', { count: acceptKeys().length }) }}
                  </button>
                }
                <button class="btn btn-ghost foot-del" [disabled]="selectedCount() === 0"
                        [title]="store.t('import.deleteSelectedHint')" (click)="deleteSelected()">
                  <app-icon name="trash" [size]="14" /> {{ store.t('import.deleteSelected') }}
                </button>
                <button class="btn btn-ghost" [disabled]="rowCount() === 0"
                        [title]="store.t('import.clearPreviewHint')" (click)="store.clearImportPreview()">
                  <app-icon name="x" [size]="14" /> {{ store.t('import.clearPreview') }}
                </button>
                <button class="btn btn-primary" [disabled]="selectedCount() === 0 || !store.importAccountId()"
                        [title]="store.importAccountId() ? '' : store.t('import.accountRequired')"
                        (click)="commit()">{{ store.t('import.importSelected', { count: selectedCount() }) }}</button>
              </div>
              @if (!store.importAccountId()) {
                <span class="acct-need">{{ store.t('import.accountRequired') }}</span>
              }
            </div>
          }
        </section>
      </div>
    </div>
  `,
  styles: [`
    .view { display: flex; flex-direction: column; height: 100%; }
    .head { padding: 24px 24px 16px; }
    .cols { flex: 1; min-height: 0; display: grid; grid-template-columns: 1fr 1fr; gap: 24px; padding: 4px 24px 24px; overflow-y: auto; }
    .col-kicker { margin-bottom: 12px; }
    .paste { height: 300px; resize: vertical; font-family: var(--font-mono); font-size: 13px; line-height: 1.5; }
    .buttons { display: flex; gap: 10px; margin-top: 14px; }
    .acct-field { display: block; margin-bottom: 12px; }
    .acct-label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    .acct-hint { display: block; font-size: 11px; color: var(--muted-strong); margin-top: 6px; }
    .tag-main { background: color-mix(in srgb, var(--color-accent) 14%, transparent); color: var(--color-accent); }
    .acct-row { display: flex; align-items: center; gap: 8px; }
    .acct-bank { display: block; margin: 6px 0; }
    .acct-select { max-width: 280px; }
    .acct-del { padding: 6px 12px; font-size: 12px; color: var(--muted); }
    .acct-del:not(:disabled):hover { color: var(--color-danger); }
    .acct-del:disabled { opacity: 0.4; cursor: not-allowed; }
    .acct-add { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
    .acct-new { max-width: 210px; }
    .file-import { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin-bottom: 12px; }
    .file-label { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--muted); }
    .file-error { color: var(--color-danger); font-size: 12px; }
    .file-info { color: var(--color-income); font-size: 12px; }
    .skip-dups { display: flex; align-items: center; gap: 8px; margin-top: 12px; font-size: 13px; cursor: pointer; }
    .skip-dups input { accent-color: var(--color-accent); width: 16px; height: 16px; }
    .parse-info { margin: 10px 0 0; font-size: 13px; color: var(--color-income); }
    .gap-info { margin: 8px 0 0; font-size: 13px; color: var(--color-amber); display: flex; gap: 6px; align-items: flex-start; }
    .help { color: var(--muted); font-size: 12px; margin-top: 12px; }
    .empty-box {
      border: 1px dashed var(--color-divider); padding: 40px 24px; text-align: center;
      color: var(--muted); font-family: var(--font-mono); font-size: 13px; line-height: 1.6;
    }
    .filters { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 12px; }
    .filter { flex: 1 1 180px; min-width: 0; }
    .filter-seg { flex: 0 0 auto; }
    .filter-seg .seg-opt { font-size: 11px; padding: 7px 10px; }
    .filter-empty { padding: 24px; text-align: center; color: var(--muted); font-family: var(--font-mono); font-size: 12px; }
    .table { border: 1px solid var(--color-divider); }
    .thead, .cells { display: grid; grid-template-columns: 20px 1fr 92px 96px 22px; gap: 10px; align-items: center; }
    .sel-box { width: 15px; height: 15px; margin: 0; cursor: pointer; accent-color: var(--color-accent); }
    .sel-box:disabled { cursor: not-allowed; }
    .thead { padding: 10px; font-family: var(--font-mono); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--muted); border-bottom: 2px solid var(--color-divider); }
    .sort-h {
      display: inline-flex; align-items: center; gap: 4px; padding: 0; min-width: 0;
      background: transparent; border: 0; cursor: pointer;
      font: inherit; letter-spacing: inherit; text-transform: inherit; color: inherit; text-align: left;
    }
    .sort-h:hover { color: var(--color-text); }
    .sort-h.active { color: var(--color-text); }
    .sort-h-end { justify-self: end; text-align: right; }
    .sort-caret { font-size: 9px; opacity: 0.7; }
    .trow { padding: 10px; }
    /* Rows a saved task already covers get an amber edge so they read as flagged at a glance. */
    .trow.dup { border-left: 2px solid var(--color-amber); padding-left: 8px; }
    .t-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .row-del { width: 20px; height: 20px; }
    .t-date { font-family: var(--font-mono); font-size: 12px; color: var(--muted); }
    .t-amount { font-family: var(--font-mono); font-size: 13px; font-weight: 700; text-align: right; }
    .row-cats { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .row-note { margin-top: 6px; font-size: 12px; line-height: 1.4; color: var(--muted); white-space: pre-wrap; }
    .cat-edit {
      border: 1px dashed var(--color-divider); background: transparent; color: var(--muted);
      font-size: 11px; padding: 3px 8px; cursor: pointer;
    }
    .cat-edit:hover { color: var(--color-text); }
    .suggested { display: inline-flex; align-items: center; gap: 4px; font-family: var(--font-mono); font-size: 11px; color: var(--color-amber); cursor: help; }
    .saved { display: inline-flex; align-items: center; gap: 4px; font-family: var(--font-mono); font-size: 11px; color: var(--color-accent); }
    /* The action group wraps to its own line rather than squeezing the count onto two. */
    .foot { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px; margin-top: 16px; }
    .acct-select.missing { border-color: var(--color-amber); }
    .acct-need { flex-basis: 100%; text-align: right; font-size: 12px; color: var(--color-amber); }
    .foot-actions { display: flex; align-items: center; gap: 8px; margin-left: auto; }
    .foot-del:not(:disabled):hover { color: var(--color-danger); }
    .hidden-sel { flex-basis: 100%; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 13px; color: var(--color-amber); }
    .link-btn { background: none; border: 0; padding: 0; color: var(--color-accent-400); font: inherit; cursor: pointer; text-decoration: underline; }
    .ready { font-family: var(--font-mono); font-size: 13px; color: var(--muted); white-space: nowrap; }

    /* ---- voice control ---- */
    .voice-dock.stuck {
      position: sticky; top: 0; z-index: 2; background: var(--color-bg);
      padding-top: 8px; margin-top: -8px;
      /* Covers the strip above it too, so rows scrolling underneath never peek out. */
      box-shadow: 0 -16px 0 var(--color-bg);
    }
    /* Leave room for the sticky dock when the highlighted row is scrolled into view. */
    .trow { scroll-margin-top: 140px; }
    .voice-bar { display: flex; align-items: center; flex-wrap: wrap; gap: 10px; margin-bottom: 10px; }
    .voice-bar .btn { display: inline-flex; align-items: center; gap: 6px; }
    .voice-lang .seg-opt { font-size: 11px; padding: 7px 10px; }
    .voice-status {
      display: inline-flex; align-items: center; gap: 6px; font-family: var(--font-mono); font-size: 11px;
      text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted);
    }
    .voice-dot { width: 8px; height: 8px; background: var(--muted-strong); }
    .voice-status.live { color: var(--color-accent); }
    .voice-status.live .voice-dot { background: var(--color-accent); animation: omBlink 1.1s ease-in-out infinite; }
    .voice-help-btn { margin-left: auto; }
    .voice-strip {
      border: 1px solid color-mix(in srgb, var(--color-accent) 45%, transparent); background: var(--accent-fill);
      padding: 8px 12px; margin-bottom: 12px; font-size: 13px; line-height: 1.5;
    }
    .voice-strip.warn {
      color: var(--color-amber); border-color: color-mix(in srgb, var(--color-amber) 40%, transparent);
      background: color-mix(in srgb, var(--color-amber) 12%, transparent);
    }
    .voice-heard { font-family: var(--font-mono); font-size: 12px; color: var(--muted); word-break: break-word; }
    .voice-result { font-weight: 600; word-break: break-word; }
    .voice-result.warn { color: var(--color-amber); }
    .voice-help {
      margin: 0 0 12px; padding: 10px 12px 10px 28px; border: 1px dashed var(--color-divider);
      font-size: 12px; line-height: 1.7; color: var(--muted);
    }
    .trow.cur {
      background: var(--accent-fill);
      box-shadow: inset 3px 0 0 var(--color-accent), inset 0 0 0 1px color-mix(in srgb, var(--color-accent) 55%, transparent);
    }
    .row-num {
      display: inline-block; min-width: 22px; margin-right: 6px; padding: 0 4px; text-align: center;
      font-family: var(--font-mono); font-size: 11px; color: var(--color-accent);
      border: 1px solid color-mix(in srgb, var(--color-accent) 45%, transparent);
    }

    @media (max-width: 760px) {
      .head { padding: 16px 16px 12px; }
      /* Paste and preview panels stack vertically on narrow screens. */
      .cols { grid-template-columns: 1fr; gap: 20px; padding: 4px 16px 24px; }
      .acct-select, .acct-new { max-width: none; }
      /* Let the subcategory filter drop below the title box rather than squeeze it. */
      .filter { flex-basis: 100%; }
      .buttons { flex-wrap: wrap; }
      .foot { flex-wrap: wrap; gap: 10px; }
      .foot-actions { flex: 1 1 100%; flex-wrap: wrap; }
      .foot .btn { flex: 1 1 auto; justify-content: center; }
    }
    @media (max-width: 420px) {
      /* Tighten fixed columns so the title keeps usable width on the smallest screens. */
      .thead, .cells { grid-template-columns: 16px 1fr 66px 74px 20px; gap: 6px; }
      .t-date, .t-amount { font-size: 11px; }
    }
  `],
})
export class ImportViewComponent {
  store = inject(TaskStore);
  private router = inject(Router);
  readonly voice = inject(ImportVoiceController);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly showVoiceHelp = signal(false);
  readonly voiceHelpKeys: TranslationKey[] = [
    'import.voice.help.category', 'import.voice.help.dialog', 'import.voice.help.also', 'import.voice.help.move', 'import.voice.help.select',
    'import.voice.help.scroll', 'import.voice.help.remove', 'import.voice.help.remember', 'import.voice.help.all', 'import.voice.help.split',
    'import.voice.help.note', 'import.voice.help.undo', 'import.voice.help.import', 'import.voice.help.stop',
  ];

  constructor() {
    // The controller outlives this view (the dialogs share it), so leaving the page turns voice off.
    inject(DestroyRef).onDestroy(() => this.voice.stop());
    // Voice works on the rows as shown — sorted and filtered — and imports like the button does.
    this.voice.setup(() => this.filteredRows(), async () => {
      const n = this.selectedCount();
      await this.commit(true);
      return n;
    });
    // Keep the highlighted row in view as voice moves through a long statement.
    effect(() => {
      const key = this.voice.currentKey();
      if (key == null) return;
      setTimeout(() => {
        this.host.nativeElement.querySelector(`[data-key="${key}"]`)
          ?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
    });
  }

  readonly fileError = signal<string | null>(null);

  readonly sortCol = signal<'title' | 'date' | 'amount' | null>(null);
  readonly sortDir = signal<'asc' | 'desc'>('asc');

  readonly titleFilter = signal('');

  readonly subFilterOptions = [
    { value: 'any', label: 'import.filterSubAny' },
    { value: 'has', label: 'import.filterSubHas' },
    { value: 'none', label: 'import.filterSubNone' },
  ] as const;
  readonly subFilter = signal<SubFilter>('any');

  readonly dupFilterOptions = [
    { value: 'any', label: 'import.filterDupAny' },
    { value: 'only', label: 'import.filterDupOnly' },
    { value: 'none', label: 'import.filterDupNone' },
  ] as const;
  readonly dupFilter = signal<DupFilter>('any');

  readonly sortedRows = computed<ImportRow[]>(() => {
    const rows = this.store.importRows() ?? [];
    const col = this.sortCol();
    if (!col) return rows;
    const dir = this.sortDir() === 'asc' ? 1 : -1;
    return [...rows].sort((a, b) => {
      if (col === 'title') {
        return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) * dir;
      }
      if (col === 'date') {
        return this.nullCmp(a.date, b.date, dir, (x, y) => x.localeCompare(y));
      }
      return this.nullCmp(a.amount, b.amount, dir, (x, y) => x - y);
    });
  });

  // Preview rows narrowed by the title text, the has/no-subcategory filter and the duplicate filter.
  /**
   * Selected rows the filters hide. Import and Delete act on the whole selection, so say when part
   * of it is out of sight (e.g. "Import 1 selected" over a list showing no rows).
   */
  readonly hiddenSelectedCount = computed(() => {
    const sel = this.store.importSelected();
    const shown = new Set(this.filteredRows().map((r) => r.key));
    return (this.store.importRows() ?? []).filter((r) => r.ok && sel.has(r.key) && !shown.has(r.key)).length;
  });
  /** Clear every filter so all rows, the selected ones included, are shown. */
  showAllRows(): void {
    this.titleFilter.set('');
    this.subFilter.set('any');
    this.dupFilter.set('any');
  }

  readonly filteredRows = computed<ImportRow[]>(() => {
    const q = this.titleFilter().trim().toLowerCase();
    const sub = this.subFilter();
    const dup = this.dupFilter();
    let rows = this.sortedRows();
    if (q) rows = rows.filter((r) => r.title.toLowerCase().includes(q));
    if (sub !== 'any') rows = rows.filter((r) => (r.catIds.length > 0) === (sub === 'has'));
    if (dup !== 'any') {
      const dups = this.store.importDuplicates();
      rows = rows.filter((r) => dups.has(r.key) === (dup === 'only'));
    }
    return rows;
  });

  // True when rows were parsed but every one of them is hidden by the active filters.
  readonly filterHidesEverything = computed(() =>
    this.sortedRows().length > 0 && this.filteredRows().length === 0);

  // Compares two values, keeping empty (null) values last regardless of sort direction.
  private nullCmp<T>(a: T | null, b: T | null, dir: number, cmp: (x: T, y: T) => number): number {
    if (a == null && b == null) return 0;
    if (a == null) return 1;
    if (b == null) return -1;
    return cmp(a, b) * dir;
  }

  toggleSort(col: 'title' | 'date' | 'amount'): void {
    if (this.sortCol() === col) {
      this.sortDir.set(this.sortDir() === 'asc' ? 'desc' : 'asc');
    } else {
      this.sortCol.set(col);
      this.sortDir.set('asc');
    }
  }

  sortCaret(col: 'title' | 'date' | 'amount'): string {
    if (this.sortCol() !== col) return '';
    return this.sortDir() === 'asc' ? '▲' : '▼';
  }

  readonly selectedAccount = computed<BankAccount | null>(() =>
    this.store.bankAccounts().find((a) => a.id === this.store.importAccountId()) ?? null);
  selectAccount(e: Event): string | null { return (e.target as HTMLSelectElement).value || null; }

  /**
   * Import the selection. Rows a saved task already covers would come in twice, so ask first —
   * unless voice already asked (its own yes/no question names the duplicates).
   */
  async commit(confirmed = false): Promise<void> {
    const dups = this.store.importSelectedDuplicates();
    if (dups > 0 && !confirmed) {
      this.store.confirmImportDuplicates(dups, () => this.commit(true));
      return;
    }
    const done = await this.store.commitImport();
    // Only leave the import view once nothing is left; otherwise stay to finish the rest.
    if (done) void this.router.navigate(['/tasks']);
  }

  readonly fileInfo = signal<string | null>(null);
  readonly parseInfo = signal<string | null>(null);
  readonly gapInfo = signal<string | null>(null);
  /** Preview as one line per text (merchant) instead of one per row. */
  readonly grouped = signal(false);

  /** A group's "Show rows": back to the rows, filtered to that text. */
  showGroupRows(text: string): void {
    this.titleFilter.set(text);
    this.grouped.set(false);
  }
  private readonly previewEl = viewChild<ElementRef<HTMLElement>>('preview');
  // Clearing the text box (Clear, or everything imported) drops the messages about it.
  private readonly clearInfo = effect(() => {
    if (!this.store.importText().trim()) { this.fileError.set(null); this.fileInfo.set(null); this.parseInfo.set(null); this.gapInfo.set(null); }
  });

  /** Parse, say what came of it, and bring the preview rows into view (they sit below on a phone). */
  /** Why Parse is off, or what parsing again does. */
  parseHint(): string {
    if (!this.store.importText().trim()) return this.store.t('import.parseHintEmpty');
    if (!this.store.importRows()) return '';
    return this.store.t(this.store.parseWouldChange() ? 'import.parseHintAgain' : 'import.parseHintSame');
  }

  async parse(): Promise<void> {
    // Where the account stood before this file — read first, the parse doesn't change it.
    const upTo = this.store.importedUpTo();
    const { rows, skipped } = await this.store.parseImport();
    const t = (k: TranslationKey, p: Record<string, number | string>) => this.store.t(k, p);
    const cov = rowsCoverage(this.store.importRows() ?? []);
    const span = cov ? ' ' + t('import.covers', { from: cov.from, to: cov.to }) : '';
    this.parseInfo.set((rows === 0 && skipped > 0 ? t('import.allExist', { skipped })
      : skipped > 0 ? t('import.parsedSkipped', { count: rows, skipped })
      : t('import.parsed', { count: rows })) + span);
    const gap = importGap(upTo, this.store.importRows() ?? []);
    this.gapInfo.set(gap ? t('import.gap', { from: gap.from, to: gap.to, last: upTo! }) : null);
    if (rows > 0) setTimeout(() => this.previewEl()?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  /** A file's rows went into the text box: say so, and parse straight away unless a preview is open. */
  private fileRead(name: string, count: number): void {
    // With no preview open it is parsed right away; an open preview is kept until Parse again.
    const open = this.store.importRows() !== null;
    this.fileInfo.set(this.store.t(open ? 'import.fileReadAdded' : 'import.fileRead', { count, name }));
    if (!open) void this.parse();
  }

  async onFile(e: Event): Promise<void> {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    this.fileError.set(null);
    this.fileInfo.set(null);
    if (!file) return;
    try {
      // The bank is read off the file's header row — each one needs its own decoding.
      const bytes = await file.arrayBuffer();
      if (isPdf(bytes)) {
        await this.onPdf(file.name, bytes);
        return;
      }
      const type = detectBankFileType(bytes);
      if (type === null) {
        this.fileError.set(this.store.t('import.fileUnknownFormat', { name: file.name }));
        return;
      }
      const rows = parseBankFile(type, decodeBankFile(type, bytes));
      if (rows.length === 0) {
        this.fileError.set(this.store.t('import.fileNoRows', { name: file.name }));
      } else this.addFileRows(type, file.name, rows);
    } catch {
      this.fileError.set(this.store.t('import.fileReadError', { name: file.name }));
    } finally {
      input.value = ''; // let the same file be re-selected
    }
  }

  /** SEB's PDF statement or OKQ8's PDF invoice; any other PDF (or a scanned one, with no text) is refused. */
  private async onPdf(name: string, bytes: ArrayBuffer): Promise<void> {
    const lines = await pdfTextLines(bytes);
    const bank: BankFileType | null = isSebPdfText(lines) ? 'SEB' : isOkq8PdfText(lines) ? 'OKQ8' : null;
    if (bank === null) {
      this.fileError.set(this.store.t('import.filePdfUnknown', { name }));
      return;
    }
    const rows = bank === 'SEB' ? parseSebPdfLines(lines) : parseOkq8PdfLines(lines);
    if (rows === null) this.fileError.set(this.store.t('import.filePdfMismatch', { name }));
    else if (rows.length === 0) this.fileError.set(this.store.t('import.fileNoRows', { name }));
    else this.addFileRows(bank, name, rows);
  }

  /** Puts a bank file's rows in the text box; the bank decides which account they can go to. */
  private addFileRows(bank: BankFileType, name: string, rows: string[]): void {
    if (!this.store.startBankFile(bank)) {
      this.fileError.set(this.store.t('import.fileOtherBank', { name, bank, current: this.store.importBank()! }));
      return;
    }
    this.store.appendImportRows(rows);
    this.fileRead(name, rows.length);
  }

  selectValueStr(e: Event): string { return (e.target as HTMLSelectElement).value; }
  checked(e: Event): boolean { return (e.target as HTMLInputElement).checked; }
  value(e: Event): string { return (e.target as HTMLTextAreaElement).value; }
  isSelected(r: ImportRow): boolean { return this.store.importSelected().has(r.key); }
  isDuplicate(r: ImportRow): boolean { return this.store.importDuplicates().has(r.key); }
  isRepeated(r: ImportRow): boolean { return this.store.importRepeats().has(r.key); }
  dupCount = computed(() => this.store.importDuplicates().size);
  amountLabel(r: ImportRow): string { return r.amount != null ? fmtMoney(r.amount) : this.store.t('import.amountNone'); }
  amountColor(r: ImportRow): string {
    return r.amount == null ? 'var(--muted-strong)' : r.amount >= 0 ? 'var(--color-income)' : 'var(--color-danger)';
  }
  isDefault(r: ImportRow): boolean {
    return bestRule(this.store.titleDefaults(), r.title, r.amount) !== null;
  }
  rowCount = computed(() => (this.store.importRows() ?? []).length);
  okCount = computed(() => (this.store.importRows() ?? []).filter((r) => r.ok).length);
  selectedCount = computed(() =>
    (this.store.importRows() ?? []).filter((r) => r.ok && this.store.importSelected().has(r.key)).length);

  // Drops the whole selection — including rows the filters currently hide — the same set
  // "Import selected" would act on. Asks first: a big selection is easy to wipe by mistake.
  // "Accept suggestions" acts on the selected suggested rows, or on all of them when none is selected.
  acceptKeys = computed(() => {
    const sugg = (this.store.importRows() ?? []).filter((r) => r.origin === 'suggested');
    const sel = this.store.importSelected();
    const picked = sugg.filter((r) => sel.has(r.key));
    return (picked.length ? picked : sugg).map((r) => r.key);
  });
  /** Texts nothing could categorise, which Claude can be asked about. */
  claudeCount = computed(() => textsForClaude(this.store.importRows() ?? []).length);
  suggestionHint(s: NonNullable<ImportRow['suggestion']>): string {
    return 'merchant' in s ? this.store.t('import.suggestedClaudeHint', { merchant: s.merchant })
      : this.store.t('import.suggestedHint', { count: s.count, example: s.example });
  }
  acceptSuggestions(): void {
    void this.store.acceptSuggestions(this.acceptKeys());
  }

  deleteSelected(): void {
    this.store.confirmRemoveImportRows(this.store.importSelected());
  }

  // Importable rows currently shown under the filters — what select-all acts on. Rows a saved
  // task already covers are left out, unless nothing else is shown (e.g. the Duplicates filter).
  private visibleOkRows = computed<ImportRow[]>(() => {
    const ok = this.filteredRows().filter((r) => r.ok);
    const dups = this.store.importDuplicates();
    const fresh = ok.filter((r) => !dups.has(r.key));
    return fresh.length ? fresh : ok;
  });
  visibleOkCount = computed(() => this.visibleOkRows().length);
  private visibleSelectedCount = computed(() => {
    const sel = this.store.importSelected();
    return this.visibleOkRows().filter((r) => sel.has(r.key)).length;
  });
  // Header checkbox: ticked when every shown importable row is picked, dashed when only some are.
  allVisibleSelected = computed(() => this.visibleOkCount() > 0 && this.visibleSelectedCount() === this.visibleOkCount());
  someVisibleSelected = computed(() => this.visibleSelectedCount() > 0 && this.visibleSelectedCount() < this.visibleOkCount());

  // Select-all toggles only the rows currently shown by the filter, leaving hidden rows untouched.
  setAllVisibleSelected(on: boolean): void {
    this.store.setImportSelected(this.visibleOkRows().map((r) => r.key), on);
  }
}
