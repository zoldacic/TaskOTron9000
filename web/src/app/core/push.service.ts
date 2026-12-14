import { Injectable, inject, signal } from '@angular/core';
import { SwPush } from '@angular/service-worker';
import { firstValueFrom } from 'rxjs';
import { ApiService } from './api.service';

/**
 * Whether this device gets alarm notifications:
 * - unsupported: no service worker here (dev server, plain http, or an old browser)
 * - denied: the user blocked notifications for the app in the browser
 * - off: allowed or not asked yet, but this device is not subscribed
 * - on: subscribed; the server pushes alarms here
 */
export type PushState = 'checking' | 'unsupported' | 'denied' | 'off' | 'on' | 'busy';

/** Subscribes this browser to the server's Web Push alarms (through Angular's service worker). */
@Injectable({ providedIn: 'root' })
export class PushService {
  private sw = inject(SwPush);
  private api = inject(ApiService);

  readonly state = signal<PushState>('checking');
  private endpoint: string | null = null;
  private checked = false;

  /** Find out once whether this device gets alarms, and remind the server of it if it does. */
  async check(force = false): Promise<void> {
    if (this.checked && !force) return;
    this.checked = true;
    if (!this.sw.isEnabled || typeof Notification === 'undefined') { this.state.set('unsupported'); return; }
    if (Notification.permission === 'denied') { this.state.set('denied'); return; }
    try {
      const sub = await firstValueFrom(this.sw.subscription);
      if (!sub) { this.state.set('off'); return; }
      this.endpoint = sub.endpoint;
      // The server forgets a browser a push could not reach; telling it again costs nothing.
      await firstValueFrom(this.api.pushSubscribe(sub.toJSON()));
      this.state.set('on');
    } catch {
      this.state.set('off');
    }
  }

  /** Ask for permission (needs a tap) and subscribe. False when the user said no or it failed. */
  async enable(): Promise<boolean> {
    if (!this.sw.isEnabled) return false;
    this.state.set('busy');
    try {
      const { publicKey } = await firstValueFrom(this.api.pushKey());
      const sub = await this.sw.requestSubscription({ serverPublicKey: publicKey });
      await firstValueFrom(this.api.pushSubscribe(sub.toJSON()));
      this.endpoint = sub.endpoint;
      this.state.set('on');
      return true;
    } catch {
      this.state.set(typeof Notification !== 'undefined' && Notification.permission === 'denied' ? 'denied' : 'off');
      return false;
    }
  }

  /** Stop alarms on this device. */
  async disable(): Promise<void> {
    const endpoint = this.endpoint;
    this.state.set('busy');
    await this.sw.unsubscribe().catch(() => undefined);
    if (endpoint) await firstValueFrom(this.api.pushUnsubscribe(endpoint)).catch(() => undefined);
    this.endpoint = null;
    this.state.set('off');
  }

  /** Send a notification to this device now. True when the push service took it. */
  async test(title: string, body: string): Promise<boolean> {
    if (!this.endpoint) return false;
    try {
      const res = await firstValueFrom(this.api.pushTest(this.endpoint, title, body));
      return res.sent > 0;
    } catch {
      return false;
    }
  }
}
