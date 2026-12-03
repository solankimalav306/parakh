import { Component, OnInit, inject, signal } from '@angular/core';
import { Api, Auth, ago } from '../core';
import { Icon } from '../ui';

const TYPES = [
  { id: 'odoo', name: 'Odoo', blurb: 'Direct connection to Odoo 14 or newer.', icon: 'vendors' },
  { id: 'rest', name: 'Connector API', blurb: 'Any ERP, including SAP, behind three simple endpoints.', icon: 'plug' },
  { id: 'csv', name: 'CSV files', blurb: 'No live link. Import your vendor master, export approved vendors.', icon: 'file' },
];
const TEMPLATE = 'name,role,department,email,phone,address,bank_account,related\nJane Example,Head of Procurement,Procurement,jane@yourco.com,07700 900000,"1 High Street, London",,Example Supplies Ltd;Acme Cleaning\n';

@Component({
  selector: 'page-integrations',
  imports: [Icon],
  template: `
    <header class="rise"><span class="label">Connect</span><h1 class="serif">Integrations</h1><p class="muted">Parakh decides; your ERP stays the system of record. Connect it once and approved vendors are written back automatically.</p></header>

    <section class="card box rise">
      <div class="bh"><div><span class="label">Your ERP</span><h3 class="serif">{{ active() ? active().name : 'Not connected' }}</h3></div>
        @if (active()) { <span class="chip ok"><p-icon name="check" [size]="12"/>Connected</span> } @else { <span class="chip">Using Parakh's own vendor list</span> }</div>
      @if (active()) { <p class="muted">{{ active().vendorCount ?? 0 }} vendors mirrored@if (active().lastSync) { · last sync {{ ago(active().lastSync) }} }. {{ mirrorNote() }}</p> }

      <div class="where">
        <div><b>Where Parakh runs vs where your ERP runs</b><p class="muted">Parakh is hosted. Your ERP lives on your servers. Parakh reaches it over its API, so the ERP has to be reachable from where Parakh runs:</p></div>
        <ul><li><b>API gateway or VPN</b> Expose the ERP API (or the Connector API in front of it) over HTTPS to Parakh's address. Recommended.</li><li><b>Self-hosted Parakh</b> Run Parakh inside your network so the ERP never leaves it.</li><li><b>CSV files</b> No connection at all. Import and export vendor lists.</li></ul>
      </div>

      @if (auth.isAdmin()) {
        <div class="types">@for (t of types; track t.id) { <button class="card hover type" [class.on]="kind() === t.id" (click)="pick(t.id)"><span class="ti"><p-icon [name]="t.icon" [size]="18"/></span><b class="serif">{{ t.name }}</b><em>{{ t.blurb }}</em></button> }</div>

        @switch (kind()) {
          @case ('odoo') { <div class="g">
            <label class="field">Odoo URL<input [value]="c().url" (input)="set('url', $any($event.target).value)" placeholder="https://erp.yourco.com"/></label>
            <label class="field">Database<input [value]="c().db" (input)="set('db', $any($event.target).value)" placeholder="production"/></label>
            <label class="field">User<input [value]="c().user" (input)="set('user', $any($event.target).value)" placeholder="parakh-service@yourco.com"/></label>
            <label class="field">API key or password<input type="password" autocomplete="off" [value]="secret()" (input)="secret.set($any($event.target).value)" [placeholder]="active()?.hasSecret && active()?.kind === 'odoo' ? 'Saved. Leave blank to keep it.' : 'Paste the key'"/></label></div>
            <p class="muted s">Use a dedicated service user with access to Contacts and Accounting only. Create an API key under the user's Account Security.</p> }
          @case ('rest') { <div class="g">
            <label class="field">Base URL<input [value]="c().baseUrl" (input)="set('baseUrl', $any($event.target).value)" placeholder="https://erp-gateway.yourco.com/parakh"/></label>
            <label class="field">Authentication<select [value]="c().authType" (change)="set('authType', $any($event.target).value)"><option value="bearer">Bearer token</option><option value="header">API key header</option><option value="basic">Basic (user + password)</option><option value="none">None</option></select></label>
            @if (c().authType === 'header') { <label class="field">Header name<input [value]="c().headerName" (input)="set('headerName', $any($event.target).value)" placeholder="X-API-Key"/></label> }
            @if (c().authType === 'basic') { <label class="field">Username<input [value]="c().username" (input)="set('username', $any($event.target).value)"/></label> }
            @if (c().authType !== 'none') { <label class="field">Secret<input type="password" autocomplete="off" [value]="secret()" (input)="secret.set($any($event.target).value)" [placeholder]="active()?.hasSecret && active()?.kind === 'rest' ? 'Saved. Leave blank to keep it.' : 'Token or password'"/></label> }</div>
            <details class="contract"><summary>The Connector API contract (three endpoints)</summary>
              <pre>GET  /vendors                     -> [ {{ '{' }} id, name, taxId, pan, companyNo, address, country, email, phone,
                                          bankAccounts: [ {{ '{' }} accountNumber, holder {{ '}' }} ] {{ '}' }} ]
POST /vendors                     -> {{ '{' }} id {{ '}' }}
POST /vendors/{{ '{' }}id{{ '}' }}/bank-accounts  -> 204</pre>
              <p class="muted s">Any ERP team or middleware can implement this. For SAP, put it in front of S/4HANA's Business Partner API using SAP BTP Integration Suite or API Management. A reference implementation ships in <code>tools/mock-erp.mjs</code>.</p></details> }
          @case ('csv') { <p class="muted">Upload your vendor master as CSV. Columns are matched by name: vendor name, tax ID / GSTIN / VAT / EIN, PAN, company number, address, country, email, bank account, bank holder.</p>
            <div class="row"><label class="btn"><p-icon name="upload" [size]="15"/>Import vendor master<input type="file" accept=".csv" hidden (change)="importCsv($event)"/></label><a class="btn" href="/api/vendors/export.csv"><p-icon name="download" [size]="15"/>Export approved vendors</a></div> }
        }

        <div class="row">
          @if (kind() !== 'csv') { <button class="btn" (click)="test()" [disabled]="busy()">{{ testing() ? 'Testing…' : 'Test connection' }}</button> }
          <button class="btn gold" (click)="save()" [disabled]="busy()">{{ saving() ? 'Saving…' : kind() === 'csv' ? 'Use file mode' : 'Save and connect' }}</button>
          @if (active() && kind() !== 'csv' && active().kind === kind()) { <button class="btn" (click)="sync()" [disabled]="busy()"><p-icon name="plug" [size]="15"/>{{ syncing() ? 'Syncing…' : 'Sync vendors now' }}</button> }
          @if (active()) { <button class="btn ghost danger" (click)="disconnect()">Disconnect</button> }
        </div>
        @if (msg()) { <div class="res" [class.bad]="!msgOk()">{{ msg() }}</div> }
      } @else { <p class="muted">Only an administrator can change the ERP connection.</p> }
    </section>

    @if (auth.isAdmin()) {
      <div class="g2">
        <section class="card box rise">
          <div class="bh"><div><span class="label">Conflict of interest</span><h3 class="serif">Insider register</h3></div><span class="chip" [class.gold]="ins()?.count">{{ ins()?.count ?? 0 }} people</span></div>
          <p class="muted">Employees, approvers and directors. Parakh checks every vendor, director and bank account against it and alerts compliance on a match. Names stay on this server; AI only ever sees anonymised comparisons.</p>
          <div class="row"><label class="btn"><p-icon name="upload" [size]="15"/>Import CSV<input type="file" accept=".csv" hidden (change)="importInsiders($event)"/></label>
            <button class="btn ghost" (click)="template()"><p-icon name="download" [size]="15"/>Template</button>@if (ins()?.count) { <button class="btn ghost danger" (click)="clearInsiders()">Clear</button> }</div>
          @if (insMsg()) { <p class="muted s">{{ insMsg() }}</p> }
        </section>

        <section class="card box rise">
          <div class="bh"><div><span class="label">Alerts</span><h3 class="serif">Where alerts go</h3></div></div>
          <p class="muted">Conflicts, sanctions hits and fraud attempts always raise an in-app alert. Add a Slack or Teams incoming webhook to reach your compliance channel. The vendor is never told.</p>
          <label class="field">Webhook URL<input [value]="n().webhookUrl" (input)="setN('webhookUrl', $any($event.target).value)" placeholder="https://hooks.slack.com/services/…"/></label>
          <label class="field">Compliance owner<input [value]="n().owner" (input)="setN('owner', $any($event.target).value)" placeholder="compliance@yourco.com"/></label>
          <div class="checks">@for (k of kinds; track k[0]) { <label class="chk"><input type="checkbox" [checked]="n().kinds.includes(k[0])" (change)="toggleKind(k[0], $any($event.target).checked)"/>{{ k[1] }}</label> }</div>
          <div class="row"><button class="btn gold" (click)="saveN()">Save</button><button class="btn" (click)="testN()" [disabled]="!n().webhookUrl">Send test alert</button></div>
          @if (nMsg()) { <p class="muted s">{{ nMsg() }}</p> }
        </section>
      </div>
    }
  `,
  styles: [`
    h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 10px; } header p { max-width: 700px; margin: 0 0 22px; font-size: 15px; }
    .box { padding: 24px 26px; display: grid; gap: 16px; margin-bottom: 18px; align-content: start; } .bh { display: flex; justify-content: space-between; align-items: center; gap: 12px; } .bh h3 { font-size: 28px; margin-top: 4px; } .box p { margin: 0; font-size: 13px; line-height: 1.6; } .s { font-size: 12px !important; }
    .where { display: grid; grid-template-columns: 1fr 1.4fr; gap: 20px; padding: 16px 18px; border: 1px dashed var(--line); border-radius: 14px; background: rgba(212,175,90,.04); font-size: 13px; } .where ul { margin: 0; padding-left: 18px; display: grid; gap: 7px; color: var(--ink-2); } .where b { color: var(--ink); } .where p { margin-top: 6px; }
    .types { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; } .type { text-align: left; padding: 16px; display: grid; gap: 6px; } .type.on { border-color: var(--gold); box-shadow: var(--glow); } .type em { font-style: normal; font-size: 12.5px; color: var(--muted); } .type b { font-size: 20px; } .ti { width: 36px; height: 36px; border-radius: 11px; background: rgba(212,175,90,.12); color: var(--gold-2); display: grid; place-items: center; }
    .g { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; } .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; } .g2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 18px; }
    .res { padding: 11px 15px; border-radius: 12px; background: rgba(212,175,90,.1); color: var(--gold-2); font-size: 13px; } .res.bad { background: var(--ruby-soft); color: var(--ruby-2); }
    .contract summary { cursor: pointer; font-weight: 600; color: var(--gold-2); } pre { background: var(--bg-2); border: 1px solid var(--line-3); border-radius: 10px; padding: 13px; font: 12px/1.6 ui-monospace, Consolas, monospace; overflow: auto; margin: 10px 0; } code { font: 12px ui-monospace, Consolas, monospace; background: var(--bg-2); padding: 1px 6px; border-radius: 5px; }
    .checks { display: flex; gap: 18px; flex-wrap: wrap; } .chk { display: flex; align-items: center; gap: 8px; font-weight: 500; font-size: 13px; }
    @media (max-width: 900px) { .where, .g { grid-template-columns: 1fr; } }
  `],
})
export class Integrations implements OnInit {
  private api = inject(Api); auth = inject(Auth);
  ago = ago; types = TYPES;
  kinds: [string, string][] = [['conflict', 'Conflicts of interest'], ['sanctions', 'Sanctions hits'], ['fraud', 'Fraud attempts']];
  active = signal<any>(null); mirror = signal<any[]>([]); kind = signal('odoo');
  c = signal<any>({ url: '', db: '', user: '', baseUrl: '', authType: 'bearer', headerName: '', username: '' }); secret = signal('');
  busy = signal(false); testing = signal(false); saving = signal(false); syncing = signal(false); msg = signal(''); msgOk = signal(true);
  ins = signal<any>(null); insMsg = signal('');
  n = signal<any>({ webhookUrl: '', kinds: ['conflict', 'sanctions', 'fraud'], owner: '' }); nMsg = signal('');
  mirrorNote = () => { const m = this.mirror().find((x) => x.source === 'erp'); return m ? `${m.n} in the matching mirror.` : ''; };

