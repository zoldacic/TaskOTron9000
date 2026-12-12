import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { Router, RouterLink, RouterLinkActive } from '@angular/router';
import { TaskStore } from '../core/task.store';
import { Filter } from '../core/todo-util';
import { IconComponent } from '../shared/icon.component';

@Component({
  selector: 'app-sidebar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, RouterLinkActive, IconComponent],
  template: `
    <!-- backdrop: only rendered/interactive while the drawer is open on narrow screens -->
    <div class="scrim" [class.show]="store.sidebarOpen()" (click)="store.closeSidebar()"></div>

    <aside class="sidebar om-scroll" [class.open]="store.sidebarOpen()">
      <!-- nav -->
      <nav class="section rule-2">
        <a class="nav" routerLink="/start" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="home" /><span>{{ store.t('nav.start') }}</span>
        </a>
        <a class="nav" routerLink="/tasks" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="tasks" /><span>{{ store.t('nav.tasks') }}</span>
        </a>
        <a class="nav" routerLink="/categories" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="folder" /><span>{{ store.t('nav.categories') }}</span>
        </a>
        <a class="nav" routerLink="/import" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="upload" /><span>{{ store.t('nav.import') }}</span>
        </a>
        <a class="nav" routerLink="/budgets" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="target" /><span>{{ store.t('nav.budgets') }}</span>
        </a>
        <a class="nav" routerLink="/reports" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="bar-chart" /><span>{{ store.t('nav.reports') }}</span>
        </a>
        <a class="nav" routerLink="/ask" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="sparkles" /><span>{{ store.t('nav.ask') }}</span>
        </a>
        <a class="nav" routerLink="/backups" routerLinkActive="active" (click)="store.closeSidebar()">
          <app-icon name="clock" /><span>{{ store.t('nav.backups') }}</span>
        </a>
      </nav>

      <!-- smart lists -->
      <div class="section rule-2">
        <div class="kicker sec-kicker">{{ store.t('sidebar.lists') }}</div>
        @for (f of smartFilters(); track f.key) {
          <button class="filter" [class.active]="!store.queryActive() && store.filter() === f.key" (click)="pick(f.key)">
            <span class="sq" [style.background]="f.dot"></span>
            <span class="label">{{ f.label }}</span>
            <span class="count">{{ f.count }}</span>
          </button>
        }
      </div>

      <!-- saved queries -->
      @if (store.savedQueries().length) {
        <div class="section rule-2">
          <div class="kicker sec-kicker">{{ store.t('sidebar.savedQueries') }}</div>
          @for (q of store.savedQueries(); track q.id) {
            <div class="row">
              <button class="filter" [class.active]="store.appliedQueryId() === q.id" (click)="applyQuery(q.id)">
                <app-icon name="star" [size]="13" />
                <span class="label">{{ q.name }}</span>
              </button>
              <button class="btn-icon del" [title]="store.t('sidebar.deleteSavedQuery')" (click)="store.askRemoveSavedQuery(q.id)">
                <app-icon name="trash" [size]="14" />
              </button>
            </div>
          }
        </div>
      }

      <!-- category tree -->
      <div class="section">
        <div class="kicker sec-kicker">{{ store.t('sidebar.categories') }}</div>
        @for (m of store.mains(); track m.id) {
          <div class="main-label">{{ m.name }}</div>
          @for (s of store.subsOf(m.id); track s.id) {
            <button class="filter sub" [class.active]="!store.queryActive() && store.filter() === s.id" (click)="pick(s.id)">
              <span class="label">{{ s.name }}</span>
              <span class="count">{{ s.taskCount }}</span>
            </button>
          }
        }
      </div>

      <!-- language toggle (pinned footer) -->
      <div class="lang-footer">
        <span class="kicker">{{ store.t('sidebar.language') }}</span>
        <div class="seg lang-seg">
          <button class="seg-opt" [class.active]="store.lang() === 'en'" (click)="store.setLang('en')">EN</button>
          <button class="seg-opt" [class.active]="store.lang() === 'sv'" (click)="store.setLang('sv')">SV</button>
        </div>
      </div>
    </aside>
  `,
  styles: [`
    :host { display: contents; }
    /* Backdrop is inert (and invisible) on wide screens; the media query switches it on. */
    .scrim { display: none; }
    .sidebar {
      width: 248px; flex: none; height: 100%; overflow-y: auto;
      background: var(--color-surface);
      border-right: 2px solid var(--color-divider);
      display: flex; flex-direction: column;
    }
    .section { padding: 10px; }
    .sec-kicker { padding: 6px 8px 10px; }
    .nav {
      display: flex; align-items: center; gap: 10px; width: 100%;
      padding: 9px 10px; border: 0; cursor: pointer; text-decoration: none;
      font-family: var(--font-heading); font-weight: 800; font-size: 13px;
      text-transform: uppercase; letter-spacing: 0.04em;
      background: transparent; color: var(--color-text);
    }
    .nav:hover { background: var(--tint-hover); }
    .nav.active { background: var(--accent-fill); color: var(--color-accent); box-shadow: inset 3px 0 0 var(--color-accent); }
    .filter {
      display: flex; align-items: center; gap: 8px; width: 100%;
      padding: 7px 8px; border: 0; cursor: pointer; text-align: left;
      font-size: 13px; background: transparent; color: var(--color-text);
    }
    .filter:hover { background: var(--tint-hover); }
    .filter.active { background: var(--accent-fill); color: var(--color-accent); box-shadow: inset 3px 0 0 var(--color-accent); }
    .filter.sub { padding-left: 14px; }
    .row { display: flex; align-items: center; }
    .row .filter { flex: 1; min-width: 0; }
    /* Kept quiet at rest rather than hidden: an opacity:0 hover-reveal is unreachable on touch
       (no hover at all) and an invisible tab stop for keyboard users. */
    .row .del { flex: none; color: var(--muted); opacity: 0.55; }
    .row:hover .del, .row:focus-within .del { opacity: 1; }
    .row .del:hover, .row .del:focus-visible { color: var(--color-danger); opacity: 1; }
    .sq { width: 9px; height: 9px; flex: none; }
    .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .count {
      font-family: var(--font-mono); font-size: 11px; min-width: 20px; text-align: right;
      color: var(--muted-strong);
    }
    .filter.active .count { color: var(--color-accent); }
    .main-label {
      font-weight: 700; font-size: 13px; padding: 10px 8px 4px;
    }
    .lang-footer {
      margin-top: auto; padding: 12px 18px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      background: var(--color-surface); border-top: 2px solid var(--color-divider);
    }
    .lang-seg { flex: none; }
    .lang-seg .seg-opt { padding: 5px 12px; font-family: var(--font-mono); font-size: 12px; }

    /* Below this width the sidebar becomes an off-canvas drawer over the content. */
    @media (max-width: 860px) {
      .sidebar {
        position: fixed; top: 40px; left: 0; bottom: 0; z-index: 40;
        /* the top/bottom insets set the height here — the base height:100% would overshoot
           the viewport by the title bar and push the language footer off screen */
        height: auto;
        width: min(84vw, 300px);
        transform: translateX(-100%);
        transition: transform 0.22s ease;
        box-shadow: 0 0 40px -8px rgba(0, 0, 0, 0.6);
      }
      .sidebar.open { transform: translateX(0); }
      .scrim {
        display: block; position: fixed; inset: 40px 0 0 0; z-index: 39;
        background: rgba(0, 0, 0, 0.5);
        opacity: 0; pointer-events: none; transition: opacity 0.22s ease;
      }
      .scrim.show { opacity: 1; pointer-events: auto; }
    }
  `],
})
export class SidebarComponent {
  store = inject(TaskStore);
  private router = inject(Router);

  smartFilters() {
    const c = this.store.counts();
    return [
      { key: 'all' as Filter, label: this.store.t('list.all'), count: c.all, dot: 'var(--color-neutral-500)' },
      { key: 'today' as Filter, label: this.store.t('list.today'), count: c.today, dot: 'var(--color-accent)' },
      { key: 'upcoming' as Filter, label: this.store.t('list.upcoming'), count: c.upcoming, dot: 'var(--color-accent-400)' },
      { key: 'done' as Filter, label: this.store.t('list.done'), count: c.done, dot: 'var(--color-neutral-400)' },
    ];
  }

  pick(f: Filter): void {
    this.store.pickFilter(f);
    this.store.closeSidebar();
    void this.router.navigate(['/tasks']);
  }

  applyQuery(id: string): void {
    this.store.applySavedQuery(id);
    this.store.closeSidebar();
    void this.router.navigate(['/tasks']);
  }
}
