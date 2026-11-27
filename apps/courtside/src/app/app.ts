import { ChangeDetectionStrategy, Component, computed, effect, inject } from '@angular/core';
import { CourtStore, Tab } from './core/court.store';
import { I18nService } from './core/i18n/i18n.service';
import { TranslationKey } from './core/i18n/en';
import { TeamComponent } from './features/team.component';
import { SetupComponent } from './features/setup.component';
import { LiveComponent } from './features/live.component';
import { SummaryComponent } from './features/summary.component';
import { HistoryComponent } from './features/history.component';
import { DialogService } from './core/dialog.service';

@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TeamComponent, SetupComponent, LiveComponent, SummaryComponent, HistoryComponent],
  template: `
    <header class="topbar">
      <div class="brand">
        <img src="favicon.svg" alt="" width="28" height="28" />
        <span>{{ i18n.t('app.name') }}</span>
      </div>
      <button class="ghost small" type="button" (click)="i18n.setLang(i18n.lang() === 'en' ? 'sv' : 'en')">
        {{ i18n.t('lang.switch') }}
      </button>
    </header>

    <main class="content">
      @switch (store.tab()) {
        @case ('game') {
          @let g = store.game();
          @if (!g) {
            <app-setup />
          } @else if (g.status === 'finished') {
            <app-summary [game]="g" mode="justFinished" />
          } @else {
            <app-live />
          }
        }
        @case ('team') {
          <app-team />
        }
        @case ('history') {
          <app-history />
        }
      }
    </main>

    @if (dialog.current(); as d) {
      <div class="scrim" (click)="dialog.close(false)"></div>
      <div class="dialog" role="alertdialog" aria-modal="true" aria-labelledby="dlg-msg">
        <p id="dlg-msg">{{ d.message }}</p>
        <div class="dialog-actions">
          @if (d.cancelLabel) {
            <button class="ghost" type="button" (click)="dialog.close(false)">{{ d.cancelLabel }}</button>
          }
          <button type="button" [class.primary]="!d.danger" [class.danger-solid]="d.danger" (click)="dialog.close(true)" autofocus>{{ d.confirmLabel }}</button>
        </div>
      </div>
    }

    <nav class="tabbar" [attr.aria-label]="i18n.t('app.name')">
      @for (t of tabs; track t.id) {
        <button type="button" [class.active]="store.tab() === t.id" [attr.aria-current]="store.tab() === t.id ? 'page' : null"
          (click)="store.tab.set(t.id)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="t.icon" /></svg>
          <span>{{ i18n.t(t.label) }}</span>
          @if (t.id === 'game' && store.subDue() && store.tab() !== 'game') {
            <span class="dot" aria-hidden="true"></span>
          }
        </button>
      }
    </nav>
  `,
})
export class App {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);
  readonly dialog = inject(DialogService);

  /** Which screen is showing; jump to the top whenever it changes. */
  private readonly screen = computed(() => {
    const g = this.store.game();
    const gameScreen = !g ? 'setup' : g.status === 'finished' ? 'summary' : 'live';
    return `${this.store.tab()}:${gameScreen}:${this.store.viewingId() ?? ''}`;
  });

  constructor() {
    this.i18n.setLang(this.i18n.lang());
    effect(() => {
      this.screen();
      window.scrollTo({ top: 0 });
    });
  }

  readonly tabs: { id: Tab; label: TranslationKey; icon: string }[] = [
    { id: 'game', label: 'tab.game', icon: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Zm0 4v5l3 2' },
    { id: 'team', label: 'tab.team', icon: 'M16 20v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 10a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm13 10v-2a4 4 0 0 0-3-3.9M16 2.1a4 4 0 0 1 0 7.8' },
    { id: 'history', label: 'tab.history', icon: 'M4 20V10m6 10V4m6 16v-7m6 7H2' },
  ];
}
