import { Component, OnInit, inject, signal } from '@angular/core';
import { Api } from '../core';
import { Icon } from '../ui';

const DOCS = [['tax_registration', 'Tax registration'], ['bank_proof', 'Bank proof'], ['incorporation', 'Incorporation certificate'], ['insurance', 'Insurance certificate']];

@Component({
  selector: 'page-policy',
  imports: [Icon],
  template: `
    <header class="rise"><span class="label">Admin</span><h1 class="serif">Policy</h1><p class="muted">Tune Parakh to your appetite for risk. Every verdict records the policy and rule-pack version it used.</p></header>
    @if (p(); as p) {
      <div class="g2">
        <section class="card box rise">
          <h3 class="serif">Matching sensitivity</h3><p class="muted">How alike two vendor names must be before Parakh treats them as the same company.</p>
          <label class="field">Name match threshold <b class="num">{{ p.data.nameSureSimilarity }}</b><input type="range" min="0.8" max="1" step="0.01" [value]="p.data.nameSureSimilarity" (input)="set('nameSureSimilarity', +$any($event.target).value)"/></label>
          <label class="field">Duplicate review band starts at score<input type="number" [value]="p.data.fsLower" (input)="set('fsLower', +$any($event.target).value)"/></label>
          <label class="field">Automatic duplicate above score<input type="number" [value]="p.data.fsUpper" (input)="set('fsUpper', +$any($event.target).value)"/></label>
          <label class="field">Confidence needed to flag adverse media <b class="num">{{ p.data.adverseMediaConfidence }}</b><input type="range" min="0.3" max="0.9" step="0.05" [value]="p.data.adverseMediaConfidence" (input)="set('adverseMediaConfidence', +$any($event.target).value)"/></label>
        </section>
        <section class="card box rise">
          <h3 class="serif">Required documents</h3><p class="muted">Per vendor category. A missing one becomes a precise request to the vendor.</p>
          @for (cat of ['default', 'contractor']; track cat) {
            <span class="label">{{ cat === 'default' ? 'Standard vendor' : 'Contractor' }}</span>
            <div class="checks">@for (d of docs; track d[0]) { <label class="chk"><input type="checkbox" [checked]="p.data.categories[cat]?.includes(d[0])" (change)="toggleDoc(cat, d[0], $any($event.target).checked)"/>{{ d[1] }}</label> }</div>
          }
        </section>
      </div>
      <div class="save"><span class="muted">Policy version <b class="num">{{ p.version }}</b></span><button class="btn gold" (click)="save()" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save policy' }}</button>@if (saved()) { <span class="muted">Saved as version {{ p.version }}.</span> }</div>
    }
    @if (w(); as w) {
      <section class="card box rise law">
        <div class="bh"><div><span class="label"><p-icon name="scale" [size]="12"/> Law of the land</span><h3 class="serif">Rule pack {{ w.rulePack.version }}</h3></div><span class="chip amber">{{ w.rulePack.reviewedBy ? 'Reviewed by ' + w.rulePack.reviewedBy : 'Counsel sign-off pending' }}</span></div>
        <p class="muted">India, United States and United Kingdom. Each rule is versioned code with its legal basis shown on every flag; an AI never interprets the law at run time. {{ w.rulePack.disclaimer }}</p>
        <div class="facts"><div><span class="label">Jurisdictions</span><b>{{ w.rulePack.jurisdictions.join(' · ') }}</b></div><div><span class="label">Effective</span><b>{{ w.rulePack.effective }}</b></div>
          <div><span class="label">Sanctions lists</span><b>OFAC · UN · UK</b></div><div><span class="label">Names screened</span><b class="num">{{ w.lists.size.toLocaleString() }}</b></div><div><span class="label">Lists refreshed</span><b>{{ w.lists.refreshed ? w.lists.refreshed.slice(0, 10) : 'n/a' }}</b></div></div>
        <p class="muted s">The EU consolidated list is not included yet (it needs an access token). Schedule <code>npm run sanctions:refresh</code> daily in production.</p>
      </section>
    }
  `,
  styles: [`
    h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 10px; } header p { margin: 0 0 22px; font-size: 15px; max-width: 700px; }
    .g2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(420px, 1fr)); gap: 18px; } .box { padding: 24px 26px; display: grid; gap: 14px; margin-bottom: 18px; align-content: start; } h3 { font-size: 28px; } .box p { margin: 0; font-size: 13px; line-height: 1.6; } .s { font-size: 12px !important; }
    .checks { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; } .chk { display: flex; align-items: center; gap: 8px; font-weight: 500; } .save { display: flex; justify-content: flex-end; align-items: center; gap: 14px; margin-bottom: 18px; }
    .bh { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; } .label { display: inline-flex; align-items: center; gap: 6px; } .facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: 14px; } .facts div { display: grid; gap: 4px; padding: 12px 14px; border: 1px solid var(--line-2); border-radius: 12px; } code { font: 12px ui-monospace, Consolas, monospace; background: var(--bg-2); padding: 1px 6px; border-radius: 5px; }
  `],
})
export class Policy implements OnInit {
  private api = inject(Api); docs = DOCS;
  p = signal<any>(null); w = signal<any>(null); saving = signal(false); saved = signal(false);
  async ngOnInit() { this.p.set(await this.api.get('/policy')); this.w.set(await this.api.get('/workspace')); }
  set(k: string, v: number) { this.p.update((p) => ({ ...p, data: { ...p.data, [k]: v } })); this.saved.set(false); }
  toggleDoc(cat: string, doc: string, on: boolean) { this.p.update((p) => { const cur: string[] = p.data.categories[cat] ?? []; return { ...p, data: { ...p.data, categories: { ...p.data.categories, [cat]: on ? [...new Set([...cur, doc])] : cur.filter((x) => x !== doc) } } }; }); this.saved.set(false); }
  async save() { this.saving.set(true); this.p.set(await this.api.put('/policy', this.p().data)); this.saving.set(false); this.saved.set(true); }
}
