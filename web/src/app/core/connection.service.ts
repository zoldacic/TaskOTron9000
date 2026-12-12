import { Injectable, inject, signal } from '@angular/core';
import { SwUpdate, VersionReadyEvent } from '@angular/service-worker';
import { filter } from 'rxjs';
import { API_BASE } from './api-base';

/** How often to check that the PC answers, and how long to wait for it. */
const CHECK_EVERY_MS = 30_000;
const CHECK_TIMEOUT_MS = 4_000;
const UPDATE_CHECK_EVERY_MS = 30 * 60_000;

/**
 * Whether the PC running TASK-O-TRON can be reached, and whether a new version of the app is
 * waiting. Offline, the service worker serves the app and the last-seen data from the phone's
 * cache (read-only); this drives the notice that says so, and reloads live data on reconnect.
 */
@Injectable({ providedIn: 'root' })
export class ConnectionService {
  private swUpdate = inject(SwUpdate);
  private onReconnect: (() => void | Promise<void>) | null = null;
  private started = false;

  readonly offline = signal(false);
  readonly updateReady = signal(false);

  start(onReconnect: () => void | Promise<void>): void {
    if (this.started) return;
    this.started = true;
    this.onReconnect = onReconnect;
    window.addEventListener('online', () => void this.check());
    window.addEventListener('offline', () => this.offline.set(true));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      void this.check();
      this.checkForUpdate();
    });
    setInterval(() => void this.check(), CHECK_EVERY_MS);
    void this.check();

    if (this.swUpdate.isEnabled) {
      this.swUpdate.versionUpdates
        .pipe(filter((e): e is VersionReadyEvent => e.type === 'VERSION_READY'))
        .subscribe(() => this.updateReady.set(true));
      setInterval(() => this.checkForUpdate(), UPDATE_CHECK_EVERY_MS);
    }
  }

  /** Ask the PC directly (never the cache) whether it answers. */
  async check(): Promise<void> {
    const wasOffline = this.offline();
    let ok = false;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), CHECK_TIMEOUT_MS);
    try {
      const res = await fetch(`${API_BASE}/healthz?ngsw-bypass=true`, { cache: 'no-store', signal: abort.signal });
      ok = res.ok;
    } catch {
      ok = false;
    } finally {
      clearTimeout(timer);
    }
    this.offline.set(!ok);
    if (wasOffline && ok) await this.onReconnect?.();
  }

  reload(): void { document.location.reload(); }

  private checkForUpdate(): void {
    if (this.swUpdate.isEnabled) this.swUpdate.checkForUpdate().catch(() => undefined);
  }
}
