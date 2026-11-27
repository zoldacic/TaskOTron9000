import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { CourtStore } from '../core/court.store';
import { I18nService } from '../core/i18n/i18n.service';
import { TranslationKey } from '../core/i18n/en';
import { GameSettings } from '../core/models';

interface Stepper {
  key: keyof GameSettings;
  label: TranslationKey;
  min: number;
  max: number;
  step: number;
  unit: boolean;
}

@Component({
  selector: 'app-setup',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="panel">
      <h1>{{ i18n.t('setup.title') }}</h1>

      @if (!store.roster().length) {
        <p class="muted">{{ i18n.t('setup.noTeam') }}</p>
        <button class="primary" type="button" (click)="store.tab.set('team')">{{ i18n.t('setup.goTeam') }}</button>
      } @else {
        <label class="field">
          <span>{{ i18n.t('setup.opponent') }}</span>
          <input #opp [value]="opponent()" (input)="opponent.set(opp.value)" maxlength="40" />
        </label>

        <div class="steppers">
          @for (s of steppers; track s.key) {
            <div class="stepper">
              <span class="stepper-label">{{ i18n.t(s.label) }}</span>
              <div class="stepper-row">
                <button type="button" class="icon-btn round" (click)="bump(s, -1)" [disabled]="settings()[s.key] <= s.min"
                  [attr.aria-label]="i18n.t('setup.decrease', { label: i18n.t(s.label) })">−</button>
                <output>
                  @if (s.key === 'subEveryMinutes' && settings()[s.key] === 0) {
                    {{ i18n.t('setup.subOff') }}
                  } @else if (s.unit) {
                    {{ i18n.t('setup.minutes', { n: settings()[s.key] }) }}
                  } @else {
                    {{ settings()[s.key] }}
                  }
                </output>
                <button type="button" class="icon-btn round" (click)="bump(s, 1)" [disabled]="settings()[s.key] >= s.max"
                  [attr.aria-label]="i18n.t('setup.increase', { label: i18n.t(s.label) })">+</button>
              </div>
            </div>
          }
        </div>

        <div class="section-head">
          <h2>{{ i18n.t('setup.whoIsHere') }}</h2>
          <button class="ghost small" type="button" (click)="selectAll()">{{ i18n.t('setup.allHere') }}</button>
        </div>
        <p class="muted">{{ i18n.t('setup.present', { count: present().length, total: store.roster().length }) }}</p>

        <ul class="checklist">
          @for (p of store.roster(); track p.id) {
            <li>
              <label [class.checked]="present().includes(p.id)">
                <input type="checkbox" [checked]="present().includes(p.id)" (change)="toggle(p.id)" />
                <span class="jersey">{{ p.number || '–' }}</span>
                <span class="name">{{ p.name }}</span>
              </label>
            </li>
          }
        </ul>

        @if (tooFew()) {
          <p class="warn">{{ i18n.t('setup.tooFew', { n: settings().onCourt }) }}</p>
        }
        <p class="muted small-text">{{ i18n.t('setup.startersHint') }}</p>
        <button class="primary big block sticky-cta" type="button" [disabled]="tooFew()" (click)="start()">
          {{ i18n.t('setup.start') }}
        </button>
      }
    </section>
  `,
})
export class SetupComponent {
  readonly store = inject(CourtStore);
  readonly i18n = inject(I18nService);

  readonly settings = signal<GameSettings>({ ...this.store.settings() });
  readonly present = signal<string[]>(this.store.roster().map(p => p.id));
  readonly opponent = signal('');
  readonly tooFew = computed(() => this.present().length < this.settings().onCourt);

  readonly steppers: Stepper[] = [
    { key: 'periods', label: 'setup.periods', min: 1, max: 8, step: 1, unit: false },
    { key: 'periodMinutes', label: 'setup.periodMinutes', min: 1, max: 30, step: 1, unit: true },
    { key: 'onCourt', label: 'setup.onCourt', min: 1, max: 5, step: 1, unit: false },
    { key: 'subEveryMinutes', label: 'setup.subEvery', min: 0, max: 20, step: 1, unit: true },
  ];

  bump(s: Stepper, dir: 1 | -1): void {
    this.settings.update(cur => {
      const v = Math.min(s.max, Math.max(s.min, cur[s.key] + dir * s.step));
      return { ...cur, [s.key]: v };
    });
  }

  toggle(id: string): void {
    this.present.update(p => (p.includes(id) ? p.filter(x => x !== id) : [...p, id]));
  }

  selectAll(): void {
    this.present.set(this.store.roster().map(p => p.id));
  }

  start(): void {
    if (this.tooFew()) return;
    // Keep roster order regardless of tick order.
    const ids = this.store.roster().map(p => p.id).filter(id => this.present().includes(id));
    this.store.newGame(ids, this.settings(), this.opponent());
  }
}
