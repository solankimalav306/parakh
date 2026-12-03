import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Api, TIER, money } from '../core';
import { Bars, Donut, Empty, Purity, Spark } from '../ui';

const TIER_COLOR: Record<string, string> = { rule: '#8e8171', match: '#6f8aa6', 'local-ai': '#e2bf66', agent: '#ff9a3c', llm: '#d4455d', human: '#cdc2b0' };
const FLAG_LABEL: Record<string, string> = {
  MISSING_DOC: 'Missing document', WRONG_DOC: 'Wrong document', EXPIRED_DOC: 'Expired document', BANK_SHARED_WITH_OTHER_VENDOR: 'Bank account shared with another vendor', BANK_DETAILS_CHANGED: 'Bank details changed',
  BANK_HOLDER_MISMATCH: 'Account holder mismatch', ADVERSE_MEDIA: 'Adverse media', ADVERSE_MEDIA_UNSURE: 'Possible adverse media', DOCUMENT_TAMPERING: 'Hidden instructions in a document', REGISTRY_NOT_FOUND: 'Not in registry',
  SANCTIONS_MATCH: 'Sanctions match', SANCTIONS_POTENTIAL: 'Possible sanctions match', DUPLICATE_VENDOR: 'Duplicate vendor', LOOKALIKE_VENDOR: 'Look-alike vendor', CONFLICT_OF_INTEREST: 'Conflict of interest',
  POSSIBLE_CONFLICT: 'Possible conflict', BANK_SHARED_WITH_INSIDER: 'Bank account of an insider', NEW_DOMAIN: 'Brand-new domain', DIGITAL_FOOTPRINT_SUSPICIOUS: 'Suspicious digital footprint', MSME_45_DAY: 'MSME 45-day rule', GSTIN_INVALID: 'Invalid GSTIN', BANK_HOLDER_PARTIAL: 'Holder partly matches',
};
const AGENT_NAME: Record<string, string> = { media: 'Adverse-media agent', sanctions: 'Sanctions analyst', footprint: 'Digital-footprint agent' };

