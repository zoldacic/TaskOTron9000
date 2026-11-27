import { DestroyRef, Injectable, computed, effect, inject, signal } from '@angular/core';
import * as E from './game-engine';
import { Game, GameSettings, Player } from './models';
import { loadJson, newId, saveJson } from './storage';

export type Tab = 'game' | 'team' | 'history';

const K = {
  roster: 'cs.roster',
  history: 'cs.history',
  game: 'cs.game',
  settings: 'cs.settings',
} as const;

const TICK_MS = 250;

interface Backup {
  app: 'courtside';
  version: 1;
  roster: Player[];
  history: Game[];
}

/**
 * The single source of state. Everything is persisted to localStorage on change, and the
 * live game is caught up from wall-clock time on load, so closing the app mid-game is safe.
 */
@Injectable({ providedIn: 'root' })
export class CourtStore {
  readonly tab = signal<Tab>('game');
  readonly roster = signal<Player[]>(loadJson(K.roster, []));
  /** Finished games, newest first. */
  readonly history = signal<Game[]>(loadJson(K.history, []));
  readonly game = signal<Game | null>(loadJson(K.game, null));
  readonly settings = signal<GameSettings>({ ...E.DEFAULT_SETTINGS, ...loadJson(K.settings, {}) });
  /** Finished game being viewed from the History tab. */
  readonly viewingId = signal<string | null>(null);

  readonly subDue = computed(() => {
    const g = this.game();
    return g ? E.isSubDue(g) : false;
  });

  readonly season = computed(() => E.seasonStats(this.history()));

  private wakeLock: { release(): Promise<void> } | null = null;
  private wakeLockPending = false;

  constructor() {
    const destroyRef = inject(DestroyRef);

    // Catch up on time that passed while the app was closed.
    this.tickNow();
    const timer = setInterval(() => this.tickNow(), TICK_MS);
    const onVisible = () => {
      this.tickNow();
      if (document.visibilityState === 'visible') this.syncWakeLock();
    };
    document.addEventListener('visibilitychange', onVisible);
    destroyRef.onDestroy(() => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    });

    effect(() => saveJson(K.roster, this.roster()));
    effect(() => saveJson(K.history, this.history()));
    effect(() => saveJson(K.game, this.game()));
    effect(() => saveJson(K.settings, this.settings()));

    // Buzz once when a sub becomes due.
    let wasDue = this.subDue();
    effect(() => {
      const due = this.subDue();
      if (due && !wasDue) vibrate([200, 100, 200]);
      wasDue = due;
    });

