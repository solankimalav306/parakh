import { Component, HostListener, OnDestroy, OnInit, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { Api, Auth, ago } from './core';
import { Icon, Logo } from './ui';

@Component({
  selector: 'p-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, Icon, Logo],
  template: `
    <div class="app" [class.open]="drawer()">
      <aside class="side">
        <a routerLink="/" class="brand" aria-label="Parakh home"><p-logo/></a>
        <div class="ws"><span class="dot"></span><span class="wn">{{ ws() || 'Workspace' }}</span></div>

        <nav>
          <div class="grp label">Work</div>
          <a routerLink="/inbox" routerLinkActive="on"><p-icon name="inbox"/>Cases@if (badge()) { <b class="bd num">{{ badge() }}</b> }</a>
          <a routerLink="/vendors" routerLinkActive="on"><p-icon name="vendors"/>Vendors</a>
          <a routerLink="/analytics" routerLinkActive="on"><p-icon name="chart"/>Analytics</a>
          <div class="grp label">Intelligence</div>
          <a routerLink="/agents" routerLinkActive="on"><p-icon name="agents"/>Agents &amp; plan</a>
          <div class="grp label">Connect</div>
          <a routerLink="/integrations" routerLinkActive="on"><p-icon name="plug"/>Integrations</a>
          @if (auth.isAdmin()) {
            <div class="grp label">Admin</div>
            <a routerLink="/team" routerLinkActive="on"><p-icon name="team"/>Team &amp; access</a>
            <a routerLink="/settings" routerLinkActive="on"><p-icon name="sliders"/>Policy</a>
          }
          <div class="grp label">Test</div>
          <a routerLink="/sandbox" routerLinkActive="on"><p-icon name="flask"/>Sandbox<span class="chip gold t">safe</span></a>
        </nav>

        <div class="who">
          <span class="av">{{ initials() }}</span>
          <span class="wi"><b>{{ auth.me()?.name }}</b><em>{{ auth.me()?.role }}</em></span>
          <button class="btn ghost icon-btn" (click)="signOut()" aria-label="Sign out" title="Sign out"><p-icon name="logout" [size]="16"/></button>
        </div>
      </aside>

      <div class="main">
        <header class="top">
          <button class="btn ghost icon-btn menu" (click)="drawer.set(!drawer())" aria-label="Menu"><p-icon name="chevron"/></button>
          <span class="tag deva">जानिए, किसे भुगतान कर रहे हैं</span>
          <span class="grow"></span>
          <div class="bellwrap">
            <button class="btn ghost icon-btn" (click)="toggleBell()" aria-label="Notifications"><p-icon name="bell"/>@if (unread()) { <i class="pip"></i> }</button>
            @if (bell()) {
              <div class="pop card rise">
                <div class="ph"><span class="label">Alerts</span>@if (unread()) { <button class="btn ghost sm" (click)="markRead()">Mark all read</button> }</div>
                @for (n of notes(); track n.id) {
                  <a class="nt" [class.un]="!n.read" [routerLink]="n.run_id ? ['/cases', n.run_id] : null" (click)="bell.set(false)">
                    <span class="ni" [class]="n.severity"><p-icon [name]="n.kind === 'conflict' ? 'scale' : n.kind === 'sanctions' ? 'shield' : 'alert'" [size]="15"/></span>
                    <span class="nb"><b>{{ n.title }}</b><em>{{ n.body }}</em><small class="muted">{{ ago(n.at) }} · {{ n.delivered }}</small></span>
                  </a>
                } @empty { <p class="muted pe">Nothing needs your attention.</p> }
              </div>
            }
          </div>
          <button class="btn ghost icon-btn" (click)="toggleTheme()" [attr.aria-label]="dark() ? 'Light theme' : 'Dark theme'"><p-icon [name]="dark() ? 'sun' : 'moon'"/></button>
          @if (auth.canAct()) { <a routerLink="/new" class="btn gold"><p-icon name="plus" [size]="15"/>New case</a> }
        </header>
        <main><router-outlet/></main>
      </div>
      @if (drawer()) { <div class="scrim" (click)="drawer.set(false)"></div> }
    </div>
  `,
  styles: [`
    .app { display: grid; grid-template-columns: 256px 1fr; min-height: 100vh; }
    .side { position: sticky; top: 0; height: 100vh; display: flex; flex-direction: column; gap: 6px; padding: 22px 16px 14px; border-right: 1px solid var(--line); background: linear-gradient(180deg, rgba(163,34,58,.10), transparent 30%), var(--bg-2); overflow-y: auto; z-index: 30; }
    :root[data-theme='light'] .side { background: linear-gradient(180deg, rgba(163,34,58,.05), transparent 30%), var(--bg-2); }
    .brand { padding: 2px 8px 6px; } .ws { display: flex; align-items: center; gap: 9px; margin: 0 8px 14px; padding: 8px 12px; border: 1px solid var(--line); border-radius: 999px; font-size: 12px; color: var(--ink-2); } .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--gold); box-shadow: 0 0 10px var(--gold); } .wn { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    nav { display: grid; gap: 2px; flex: 1; align-content: start; } .grp { padding: 16px 12px 6px; font-size: 9.5px; }
    nav a { position: relative; display: flex; align-items: center; gap: 12px; padding: 9px 12px; border-radius: 11px; color: var(--ink-2); font-weight: 520; transition: all .14s; }
    nav a:hover { color: var(--ink); background: var(--line-3); }
    nav a.on { color: var(--gold-2); background: linear-gradient(90deg, rgba(212,175,90,.14), transparent); } :root[data-theme='light'] nav a.on { color: var(--gold-3); }
    nav a.on::before { content: ''; position: absolute; left: -16px; top: 8px; bottom: 8px; width: 3px; border-radius: 0 3px 3px 0; background: var(--gold-grad); }
    .bd { margin-left: auto; background: var(--ruby); color: #fff; border-radius: 999px; font-size: 10.5px; padding: 1px 7px; } .t { margin-left: auto; font-size: 9.5px; padding: 1px 7px; }
    .who { display: flex; align-items: center; gap: 10px; padding: 12px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); }
    .av { width: 34px; height: 34px; border-radius: 50%; display: grid; place-items: center; background: var(--gold-grad); color: var(--gold-ink); font-weight: 700; font-size: 12px; flex: none; }
    .wi { display: grid; line-height: 1.25; min-width: 0; flex: 1; } .wi b { font-size: 12.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .wi em { font-size: 10.5px; color: var(--muted); font-style: normal; letter-spacing: .14em; text-transform: uppercase; }
    .main { min-width: 0; } .top { position: sticky; top: 0; z-index: 20; display: flex; align-items: center; gap: 10px; padding: 14px 36px; background: color-mix(in srgb, var(--bg) 78%, transparent); backdrop-filter: blur(14px); border-bottom: 1px solid var(--line-3); }
    .tag { color: var(--muted); font-size: 13px; } .grow { flex: 1; } .menu { display: none; }
    main { padding: 28px 36px 90px; max-width: 1500px; }
    .bellwrap { position: relative; } .pip { position: absolute; top: 7px; right: 8px; width: 8px; height: 8px; border-radius: 50%; background: var(--ruby-2); box-shadow: 0 0 0 2px var(--bg); }
    .pop { position: absolute; right: 0; top: 46px; width: 380px; max-height: 480px; overflow: auto; z-index: 50; padding: 6px; } .ph { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px 6px; }
    .nt { display: flex; gap: 12px; padding: 12px; border-radius: 12px; } .nt:hover { background: var(--line-3); } .nt.un { background: rgba(212,175,90,.06); }
    .ni { width: 30px; height: 30px; border-radius: 50%; display: grid; place-items: center; background: var(--amber-soft); color: var(--amber); flex: none; } .ni.high, .ni.critical { background: var(--ruby-soft); color: var(--ruby-2); }
    .nb { display: grid; gap: 2px; min-width: 0; } .nb b { font-size: 13px; } .nb em { font-style: normal; font-size: 12px; color: var(--ink-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; } .pe { padding: 22px; text-align: center; margin: 0; }
    .scrim { position: fixed; inset: 0; background: rgba(0,0,0,.5); z-index: 25; }
    @media (max-width: 980px) {
      .app { grid-template-columns: 1fr; } .side { position: fixed; left: 0; top: 0; width: 272px; transform: translateX(-102%); transition: transform .22s; } .app.open .side { transform: none; }
      .menu { display: inline-flex; } .tag { display: none; } .top, main { padding-left: 18px; padding-right: 18px; } .pop { width: min(380px, 88vw); }
    }
  `],
})
export class Shell implements OnInit, OnDestroy {
  auth = inject(Auth);
  private api = inject(Api);
  private router = inject(Router);
  ago = ago;
  drawer = signal(false); bell = signal(false);
  notes = signal<any[]>([]); unread = signal(0); badge = signal(0); ws = signal('');
  dark = signal(true);
  initials = computed(() => (this.auth.me()?.name ?? '?').split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase());
  private timer?: any;

  constructor() {
    this.dark.set(document.documentElement.dataset['theme'] !== 'light');
    effect(() => { const t = this.dark() ? 'dark' : 'light'; document.documentElement.dataset['theme'] = t; try { localStorage.setItem('parakh-theme', t); } catch { /* ignore */ } });
    this.router.events.subscribe(() => this.drawer.set(false));
  }
  async ngOnInit() { await this.refresh(); this.timer = setInterval(() => this.refresh(), 15000); }
  ngOnDestroy() { clearInterval(this.timer); }
  async refresh() {
    try {
      const [n, runs, w] = await Promise.all([this.api.get('/notifications'), this.api.get<any[]>('/runs'), this.ws() ? Promise.resolve(null) : this.api.get('/workspace')]);
      this.notes.set(n.items); this.unread.set(n.unread);
      this.badge.set(runs.filter((r) => r.status === 'pending_review' || r.status === 'rejected' && r.open_flags).length);
      if (w) this.ws.set(w.name);
    } catch { /* signed out */ }
  }
  toggleBell() { this.bell.update((b) => !b); }
  async markRead() { await this.api.post('/notifications/read'); this.unread.set(0); this.notes.update((a) => a.map((n) => ({ ...n, read: true }))); }
  toggleTheme() { this.dark.update((d) => !d); }
  async signOut() { await this.auth.logout(); this.router.navigate(['/login']); }
  @HostListener('document:click', ['$event']) away(e: Event) { if (this.bell() && !(e.target as HTMLElement).closest('.bellwrap')) this.bell.set(false); }
}
