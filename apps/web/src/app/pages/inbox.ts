import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, Auth, COUNTRY, FLAG, STATUS, ago, money } from '../core';
import { Empty, Hallmark, Icon, Purity } from '../ui';

const FILTERS = [['all', 'All'], ['review', 'Needs review'], ['vendor', 'Awaiting vendor'], ['approved', 'Approved'], ['rejected', 'Rejected']];

@Component({
  selector: 'page-inbox',
  imports: [Hallmark, Purity, Icon, Empty, RouterLink],
  template: `
    <header class="head rise">
      <div>
        <div class="label">{{ today }}</div>
        <h1 class="serif">{{ greeting() }}, <span class="gold-text">{{ first() }}</span>.</h1>
        <p class="sub muted">{{ summary() }}</p>
      </div>
    </header>

    <section class="kpis rise">
      <div class="card kpi"><span class="label">Needs your review</span><b class="serif num">{{ count('pending_review') }}</b><em class="muted">{{ count('rejected') }} rejected to confirm</em></div>
      <div class="card kpi"><span class="label">Awaiting vendors</span><b class="serif num">{{ count('pending_vendor') }}</b><em class="muted">messages drafted for them</em></div>
      <div class="card kpi"><span class="label">Approved</span><b class="serif num">{{ count('approved') }}</b><em class="muted">written to your ERP</em></div>
      <div class="card kpi"><span class="label">Average purity</span><b class="serif num gold-text">{{ avgK() }}<small>K</small></b><p-purity [value]="avg()" [compact]="true"/></div>
    </section>

    @if (showSetup()) {
      <section class="card setup rise">
        <div class="sh"><div><span class="label">Get started</span><h3 class="serif">Set up Parakh for your team</h3></div><button class="btn ghost sm" (click)="dismissSetup()">Hide</button></div>
        <div class="steps">
          @for (s of steps(); track s.title) {
            <a class="st" [routerLink]="s.link" [class.done]="s.done"><span class="ck"><p-icon [name]="s.done ? 'check' : s.icon" [size]="15"/></span><span><b>{{ s.title }}</b><em>{{ s.hint }}</em></span></a>
          }
        </div>
      </section>
    }

    <section class="tools rise">
      <div class="seg">@for (f of filters; track f[0]) { <button [class.on]="filter() === f[0]" (click)="filter.set(f[0])">{{ f[1] }}<i class="num">{{ tally(f[0]) }}</i></button> }</div>
      <label class="search"><p-icon name="search" [size]="15"/><input placeholder="Search vendor, reference or country" [value]="q()" (input)="q.set($any($event.target).value)"/></label>
    </section>

    <section class="card list rise">
      @if (!all().length && loaded()) {
        <p-empty title="No cases yet">Send your vendors the intake link from Team &amp; access, or start a case yourself. Every case is assayed the moment documents arrive.
          @if (auth.canAct()) { <br/><br/><a routerLink="/new" class="btn gold"><p-icon name="plus" [size]="15"/>Start a case</a> }</p-empty>
      } @else {
        <table>
          <thead><tr><th>Vendor</th><th>Verdict</th><th class="pc">Purity</th><th class="r">Flags</th><th class="r">Cost</th><th class="r">Opened</th></tr></thead>
          <tbody>
            @for (r of rows(); track r.id; let i = $index) {
              <tr class="row" [class.sel]="sel() === i" (click)="open(r.id)">
                <td><div class="vn"><span class="serif nm">{{ r.vendor }}</span><span class="muted sm">{{ flag(r.country) }} {{ country(r.country) }} · {{ r.kind === 'bank_change' ? 'Bank change' : 'New vendor' }} · {{ r.reference }}@if (r.source === 'portal') { <span class="chip gold">Vendor portal</span> }</span></div></td>
                <td><div class="vd"><p-hallmark [status]="r.status" [purity]="r.purity" size="sm"/><span class="hl">{{ r.headline || 'Assaying…' }}</span></div></td>
                <td class="pc">@if (r.purity != null) { <p-purity [value]="r.purity"/> }</td>
                <td class="r num">{{ r.open_flags || '–' }}</td>
                <td class="r num muted">{{ money(+r.cost_usd) }}</td>
                <td class="r muted">{{ ago(r.started_at) }}</td>
              </tr>
            } @empty { <tr><td colspan="6" class="muted ce">Nothing matches that filter.</td></tr> }
          </tbody>
        </table>
        <div class="foot muted"><kbd>j</kbd> <kbd>k</kbd> move · <kbd>↵</kbd> open</div>
      }
    </section>
  `,
  styles: [`
    .head { margin-bottom: 26px; } h1 { font-size: clamp(38px, 4.4vw, 58px); margin: 8px 0 8px; } .sub { margin: 0; font-size: 15px; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 22px; }
    .kpi { padding: 18px 20px; display: grid; gap: 4px; } .kpi b { font-size: 46px; line-height: 1; margin: 4px 0; font-weight: 600; } .kpi b small { font-size: 22px; } .kpi em { font-style: normal; font-size: 12px; }
    .setup { padding: 22px 24px; margin-bottom: 22px; background: radial-gradient(500px 200px at 0% 0%, rgba(212,175,90,.1), transparent 70%), var(--surface); } .sh { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 14px; } .sh h3 { font-size: 26px; margin-top: 4px; }
    .steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px, 1fr)); gap: 12px; } .st { display: flex; gap: 12px; padding: 14px; border: 1px solid var(--line-2); border-radius: 14px; transition: all .15s; align-items: flex-start; } .st:hover { border-color: var(--gold); background: rgba(212,175,90,.05); }
    .st b { display: block; font-size: 13.5px; } .st em { font-style: normal; font-size: 12px; color: var(--muted); } .ck { width: 28px; height: 28px; border-radius: 50%; display: grid; place-items: center; border: 1px solid var(--line); color: var(--gold); flex: none; } .st.done .ck { background: var(--gold-grad); color: var(--gold-ink); border-color: transparent; } .st.done b { color: var(--muted); text-decoration: line-through; text-decoration-color: var(--faint); }
    .tools { display: flex; justify-content: space-between; gap: 14px; margin-bottom: 14px; flex-wrap: wrap; }
    .seg { display: inline-flex; padding: 4px; border: 1px solid var(--line); border-radius: 999px; background: var(--bg-2); flex-wrap: wrap; } .seg button { background: none; border: 0; padding: 7px 14px; border-radius: 999px; color: var(--ink-2); font-weight: 550; font-size: 12.5px; display: inline-flex; gap: 8px; align-items: center; } .seg button i { font-style: normal; font-size: 11px; color: var(--muted); } .seg button.on { background: var(--gold-grad); color: var(--gold-ink); } .seg button.on i { color: var(--gold-ink); opacity: .7; }
    .search { display: flex; align-items: center; gap: 10px; border: 1px solid var(--line); border-radius: 999px; padding: 0 16px; background: var(--bg-2); min-width: 280px; color: var(--muted); } .search input { border: 0; background: transparent; box-shadow: none !important; padding: 10px 0; }
    .list { overflow: hidden; } .vn { display: grid; gap: 3px; } .nm { font-size: 20px; font-weight: 600; } .sm { font-size: 12px; display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
    .vd { display: flex; align-items: center; gap: 14px; } .hl { font-size: 12.5px; color: var(--ink-2); max-width: 420px; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; line-height: 1.4; }
    .pc { width: 160px; } .r { text-align: right; } tr.sel { background: rgba(212,175,90,.07); } .ce { text-align: center; padding: 34px; } .foot { padding: 12px 18px; font-size: 12px; border-top: 1px solid var(--line-3); }
    @media (max-width: 900px) { .pc, th.pc { display: none; } .hl { display: none; } }
  `],
})
export class Inbox implements OnInit, OnDestroy {
  private api = inject(Api);
  private router = inject(Router);
  auth = inject(Auth);
  ago = ago; money = money; flag = FLAG; country = (c: string) => COUNTRY[c] ?? c;
  filters = FILTERS;
  all = signal<any[]>([]); loaded = signal(false);
  filter = signal('all'); q = signal(''); sel = signal(-1);
  setup = signal<{ erp: boolean; ai: boolean; insiders: boolean; intake: boolean }>({ erp: true, ai: true, insiders: true, intake: true });
  hideSetup = signal(false);
  today = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
  private timer?: any;