    // Buzz at the end of each period; archive the game once it is finished.
    let lastStatus = this.game()?.status;
    effect(() => {
      const g = this.game();
      const status = g?.status;
      if (g && status !== lastStatus && (status === 'break' || status === 'finished') && lastStatus === 'running') {
        vibrate([500, 150, 500]);
      }
      if (g && status === 'finished') this.archive(g);
      lastStatus = status;
      this.syncWakeLock();
    });
  }

  // ---------- team ----------

  addPlayer(name: string, number: string): void {
    const n = name.trim();
    if (!n) return;
    this.roster.update(r => [...r, { id: newId(), name: n, number: number.trim() }]);
  }

  updatePlayer(id: string, name: string, number: string): void {
    const n = name.trim();
    if (!n) return;
    this.roster.update(r => r.map(p => (p.id === id ? { ...p, name: n, number: number.trim() } : p)));
  }

  removePlayer(id: string): void {
    this.roster.update(r => r.filter(p => p.id !== id));
  }

  // ---------- game lifecycle ----------

  newGame(presentIds: string[], settings: GameSettings, opponent: string): void {
    const players = this.roster().filter(p => presentIds.includes(p.id));
    const starters = E.suggestStarters(players.map(p => p.id), this.history(), settings.onCourt);
    this.settings.set({ ...settings });
    this.game.set(E.createGame({ id: newId(), now: Date.now(), settings, players, starters, opponent }));
    this.viewingId.set(null);
  }

  suggestStarters(): void {
    this.mutate(g => {
      if (g.status !== 'ready') return g;
      const onCourt = E.suggestStarters(g.available, this.history(), g.settings.onCourt);
      return { ...g, onCourt, starters: onCourt };
    });
  }

  toggleClock(): void {
    this.mutate((g, now) => (g.status === 'running' ? E.pauseClock(g, now) : E.startClock(g, now)));
  }

  endGame(): void {
    this.mutate((g, now) => E.finishGame(g, now));
  }

  discardGame(): void {
    this.game.set(null);
  }

  /** Leave the summary of a just-finished game and go back to setup. */
  closeFinishedGame(): void {
    const g = this.game();
    if (g?.status === 'finished') {
      this.archive(g);
      this.game.set(null);
    }
  }

  // ---------- substitutions ----------

  substitute(outId: string, inId: string): void {
    this.mutate(g => E.substitute(g, outId, inId));
  }

  applySuggestions(): void {
    this.mutate(g => E.suggestSubs(g).reduce((acc, s) => E.substitute(acc, s.outId, s.inId), g));
  }

  sendIn(id: string): void {
    this.mutate(g => E.sendIn(g, id));
  }

  sendOut(id: string): void {
    this.mutate(g => E.sendOut(g, id));
  }

  undoLastSub(): void {
    this.mutate(g => E.undoLastSub(g));
  }

  markUnavailable(id: string): void {
    this.mutate(g => E.markUnavailable(g, id));
  }

  markAvailable(id: string): void {
    this.mutate(g => E.markAvailable(g, id));
  }

  addLatePlayer(id: string): void {
    const p = this.roster().find(x => x.id === id);
    if (p) this.mutate(g => E.addPlayer(g, p));
  }

  // ---------- history ----------

  deleteGame(id: string): void {
    this.history.update(h => h.filter(g => g.id !== id));
    if (this.viewingId() === id) this.viewingId.set(null);
  }

  exportBackup(): string {
    const b: Backup = { app: 'courtside', version: 1, roster: this.roster(), history: this.history() };
    return JSON.stringify(b, null, 2);
  }

  /** Returns false if the text isn't a Courtside backup. */
  importBackup(text: string): boolean {
    try {
      const b = JSON.parse(text) as Partial<Backup>;
      if (b.app !== 'courtside' || !Array.isArray(b.roster) || !Array.isArray(b.history)) return false;
      this.roster.set(b.roster);
      this.history.set(b.history);
      return true;
    } catch {
      return false;
    }
  }

  // ---------- internals ----------

  private mutate(fn: (g: Game, now: number) => Game): void {
    const g = this.game();
    if (!g) return;
    const now = Date.now();
    this.game.set(fn(E.tick(g, now), now));
  }

  private tickNow(): void {
    const g = this.game();
    if (g?.status === 'running') this.game.set(E.tick(g, Date.now()));
  }

  private archive(g: Game): void {
    this.history.update(h => [g, ...h.filter(x => x.id !== g.id)].sort((a, b) => b.createdAt - a.createdAt));
  }

  /** Keep the screen on while a game is in progress (where the browser supports it). */
  private async syncWakeLock(): Promise<void> {
    const g = this.game();
    const want = !!g && g.status !== 'finished' && g.status !== 'ready';
    const wl = (navigator as Navigator & { wakeLock?: { request(type: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock;
    if (this.wakeLockPending) return;
    try {
      if (want && !this.wakeLock && wl && document.visibilityState === 'visible') {
        this.wakeLockPending = true;
        const lock = await wl.request('screen');
        this.wakeLockPending = false;
        this.wakeLock = lock;
        (lock as unknown as EventTarget).addEventListener?.('release', () => {
          if (this.wakeLock === lock) this.wakeLock = null;
        });
      } else if (!want && this.wakeLock) {
        const lock = this.wakeLock;
        this.wakeLock = null;
        await lock.release();
      }
    } catch {
      /* not supported or denied — not critical */
      this.wakeLockPending = false;
    }
  }
}

function vibrate(pattern: number[]): void {
  try {
    navigator.vibrate?.(pattern);
  } catch {
    /* unsupported */
  }
}