@Component({
  selector: 'page-analytics',
  imports: [Spark, Bars, Donut, Purity, Empty, DecimalPipe],
  template: `
    <header class="head rise">
      <div><span class="label">Analytics</span><h1 class="serif">What the assay is <span class="gold-text">saving you</span></h1></div>
      <div class="ctl"><div class="seg">@for (r of ranges; track r) { <button [class.on]="days() === r" (click)="setDays(r)">{{ r }}d</button> }</div>
        <div class="seg"><button [class.on]="scope() === 'live'" (click)="setScope('live')">Live</button><button [class.on]="scope() === 'sandbox'" (click)="setScope('sandbox')">Sandbox</button></div></div>
    </header>

    @if (d(); as d) {
      @if (!d.totals.total) { <section class="card rise"><p-empty title="No cases in this period">Analytics appear as cases are assayed. Switch to Sandbox to see a populated example.</p-empty></section> }
      @else {
        <section class="tiles rise">
          <div class="card tile"><span class="label">Cases assayed</span><b class="serif num">{{ d.totals.total }}</b><p-spark [data]="counts()"/></div>
          <div class="card tile"><span class="label">Cleared with no human</span><b class="serif num gold-text">{{ pct(d.totals.approved, d.totals.total) }}</b><em class="muted">{{ d.totals.approved }} approved automatically</em></div>
          <div class="card tile"><span class="label">Median time to verdict</span><b class="serif num">{{ d.totals.median_seconds | number: '1.0-1' }}<small>s</small></b><em class="muted">documents in, verdict out</em></div>
          <div class="card tile"><span class="label">Cost per vendor</span><b class="serif num">{{ money(d.totals.avg_cost) }}</b><em class="muted">{{ d.totals.avg_llm_calls | number: '1.0-1' }} AI calls on average</em></div>
          <div class="card tile"><span class="label">Average purity</span><b class="serif num gold-text">{{ karatAvg() }}<small>K</small></b><p-purity [value]="d.totals.avg_purity" [compact]="true"/></div>
        </section>

        <div class="g2">
          <section class="card box rise"><h3 class="serif">Cases over time</h3><p class="muted">Approved, pending and rejected, per day.</p><p-bars [data]="d.series"/>
            <div class="lg"><span><i class="a"></i>Approved</span><span><i class="p"></i>Pending</span><span><i class="r"></i>Rejected</span></div></section>
          <section class="card box rise"><h3 class="serif">Verdict mix</h3><p class="muted">Where cases ended up.</p>
            <div class="dn"><p-donut [items]="mix()" [size]="150"/><ul class="lg2">@for (m of mix(); track m.label) { <li><i [style.background]="m.color"></i>{{ m.label }} <b class="num">{{ m.value }}</b></li> }</ul></div></section>
        </div>

        <div class="g3">
          <section class="card box rise"><h3 class="serif">Who settled each step</h3><p class="muted">Cheapest method first. AI is the exception.</p>
            <div class="stack">@for (t of d.tiers; track t.tier) { <span [style.flex]="t.n" [style.background]="color(t.tier)" [title]="tier(t.tier) + ': ' + t.n"></span> }</div>
            <ul class="lg2">@for (t of d.tiers; track t.tier) { <li><i [style.background]="color(t.tier)"></i>{{ tier(t.tier) }} <b class="num">{{ t.n }}</b></li> }</ul></section>
          <section class="card box rise"><h3 class="serif">Agent activity</h3><p class="muted">Investigations run and tools used.</p>
            @for (a of d.agents; track a.agent) { <div class="kv"><span>{{ agentName(a.agent) }}</span><b class="num">{{ a.runs }} cases · {{ a.tool_calls }} tool calls</b></div> } @empty { <p class="muted">No agent activity. Add an AI key under Agents &amp; plan.</p> }</section>
          <section class="card box rise"><h3 class="serif">AI economics</h3><p class="muted">What intelligence costs here.</p>
            <div class="kv"><span>Provider</span><b>{{ d.llmProvider === 'none' ? 'None (rules only)' : d.llmProvider }}</b></div><div class="kv"><span>Model calls</span><b class="num">{{ d.llm.calls }}</b></div>
            <div class="kv"><span>Replayed from cache</span><b class="num">{{ d.llm.cache_hits }}</b></div><div class="kv"><span>Total spend</span><b class="num">{{ money(d.llm.cost) }}</b></div></section>
        </div>

        <div class="g3">
          <section class="card box rise"><h3 class="serif">What flags most</h3>@for (f of d.flags; track f.code + f.severity) { <div class="bar"><span>{{ flagLabel(f.code) }}</span><div class="track"><div class="fill" [class.hi]="f.severity === 'critical' || f.severity === 'high'" [style.width.%]="(f.n / maxFlag()) * 100"></div></div><b class="num">{{ f.n }}</b></div> }</section>
          <section class="card box rise"><h3 class="serif">Why vendors get stuck</h3><p class="muted">What your team would otherwise chase by email.</p>@for (f of d.vendorReasons; track f.code) { <div class="bar"><span>{{ flagLabel(f.code) }}</span><div class="track"><div class="fill" [style.width.%]="(f.n / maxReason()) * 100"></div></div><b class="num">{{ f.n }}</b></div> } @empty { <p class="muted">Nothing yet.</p> }</section>
          <section class="card box rise"><h3 class="serif">How Parakh learns</h3><p class="muted">Every override and dismissal is a labelled example.</p>@for (o of d.overrides; track o.code + o.action) { <div class="kv"><span>{{ o.code === '(status override)' ? 'Verdicts changed by reviewers' : flagLabel(o.code) + ' dismissed' }}</span><b class="num">{{ o.n }}</b></div> } @empty { <p class="muted">No reviewer feedback yet.</p> }</section>
        </div>
      }
    }
  `,
  styles: [`
    .head { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; flex-wrap: wrap; margin-bottom: 24px; } h1 { font-size: clamp(36px, 4vw, 54px); margin: 8px 0 0; } .ctl { display: flex; gap: 10px; flex-wrap: wrap; }
    .seg { display: inline-flex; padding: 4px; border: 1px solid var(--line); border-radius: 999px; } .seg button { background: none; border: 0; padding: 6px 14px; border-radius: 999px; color: var(--ink-2); font-weight: 550; font-size: 12.5px; } .seg button.on { background: var(--gold-grad); color: var(--gold-ink); }
    .tiles { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 14px; } .tile { padding: 18px 20px; display: grid; gap: 6px; align-content: start; } .tile b { font-size: 46px; line-height: 1; font-weight: 600; } .tile b small { font-size: 22px; } .tile em { font-style: normal; font-size: 12px; }
    .g2 { display: grid; grid-template-columns: 1.6fr 1fr; gap: 14px; margin-bottom: 14px; } .g3 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; margin-bottom: 14px; }
    .box { padding: 22px; } .box h3 { font-size: 24px; } .box p { margin: 4px 0 14px; font-size: 12.5px; }
    .lg { display: flex; gap: 18px; margin-top: 10px; font-size: 12px; color: var(--ink-2); } .lg span { display: flex; align-items: center; gap: 7px; } .lg i, .lg2 i { width: 10px; height: 10px; border-radius: 3px; display: inline-block; } .a { background: var(--gold); } .p { background: var(--amber); } .r { background: var(--ruby-2); }
    .dn { display: flex; gap: 22px; align-items: center; flex-wrap: wrap; } .lg2 { list-style: none; padding: 0; margin: 0; display: grid; gap: 8px; font-size: 13px; } .lg2 li { display: flex; align-items: center; gap: 9px; } .lg2 b { margin-left: auto; padding-left: 14px; }
    .stack { display: flex; height: 14px; border-radius: 8px; overflow: hidden; gap: 2px; margin-bottom: 14px; } .stack span { min-width: 4px; }
    .bar { display: grid; grid-template-columns: 1fr 100px 28px; gap: 12px; align-items: center; padding: 6px 0; font-size: 12.5px; } .track { background: var(--line-2); height: 7px; border-radius: 6px; overflow: hidden; } .fill { height: 100%; background: var(--gold-grad); border-radius: 6px; } .fill.hi { background: var(--ruby-2); } .bar b { text-align: right; }
    .kv { display: flex; justify-content: space-between; gap: 12px; padding: 10px 0; border-bottom: 1px solid var(--line-3); font-size: 13px; } .kv:last-child { border: 0; }
    @media (max-width: 960px) { .g2 { grid-template-columns: 1fr; } }
  `],
})
export class Analytics implements OnInit {
  private api = inject(Api);
  ranges = [7, 30, 90]; money = money; tier = (t: string) => TIER[t] ?? t; color = (t: string) => TIER_COLOR[t] ?? '#888';
  agentName = (a: string) => AGENT_NAME[a] ?? a; flagLabel = (c: string) => FLAG_LABEL[c] ?? c.replace(/_/g, ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase());
  d = signal<any>(null); days = signal(30); scope = signal<'live' | 'sandbox'>('live');
  pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) + '%' : '–');
  counts = computed(() => (this.d()?.series ?? []).map((x: any) => x.n));
  karatAvg = computed(() => Math.round(((this.d()?.totals.avg_purity ?? 0) / 999) * 240) / 10);
  mix = computed(() => { const m: Record<string, number> = {}; for (const s of this.d()?.byStatus ?? []) m[s.status] = s.n; return [
    { label: 'Approved', value: m['approved'] ?? 0, color: '#d4af5a' }, { label: 'Awaiting vendor', value: m['pending_vendor'] ?? 0, color: '#6f8aa6' },
    { label: 'Under review', value: m['pending_review'] ?? 0, color: '#e0883a' }, { label: 'Rejected', value: m['rejected'] ?? 0, color: '#d4455d' } ]; });
  maxFlag = computed(() => Math.max(1, ...(this.d()?.flags ?? []).map((x: any) => x.n)));
  maxReason = computed(() => Math.max(1, ...(this.d()?.vendorReasons ?? []).map((x: any) => x.n)));
  async ngOnInit() { await this.load(); }
  async load() { this.d.set(await this.api.get(`/insights?scope=${this.scope()}&days=${this.days()}`)); }
  async setDays(d: number) { this.days.set(d); await this.load(); }
  async setScope(s: 'live' | 'sandbox') { this.scope.set(s); await this.load(); }
}
