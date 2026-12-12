import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { TaskStore } from '../../core/task.store';
import { ApiService } from '../../core/api.service';
import { IconComponent } from '../../shared/icon.component';
import { Backup } from '../../models';

/**
 * The database backups the server makes every day: list them, back up now, download one for
 * safekeeping elsewhere, or restore one (the server backs up the current state first).
 */
@Component({
  selector: 'app-backups-view',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconComponent],
  template: `
    <div class="view om-scroll">
      <header class="head">
        <h1 class="view-title">{{ store.t('backups.title') }}</h1>
        <div class="view-sub">{{ store.t('backups.sub') }}</div>
      </header>

      <section class="block">
        <div class="bar">
          <button class="btn" [disabled]="busy()" (click)="backUpNow()">
            <app-icon name="plus" [size]="14" /> {{ store.t('backups.now') }}
          </button>
          <span class="count">{{ store.t('backups.count', { count: backups().length }) }}</span>
        </div>
        @if (message(); as m) { <p class="msg" [class.warn]="m.warn">{{ m.text }}</p> }

        @if (loaded() && backups().length === 0) {
          <p class="empty">{{ store.t('backups.none') }}</p>
        }
        @for (b of backups(); track b.name; let first = $first) {
          <div class="row rule-1">
            <div class="when">
              <span class="date">{{ when(b) }}</span>
              @if (first) { <span class="tag tag-main">{{ store.t('backups.latest') }}</span> }
              <span class="size">{{ size(b.size) }}</span>
            </div>
            <button class="btn btn-ghost" [disabled]="busy()" (click)="download(b)">{{ store.t('backups.download') }}</button>
            <button class="btn btn-ghost danger" [disabled]="busy()" (click)="restore(b)">{{ store.t('backups.restore') }}</button>
          </div>
        }
        <p class="note">{{ store.t('backups.note') }}</p>
      </section>
    </div>
  `,
  styles: [`
    .view { height: 100%; overflow-y: auto; }
    .head { padding: 24px 24px 16px; }
    .block { padding: 8px 24px 24px; max-width: 760px; }
    .bar { display: flex; align-items: center; gap: 12px; margin-bottom: 16px; flex-wrap: wrap; }
    .bar .btn { display: inline-flex; align-items: center; gap: 6px; }
    .count, .size { font-family: var(--font-mono); font-size: 11px; color: var(--muted); }
    .msg { font-size: 13px; color: var(--color-income); margin: 0 0 12px; }
    .msg.warn { color: var(--color-danger); }
    .empty { color: var(--muted); font-family: var(--font-mono); font-size: 13px; }
    .row { display: flex; align-items: center; gap: 8px; padding: 10px 0; flex-wrap: wrap; }
    .when { flex: 1; display: flex; align-items: center; gap: 10px; min-width: 220px; }
    .date { font-family: var(--font-mono); font-size: 14px; }
    .danger { color: var(--color-danger); }
    .note { margin-top: 20px; font-size: 12px; color: var(--muted); max-width: 70ch; }
    @media (max-width: 760px) { .head { padding: 16px 16px 12px; } .block { padding: 8px 16px 16px; } }
  `],
})
export class BackupsViewComponent implements OnInit {
  store = inject(TaskStore);
  private api = inject(ApiService);

  readonly backups = signal<Backup[]>([]);
  readonly loaded = signal(false);
  readonly busy = signal(false);
  readonly message = signal<{ text: string; warn: boolean } | null>(null);

  ngOnInit(): void { void this.refresh(); }

  private async refresh(): Promise<void> {
    try {
      this.backups.set(await firstValueFrom(this.api.getBackups()));
    } catch {
      this.say('backups.loadFailed', {}, true);
    } finally {
      this.loaded.set(true);
    }
  }

  async backUpNow(): Promise<void> {
    await this.run(async () => {
      const b = await firstValueFrom(this.api.createBackup());
      await this.refresh();
      this.say('backups.made', { when: this.when(b) });
    }, 'backups.makeFailed');
  }

  async download(b: Backup): Promise<void> {
    await this.run(async () => {
      const blob = await firstValueFrom(this.api.downloadBackup(b.name));
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = b.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }, 'backups.downloadFailed');
  }

  restore(b: Backup): void {
    this.message.set(null);
    this.store.confirmRestoreBackup(this.when(b), () => this.run(async () => {
      const r = await firstValueFrom(this.api.restoreBackup(b.name));
      // Everything may have changed: reload all data the app holds.
      await this.store.loadAll();
      await this.refresh();
      const safety = this.backups().find((x) => x.name === r.safetyBackup);
      this.say('backups.restored', { when: this.when(b), safety: safety ? this.when(safety) : r.safetyBackup });
    }, 'backups.restoreFailed'));
  }

  /** "2026-12-12 14:36" from the backup's local timestamp. */
  when(b: Backup): string { return b.taken.slice(0, 16).replace('T', ' '); }

  size(bytes: number): string {
    return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;
  }

  private async run(work: () => Promise<void>, failKey: Parameters<TaskStore['t']>[0]): Promise<void> {
    if (this.busy()) return;
    this.busy.set(true);
    this.message.set(null);
    try {
      await work();
    } catch {
      this.say(failKey, {}, true);
    } finally {
      this.busy.set(false);
    }
  }

  private say(key: Parameters<TaskStore['t']>[0], params: Record<string, string | number>, warn = false): void {
    this.message.set({ text: this.store.t(key, params), warn });
  }
}
