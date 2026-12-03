import { Component, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api } from '../core';
import { Icon } from '../ui';

const TYPES = [['tax_registration', 'Tax registration (GST / W-9 / VAT)'], ['bank_proof', 'Bank proof'], ['incorporation', 'Certificate of incorporation'], ['msme', 'MSME (Udyam) certificate'], ['insurance', 'Insurance certificate']];

@Component({
  selector: 'page-new-case',
  imports: [Icon],
  template: `
    <header class="rise"><span class="label">New case</span><h1 class="serif">Start an assay</h1><p class="muted">Upload the vendor's documents (PDF, or a photo or scan) and the details they gave you. Parakh reads everything, runs the checks, and returns a verdict.</p></header>
    <form class="card form rise" (submit)="submit($event)">
      <div class="seg"><button type="button" [class.on]="kind() === 'new'" (click)="kind.set('new')">New vendor</button><button type="button" [class.on]="kind() === 'bank_change'" (click)="kind.set('bank_change')">Bank-detail change</button></div>
      <div class="g">
        <label class="field w2">Legal name<input [value]="f().legalName" (input)="up('legalName', $any($event.target).value)" required/></label>
        <label class="field">Country<select [value]="f().country" (change)="up('country', $any($event.target).value)"><option value="UK">United Kingdom</option><option value="IN">India</option><option value="US">United States</option></select></label>
        <label class="field">{{ f().country === 'IN' ? 'GSTIN' : f().country === 'US' ? 'EIN' : 'VAT number' }}<input [value]="f().taxId" (input)="up('taxId', $any($event.target).value)"/></label>
        @if (f().country === 'IN') { <label class="field">PAN<input [value]="f().pan" (input)="up('pan', $any($event.target).value)"/></label> }
        <label class="field">{{ f().country === 'IN' ? 'CIN' : 'Company number' }}<input [value]="f().companyNo" (input)="up('companyNo', $any($event.target).value)"/></label>
        <label class="field w2">Registered address<input [value]="f().address" (input)="up('address', $any($event.target).value)"/></label>
        <label class="field">Contact name<input [value]="f().contactName" (input)="up('contactName', $any($event.target).value)"/></label>
        <label class="field">Contact email<input type="email" [value]="f().email" (input)="up('email', $any($event.target).value)"/></label>
        <label class="field">Account number<input [value]="f().acct" (input)="up('acct', $any($event.target).value)"/></label>
        <label class="field">{{ f().country === 'IN' ? 'IFSC' : f().country === 'US' ? 'Routing number' : 'Sort code' }}<input [value]="f().code" (input)="up('code', $any($event.target).value)"/></label>
        <label class="field">Account holder<input [value]="f().holder" (input)="up('holder', $any($event.target).value)"/></label>
        @if (f().country === 'IN') { <label class="chk"><input type="checkbox" (change)="up('msme', $any($event.target).checked)"/>Claims MSME status</label> }
      </div>
      <span class="label">Documents</span>
      @for (row of rows(); track $index; let i = $index) {
        <div class="file"><select [value]="row.type" (change)="setRow(i, 'type', $any($event.target).value)">@for (t of types; track t[0]) { <option [value]="t[0]">{{ t[1] }}</option> }</select>
          <input type="file" accept=".pdf,.png,.jpg,.jpeg" (change)="setRow(i, 'file', $any($event.target).files[0])"/></div>
      }
      <div><button type="button" class="btn ghost sm" (click)="addRow()"><p-icon name="plus" [size]="14"/>Add a document</button></div>
      @if (err()) { <p class="err">{{ err() }}</p> }
      <div class="act"><button class="btn gold" [disabled]="busy()">{{ busy() ? 'Starting…' : 'Start the assay' }}</button></div>
    </form>
  `,
  styles: [`
    h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 10px; } header p { max-width: 640px; margin: 0 0 22px; font-size: 15px; } .form { padding: 28px 30px; display: grid; gap: 18px; max-width: 920px; }
    .seg { display: inline-flex; padding: 4px; border: 1px solid var(--line); border-radius: 999px; width: fit-content; } .seg button { background: none; border: 0; padding: 8px 18px; border-radius: 999px; color: var(--ink-2); font-weight: 550; } .seg button.on { background: var(--gold-grad); color: var(--gold-ink); }
    .g { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; } .w2 { grid-column: 1 / -1; } .chk { display: flex; align-items: center; gap: 8px; font-weight: 500; } .file { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; } .err { color: var(--ruby-2); margin: 0; } .act { display: flex; justify-content: flex-end; }
    @media (max-width: 720px) { .g, .file { grid-template-columns: 1fr; } }
  `],
})
export class NewCase {
  private api = inject(Api); private router = inject(Router); types = TYPES;
  kind = signal<'new' | 'bank_change'>('new');
  f = signal<any>({ legalName: '', country: 'UK', taxId: '', pan: '', companyNo: '', address: '', contactName: '', email: '', acct: '', code: '', holder: '', msme: false });
  rows = signal<{ type: string; file?: File }[]>([{ type: 'tax_registration' }, { type: 'bank_proof' }]); busy = signal(false); err = signal('');
  up(k: string, v: any) { this.f.update((f) => ({ ...f, [k]: v })); }
  addRow() { this.rows.update((r) => [...r, { type: 'incorporation' }]); }
  setRow(i: number, k: 'type' | 'file', v: any) { this.rows.update((r) => r.map((x, j) => (j === i ? { ...x, [k]: v } : x))); }
  async submit(e: Event) {
    e.preventDefault(); const f = this.f(); const files = this.rows().filter((r) => r.file);
    if (!files.length) { this.err.set('Add at least one document.'); return; }
    this.err.set(''); this.busy.set(true);
    const form = { legalName: f.legalName, country: f.country, taxId: f.taxId, pan: f.pan, companyNo: f.companyNo, address: f.address, email: f.email, contactName: f.contactName, claimsMsme: !!f.msme, category: 'default', bank: { accountNumber: f.acct, code: f.code, holder: f.holder } };
    const fd = new FormData(); fd.append('kind', this.kind()); fd.append('form', JSON.stringify(form));
    const types: Record<string, string> = {}; for (const r of files) { fd.append('files', r.file!, r.file!.name); types[r.file!.name] = r.type; } fd.append('types', JSON.stringify(types));
    try { const { runId } = await this.api.upload('/submissions', fd); this.router.navigate(['/cases', runId]); } catch (x: any) { this.err.set(x.message); this.busy.set(false); }
  }
}
