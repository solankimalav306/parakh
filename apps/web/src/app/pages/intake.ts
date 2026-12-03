import { Component, OnInit, inject, signal } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { API } from '../core';
import { Crystal, Icon, Logo } from '../ui';

const TYPES = [['tax_registration', 'Tax registration (GST certificate, W-9 or VAT certificate)'], ['bank_proof', 'Bank letter or cancelled cheque'], ['incorporation', 'Certificate of incorporation'], ['msme', 'MSME (Udyam) certificate'], ['insurance', 'Insurance certificate']];

/** Public vendor-facing page. No sign-in: access is by the private link. */
@Component({
  selector: 'page-intake',
  imports: [Logo, Crystal, Icon],
  template: `
    <div class="wrap">
      <header><p-logo [size]="30"/><span class="muted">Supplier onboarding</span></header>
      @if (!valid()) { <section class="card box"><h2 class="serif">This link is not valid</h2><p class="muted">Ask the company that invited you for a new link.</p></section> }
      @else if (ref()) {
        <section class="card box done rise"><p-crystal [size]="120"/><span class="label">Received</span><h2 class="serif">Thank you, we have your documents.</h2>
          <p class="muted">Your reference is <b class="ref">{{ ref() }}</b>. Keep it: you can check your status below at any time.</p>
          <div class="st card"><span class="label">Status</span><b class="serif">{{ status() || 'We are checking your documents' }}</b>@if (needs()) { <pre>{{ needs() }}</pre> }
            <button class="btn" (click)="refresh()">Refresh status</button></div></section>
      } @else {
        <section class="hero rise"><span class="label">{{ workspace() }}</span><h1 class="serif">Become a <span class="gold-text">supplier</span></h1>
          <p class="muted">Tell us about your business and upload your documents. It takes about five minutes, and we will tell you straight away if anything is missing.</p></section>
        <form class="card form rise" (submit)="submit($event)">
          <div class="g">
            <label class="field w2">Registered business name<input [value]="f().legalName" (input)="up('legalName', $any($event.target).value)" required/></label>
            <label class="field">Country<select [value]="f().country" (change)="up('country', $any($event.target).value)"><option value="UK">United Kingdom</option><option value="IN">India</option><option value="US">United States</option></select></label>
            <label class="field">{{ f().country === 'IN' ? 'GSTIN' : f().country === 'US' ? 'EIN' : 'VAT number' }}<input [value]="f().taxId" (input)="up('taxId', $any($event.target).value)"/></label>
            @if (f().country === 'IN') { <label class="field">PAN<input [value]="f().pan" (input)="up('pan', $any($event.target).value)"/></label> }
            <label class="field">{{ f().country === 'IN' ? 'CIN' : 'Company registration number' }}<input [value]="f().companyNo" (input)="up('companyNo', $any($event.target).value)"/></label>
            <label class="field w2">Registered address<input [value]="f().address" (input)="up('address', $any($event.target).value)"/></label>
            <label class="field">Your name<input [value]="f().contactName" (input)="up('contactName', $any($event.target).value)" required/></label>
            <label class="field">Your email<input type="email" [value]="f().email" (input)="up('email', $any($event.target).value)" required/></label>
            <label class="field">Bank account number<input [value]="f().acct" (input)="up('acct', $any($event.target).value)"/></label>
            <label class="field">{{ f().country === 'IN' ? 'IFSC' : f().country === 'US' ? 'Routing number' : 'Sort code' }}<input [value]="f().code" (input)="up('code', $any($event.target).value)"/></label>
            <label class="field w2">Name on the bank account<input [value]="f().holder" (input)="up('holder', $any($event.target).value)"/></label>
            @if (f().country === 'IN') { <label class="chk w2"><input type="checkbox" (change)="up('msme', $any($event.target).checked)"/>We are a registered MSME</label> }
          </div>
          <span class="label">Documents</span>
          @for (row of rows(); track $index; let i = $index) {
            <div class="file"><select [value]="row.type" (change)="setRow(i, 'type', $any($event.target).value)">@for (t of types; track t[0]) { <option [value]="t[0]">{{ t[1] }}</option> }</select>
              <label class="drop" [class.has]="row.file"><p-icon [name]="row.file ? 'check' : 'upload'" [size]="16"/><span>{{ row.file?.name || 'Choose a PDF, photo or scan' }}</span><input type="file" accept=".pdf,.png,.jpg,.jpeg" hidden (change)="setRow(i, 'file', $any($event.target).files[0])"/></label></div>
          }
          <div><button type="button" class="btn ghost sm" (click)="addRow()"><p-icon name="plus" [size]="14"/>Add another document</button></div>
          @if (err()) { <p class="err">{{ err() }}</p> }
          <button class="btn gold big" [disabled]="busy()">{{ busy() ? 'Sending…' : 'Submit for review' }}</button>
          <p class="muted fine"><p-icon name="lock" [size]="12"/> Your documents are encrypted in transit and used only to verify your business.</p>
        </form>
      }
    </div>
  `,
  styles: [`
    .wrap { max-width: 820px; margin: 0 auto; padding: 28px 22px 80px; } header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 40px; }
    .hero h1 { font-size: clamp(46px, 7vw, 76px); margin: 10px 0 12px; } .hero p { max-width: 560px; font-size: 16px; line-height: 1.65; margin: 0 0 26px; }
    .form { padding: 30px 32px; display: grid; gap: 18px; } .g { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; } .w2 { grid-column: 1 / -1; } .chk { display: flex; align-items: center; gap: 8px; font-weight: 500; }
    .file { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .drop { display: flex; align-items: center; gap: 10px; padding: 10px 14px; border: 1px dashed var(--line); border-radius: 10px; color: var(--ink-2); cursor: pointer; min-width: 0; } .drop span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; } .drop:hover, .drop.has { border-color: var(--gold); color: var(--gold-2); }
    .big { padding: 14px; font-size: 14px; } .err { color: var(--ruby-2); margin: 0; } .fine { font-size: 12px; margin: 0; display: flex; gap: 6px; align-items: center; }
    .box { padding: 40px; text-align: center; display: grid; gap: 12px; justify-items: center; } .box h2 { font-size: 38px; } .box p { margin: 0; max-width: 460px; } .ref { font-family: ui-monospace, Consolas, monospace; color: var(--gold-2); letter-spacing: .08em; }
    .st { padding: 20px 24px; display: grid; gap: 10px; text-align: left; width: min(520px, 100%); margin-top: 10px; } .st b { font-size: 24px; } pre { margin: 0; white-space: pre-wrap; font: 450 13px/1.65 var(--sans); background: var(--bg-2); padding: 14px; border-radius: 10px; }
    @media (max-width: 720px) { .g, .file { grid-template-columns: 1fr; } .form { padding: 22px; } }
  `],
})
export class Intake implements OnInit {
  private route = inject(ActivatedRoute); token = '';
  types = TYPES;
  workspace = signal(''); valid = signal(true); ref = signal(''); status = signal(''); needs = signal('');
  f = signal<any>({ legalName: '', country: 'UK', taxId: '', pan: '', companyNo: '', address: '', contactName: '', email: '', acct: '', code: '', holder: '', msme: false });
  rows = signal<{ type: string; file?: File }[]>([{ type: 'tax_registration' }, { type: 'bank_proof' }, { type: 'incorporation' }]); busy = signal(false); err = signal('');
  async ngOnInit() {
    this.token = this.route.snapshot.paramMap.get('token') ?? '';
    const r = await fetch(`${API}/intake/${this.token}`); if (!r.ok) { this.valid.set(false); return; } this.workspace.set((await r.json()).workspace);
    try { const saved = localStorage.getItem('parakh-ref-' + this.token); if (saved) { this.ref.set(saved); this.refresh(); } } catch { /* ignore */ }
  }
  up(k: string, v: any) { this.f.update((f) => ({ ...f, [k]: v })); }
  addRow() { this.rows.update((r) => [...r, { type: 'insurance' }]); }
  setRow(i: number, k: 'type' | 'file', v: any) { this.rows.update((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x))); }
  async submit(e: Event) {
    e.preventDefault(); const f = this.f(); const files = this.rows().filter((r) => r.file);
    if (!f.legalName || !f.contactName || !f.email) { this.err.set('Please fill in your business name, your name and your email.'); return; }
    if (!files.length) { this.err.set('Please attach at least one document.'); return; }
    this.err.set(''); this.busy.set(true);
    const form = { legalName: f.legalName, country: f.country, taxId: f.taxId, pan: f.pan, companyNo: f.companyNo, address: f.address, email: f.email, contactName: f.contactName, claimsMsme: !!f.msme, category: 'default', bank: { accountNumber: f.acct, code: f.code, holder: f.holder } };
    const fd = new FormData(); fd.append('form', JSON.stringify(form)); const types: Record<string, string> = {};
    for (const r of files) { fd.append('files', r.file!, r.file!.name); types[r.file!.name] = r.type; } fd.append('types', JSON.stringify(types));
    try {
      const r = await fetch(`${API}/intake/${this.token}`, { method: 'POST', body: fd }); const j = await r.json();
      if (!r.ok) throw new Error(Array.isArray(j.message) ? j.message.join(', ') : j.message);
      this.ref.set(j.reference); try { localStorage.setItem('parakh-ref-' + this.token, j.reference); } catch { /* ignore */ } setTimeout(() => this.refresh(), 3000);
    } catch (x: any) { this.err.set(x.message); } finally { this.busy.set(false); }
  }
  async refresh() { const r = await fetch(`${API}/intake/${this.token}/status/${this.ref()}`); if (r.ok) { const j = await r.json(); this.status.set(j.status); this.needs.set(j.needs ?? ''); } }
}