  async ngOnInit() { await this.load(); }
  async load() {
    const i = await this.api.get('/integrations'); this.active.set(i.active); this.mirror.set(i.mirror);
    if (i.active) { this.kind.set(i.active.kind); this.c.set({ ...this.c(), ...i.active.config }); }
    if (this.auth.isAdmin()) { this.ins.set(await this.api.get('/insiders')); this.n.set(await this.api.get('/settings/notify')); }
  }
  pick(k: string) { this.kind.set(k); this.msg.set(''); this.secret.set(''); }
  set(k: string, v: string) { this.c.update((x: any) => ({ ...x, [k]: v })); this.msg.set(''); }
  body() { return { kind: this.kind(), config: this.c(), ...(this.secret() ? { secret: this.secret() } : {}) }; }
  async test() { this.testing.set(true); this.busy.set(true); try { const r = await this.api.post('/integrations/test', this.body()); this.msg.set(r.detail + (r.vendorCount != null ? ` ${r.vendorCount} vendors found.` : '')); this.msgOk.set(r.ok); } finally { this.testing.set(false); this.busy.set(false); } }
  async save() {
    this.saving.set(true); this.busy.set(true);
    try { await this.api.put('/integrations', this.body()); this.secret.set(''); await this.load(); if (this.kind() !== 'csv') { await this.sync(true); } else { this.msg.set('File mode on. Import a vendor master below.'); this.msgOk.set(true); } }
    catch (e: any) { this.msg.set(e.message); this.msgOk.set(false); } finally { this.saving.set(false); this.busy.set(false); }
  }
  async sync(quiet = false) { this.syncing.set(true); this.busy.set(true); try { const r = await this.api.post('/integrations/sync'); this.msg.set(`Connected. Synced ${r.vendors} vendors from your ERP.`); this.msgOk.set(true); await this.load(); } catch (e: any) { this.msg.set(e.message); this.msgOk.set(false); } finally { this.syncing.set(false); this.busy.set(false); } void quiet; }
  async disconnect() { await this.api.del('/integrations'); this.active.set(null); this.msg.set('Disconnected. Parakh will use its own vendor list.'); this.msgOk.set(true); await this.load(); }
  async importCsv(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); try { const r = await this.api.upload('/integrations/csv', fd); this.msg.set(`Imported ${r.imported} vendors.`); this.msgOk.set(true); await this.load(); } catch (x: any) { this.msg.set(x.message); this.msgOk.set(false); } }
  async importInsiders(e: Event) { const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return; const fd = new FormData(); fd.append('file', f); try { const r = await this.api.upload('/insiders/import', fd); this.insMsg.set(`Imported ${r.imported} people.`); this.ins.set(await this.api.get('/insiders')); } catch (x: any) { this.insMsg.set(x.message); } }
  async clearInsiders() { await this.api.del('/insiders'); this.ins.set(await this.api.get('/insiders')); this.insMsg.set('Register cleared.'); }
  template() { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' })); a.download = 'insider-register-template.csv'; a.click(); }
  setN(k: string, v: string) { this.n.update((x: any) => ({ ...x, [k]: v })); this.nMsg.set(''); }
  toggleKind(k: string, on: boolean) { this.n.update((x: any) => ({ ...x, kinds: on ? [...new Set([...x.kinds, k])] : x.kinds.filter((y: string) => y !== k) })); }
  async saveN() { try { this.n.set(await this.api.put('/settings/notify', this.n())); this.nMsg.set('Saved.'); } catch (e: any) { this.nMsg.set(e.message); } }
  async testN() { try { await this.saveN(); await this.api.post('/settings/notify/test'); this.nMsg.set('Test alert sent. Check your channel.'); } catch (e: any) { this.nMsg.set(e.message); } }
}
