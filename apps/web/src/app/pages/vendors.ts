import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Api, Auth, COUNTRY, FLAG, STATUS } from '../core';
import { Empty, Hallmark, Icon } from '../ui';

@Component({
  selector: 'page-vendors',
  imports: [Hallmark, Icon, Empty],
  template: `
    <header class="head rise">
      <div><span class="label">Vendor master</span><h1 class="serif">Vendors</h1><p class="muted">The vendors Parakh compares every new case against, mirrored from your ERP.</p></div>
      <div class="act">
        <div class="seg"><button [class.on]="scope() === 'live'" (click)="setScope('live')">Live</button><button [class.on]="scope() === 'sandbox'" (click)="setScope('sandbox')">Sandbox</button></div>
        <a class="btn" href="/api/vendors/export.csv"><p-icon name="download" [size]="15"/>Export CSV</a>
        @if (auth.isAdmin() && scope() === 'live') { <button class="btn gold" (click)="sync()" [disabled]="syncing()"><p-icon name="plug" [size]="15"/>{{ syncing() ? 'Syncing…' : 'Sync from ERP' }}</button> }
      </div>
    </header>
    @if (msg()) { <p class="note card">{{ msg() }}</p> }
    <label class="search rise"><p-icon name="search" [size]="15"/><input placeholder="Search vendors" [value]="q()" (input)="q.set($any($event.target).value)"/></label>
    <section class="card rise">
      @if (!rows().length) { <p-empty title="No vendors yet">Connect your ERP and sync, import a CSV, or approve your first case. Approved vendors are added here and written back to your ERP.</p-empty> }
      @else {
        <table><thead><tr><th>Vendor</th><th>Tax ID</th><th>Bank accounts</th><th>Source</th><th>Last assay</th></tr></thead>
          <tbody>@for (v of rows(); track v.id) {
            <tr><td><span class="serif nm">{{ v.name }}</span><div class="muted sm">{{ flag(v.country) }} {{ country(v.country) }}{{ v.company_no ? ' · ' + v.company_no : '' }}</div></td>
              <td class="num muted">{{ v.tax_id || '—' }}</td><td class="num">{{ v.banks }}</td>
              <td><span class="chip" [class.gold]="v.source === 'erp'">{{ v.source === 'erp' ? 'ERP' : v.source === 'local' ? 'Parakh' : 'Sandbox' }}</span></td>
              <td>@if (v.last_status) { <p-hallmark [status]="v.last_status" [purity]="v.last_purity" size="sm"/> } @else { <span class="muted">Not assayed</span> }</td></tr>
          }</tbody></table>
      }
    </section>
  `,
  styles: [`
    .head { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; flex-wrap: wrap; margin-bottom: 22px; } h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 6px; } .head p { margin: 0; } .act { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .seg { display: inline-flex; padding: 4px; border: 1px solid var(--line); border-radius: 999px; } .seg button { background: none; border: 0; padding: 7px 16px; border-radius: 999px; color: var(--ink-2); font-weight: 550; font-size: 12.5px; } .seg button.on { background: var(--gold-grad); color: var(--gold-ink); }
    .search { display: flex; align-items: center; gap: 10px; border: 1px solid var(--line); border-radius: 999px; padding: 0 16px; background: var(--bg-2); max-width: 420px; margin-bottom: 14px; color: var(--muted); } .search input { border: 0; background: transparent; box-shadow: none !important; padding: 10px 0; }
    .nm { font-size: 19px; } .sm { font-size: 12px; } .note { padding: 12px 18px; margin-bottom: 14px; color: var(--gold-2); }
  `],
})
export class Vendors implements OnInit {
  private api = inject(Api); auth = inject(Auth);
  flag = FLAG; country = (c: string) => COUNTRY[c] ?? c;
  scope = signal<'live' | 'sandbox'>('live'); all = signal<any[]>([]); q = signal(''); syncing = signal(false); msg = signal('');
  rows = computed(() => { const s = this.q().toLowerCase(); return this.all().filter((v) => !s || `${v.name} ${v.tax_id} ${v.company_no}`.toLowerCase().includes(s)); });
  async ngOnInit() { await this.load(); }
  async load() { this.all.set(await this.api.get(`/vendors?scope=${this.scope()}`)); }
  async setScope(s: 'live' | 'sandbox') { this.scope.set(s); await this.load(); }
  async sync() { this.syncing.set(true); this.msg.set(''); try { const r = await this.api.post('/integrations/sync'); this.msg.set(`Synced ${r.vendors} vendors from your ERP.`); await this.load(); } catch (e: any) { this.msg.set(e.message); } finally { this.syncing.set(false); } }
  protected readonly STATUS = STATUS;
}