  first = computed(() => (this.auth.me()?.name ?? '').split(' ')[0]);
  greeting = () => { const h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'; };
  count = (s: string) => this.all().filter((r) => r.status === s).length;
  tally = (f: string) => (f === 'all' ? this.all().length : f === 'review' ? this.count('pending_review') : f === 'vendor' ? this.count('pending_vendor') : this.count(f));
  avg = computed(() => { const p = this.all().filter((r) => r.purity != null).map((r) => r.purity); return p.length ? Math.round(p.reduce((a, b) => a + b, 0) / p.length) : 999; });
  avgK = computed(() => Math.round((this.avg() / 999) * 240) / 10);
  summary = computed(() => { const n = this.count('pending_review') + this.count('rejected'); const v = this.count('pending_vendor'); return !this.all().length ? 'Nothing to review yet. Your first case will appear here the moment it arrives.' : `${n} case${n === 1 ? '' : 's'} need${n === 1 ? 's' : ''} a decision and ${v} ${v === 1 ? 'is' : 'are'} waiting on a vendor.`; });
  rows = computed(() => {
    const f = this.filter(), s = this.q().toLowerCase().trim();
    return this.all().filter((r) => (f === 'all' || (f === 'review' && r.status === 'pending_review') || (f === 'vendor' && r.status === 'pending_vendor') || r.status === f) && (!s || `${r.vendor} ${r.reference} ${r.country}`.toLowerCase().includes(s)));
  });
  steps = computed(() => { const s = this.setup(); return [
    { title: 'Connect your ERP', hint: 'Odoo, SAP via the Connector API, or CSV', done: s.erp, icon: 'plug', link: '/integrations' },
    { title: 'Add an AI key', hint: 'Turns on the research agents', done: s.ai, icon: 'key', link: '/agents' },
    { title: 'Import your insider register', hint: 'For conflict-of-interest checks', done: s.insiders, icon: 'scale', link: '/integrations' },
    { title: 'Share your vendor link', hint: 'Vendors submit documents themselves', done: s.intake, icon: 'link', link: '/team' },
  ]; });
  showSetup = computed(() => this.auth.isAdmin() && !this.hideSetup() && this.steps().some((s) => !s.done));

  async ngOnInit() {
    try { this.hideSetup.set(localStorage.getItem('parakh-hide-setup') === '1'); } catch { /* ignore */ }
    await this.load(); this.timer = setInterval(() => this.load(), 4000);
    if (this.auth.isAdmin()) {
      const [i, w, ins] = await Promise.all([this.api.get('/integrations').catch(() => null), this.api.get('/workspace').catch(() => null), this.api.get('/insiders').catch(() => null)]);
      let copied = false; try { copied = localStorage.getItem('parakh-intake-shared') === '1'; } catch { /* ignore */ }
      this.setup.set({ erp: !!i?.active, ai: !!w && w.ai !== 'none', insiders: (ins?.count ?? 0) > 0, intake: copied });
    }
  }
  ngOnDestroy() { clearInterval(this.timer); }
  async load() { this.all.set(await this.api.get('/runs').catch(() => this.all())); this.loaded.set(true); }
  dismissSetup() { this.hideSetup.set(true); try { localStorage.setItem('parakh-hide-setup', '1'); } catch { /* ignore */ } }
  open(id: number) { this.router.navigate(['/cases', id]); }
  protected readonly STATUS = STATUS;

  @HostListener('window:keydown', ['$event'])
  key(e: KeyboardEvent) {
    const t = (e.target as HTMLElement)?.tagName; if (t === 'INPUT' || t === 'TEXTAREA' || t === 'SELECT') return;
    const n = this.rows().length;
    if (e.key === 'j') this.sel.update((i) => Math.min(n - 1, i + 1)); else if (e.key === 'k') this.sel.update((i) => Math.max(0, i - 1));
    else if (e.key === 'Enter' && this.sel() >= 0) this.open(this.rows()[this.sel()].id);
  }
}
