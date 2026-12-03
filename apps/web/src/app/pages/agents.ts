import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { Api, Auth } from '../core';
import { Icon } from '../ui';

const AGENT_ICON: Record<string, string> = { media: 'globe', sanctions: 'shield', footprint: 'link' };

@Component({
  selector: 'page-agents',
  imports: [Icon],
  template: `
    <header class="rise"><span class="label">Intelligence</span><h1 class="serif">Agents <span class="gold-text">&amp; plan</span></h1>
      <p class="muted">The agents investigate; fixed rules decide. This page is drawn from the compiled workflow, so it is exactly what runs.</p></header>

    <section class="card model rise">
      <div class="mh"><div><span class="label">AI model</span><h3 class="serif">{{ llm()?.provider === 'none' ? 'No model connected' : label(llm()?.provider) }}</h3></div>
        <span class="chip" [class.saffron]="llm()?.provider !== 'none'">{{ llm()?.provider === 'none' ? 'Rules and local models only' : llm()?.model }}</span></div>
      @if (auth.isAdmin()) {
        <p class="muted">Optional. With no model, every check still runs on rules and local models. A model switches on the agents. Only redacted, public information is ever sent.</p>
        <div class="g">
          <label class="field">Provider<select [value]="f().provider" (change)="pick($any($event.target).value)"><option value="none">None (rules only)</option><option value="gemini">Google Gemini</option><option value="openai">OpenAI-compatible (OpenAI, OpenRouter, vLLM)</option><option value="ollama">Ollama (runs on your machine)</option></select></label>
          @if (f().provider !== 'none') { <label class="field">Model<input [value]="f().model" (input)="up('model', $any($event.target).value)" [placeholder]="defaults()[f().provider]"/></label> }
          @if (f().provider === 'gemini' || f().provider === 'openai') { <label class="field">API key<input type="password" autocomplete="off" [value]="f().apiKey" (input)="up('apiKey', $any($event.target).value)" [placeholder]="llm()?.hasKey && llm()?.provider === f().provider ? llm()?.keyHint + ' saved. Leave blank to keep it.' : 'Paste your key'"/></label> }
          @if (f().provider === 'openai' || f().provider === 'ollama') { <label class="field">Base URL<input [value]="f().baseUrl" (input)="up('baseUrl', $any($event.target).value)" [placeholder]="f().provider === 'ollama' ? 'http://localhost:11434' : 'https://api.openai.com/v1'"/></label> }
        </div>
        @if (f().provider === 'gemini') { <p class="note">Google's free tier may use submitted content to improve its products. Parakh sends redacted, public-only text, but for real vendor data use a paid key or a local model.</p> }
        <div class="row"><button class="btn gold" (click)="saveLlm()" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save' }}</button><button class="btn" (click)="test()" [disabled]="testing() || f().provider === 'none'">{{ testing() ? 'Testing…' : 'Test connection' }}</button>
          @if (llm()?.hasKey && f().provider === llm()?.provider) { <button class="btn ghost danger" (click)="clearKey()">Remove saved key</button> } @if (savedMsg()) { <span class="muted">{{ savedMsg() }}</span> }</div>
        @if (result(); as r) { <div class="res" [class.bad]="!r.ok">@if (r.ok) { <b>Connected.</b> {{ r.model }} answered in {{ r.ms }} ms. } @else { <b>Not working.</b> {{ r.error }} }</div>}
        <p class="muted s">The key is encrypted at rest, applies instantly, and is never sent back to the browser. {{ llm()?.source === 'env' ? 'Currently read from the server environment.' : '' }}</p>
      } @else { <p class="muted">Only an administrator can change the model.</p> }
    </section>

    @if (d(); as d) {
      <section class="cards rise">
        @for (a of d.agents; track a.id) {
          <article class="card ag" [class.off]="!on(a.id)">
            <div class="ah"><span class="ai"><p-icon [name]="icon(a.id)" [size]="18"/></span>
              @if (auth.isAdmin()) { <label class="sw"><input type="checkbox" [checked]="on(a.id)" (change)="toggleAgent(a.id, $any($event.target).checked)"/><i></i></label> }</div>
            <h3 class="serif">{{ a.name }}</h3><p class="muted">{{ a.goal }}</p>
            <div class="tools">@for (t of a.tools; track t) { <code>{{ t }}</code> }</div>
            <em class="muted out">Reports: {{ a.output }}</em>
          </article>
        }
      </section>

      <section class="card box rise">
        <div class="bh"><div><span class="label">How agents are kept safe</span><h3 class="serif">Guardrails</h3></div>
          @if (auth.isAdmin()) { <label class="field steps">Tool steps per agent: <b class="num">{{ policy()?.data.agents?.maxSteps ?? 5 }}</b><input type="range" min="2" max="8" [value]="policy()?.data.agents?.maxSteps ?? 5" (change)="setSteps(+$any($event.target).value)"/></label> }</div>
        <ul class="guards">@for (g of d.agentGuards; track g) { <li>{{ g }}</li> }</ul>
      </section>

      <section class="rise"><div class="label" style="margin:26px 0 14px">The full plan</div>
        <div class="flow">
          @for (lv of levels(); track $index; let i = $index) {
            @if (i > 0) { <div class="link"><span class="ln"></span>@if (lv.length > 1) { <span class="label">{{ lv.length }} in parallel</span> }</div> }
            <div class="level" [class.par]="lv.length > 1">
              @for (id of lv; track id) {
                @let s = stage(id);
                <button class="card node" [class.aiy]="s.ai !== 'never'" [class.on]="sel() === id" (click)="sel.set(sel() === id ? '' : id)">
                  <div class="top"><span class="n num">{{ index(id) }}</span><b class="serif t">{{ s.label }}</b><span class="chip" [class.saffron]="s.ai !== 'never'">{{ s.ai === 'never' ? 'Never AI' : 'AI if unsure' }}</span></div>
                  <div class="muted p">{{ s.purpose }}</div>
                  @if (sel() === id) {
                    <ol class="cas">@for (c of s.cascade; track c.step) { <li><span class="cost" [class]="'cost ' + c.cost">{{ c.cost === 'free' ? 'Free' : c.cost === 'local' ? 'Local' : 'AI' }}</span>{{ c.step }}</li> }</ol>
                    @if (s.aiWhen) { <div class="when"><b>AI is used when:</b> {{ s.aiWhen }}</div> }
                    <ul class="gl">@for (g of s.guards; track g) { <li>{{ g }}</li> }</ul>
                  }
                </button>
              }
            </div>
          }
        </div>
      </section>

      <section class="card box rise"><span class="label">Every place AI can run</span>
        <table><thead><tr><th>Where</th><th>Role</th><th>Asked to</th><th>Only when</th></tr></thead><tbody>@for (t of d.aiTouchpoints; track t.id) { <tr><td><b>{{ t.stage }}</b></td><td class="muted">{{ t.role }}</td><td>{{ t.output }}</td><td class="muted">{{ t.trigger }}</td></tr> }</tbody></table>
        <p class="muted s">Always: redacted input, temperature 0, schema-checked answers, content-addressed cache, per-run budget, exact payload logged on each case's Privacy tab.</p></section>
    }
  `,
  styles: [`
    h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 10px; } header p { max-width: 700px; margin: 0 0 22px; font-size: 15px; }
    .model { padding: 24px 26px; display: grid; gap: 16px; margin-bottom: 18px; } .mh { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; } .mh h3 { font-size: 30px; margin-top: 4px; } .model p { margin: 0; font-size: 13px; }
    .g { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 18px; } .row { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .note { background: rgba(212,175,90,.1); color: var(--gold-2) !important; padding: 11px 15px; border-radius: 12px; } .res { padding: 11px 15px; border-radius: 12px; background: rgba(212,175,90,.1); color: var(--gold-2); font-size: 13px; } .res.bad { background: var(--ruby-soft); color: var(--ruby-2); } .s { font-size: 12px !important; }
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 14px; margin-bottom: 18px; } .ag { padding: 22px; display: grid; gap: 10px; align-content: start; } .ag.off { opacity: .5; } .ag h3 { font-size: 26px; } .ag p { margin: 0; font-size: 13px; line-height: 1.6; }
    .ah { display: flex; justify-content: space-between; align-items: center; } .ai { width: 40px; height: 40px; border-radius: 12px; display: grid; place-items: center; background: var(--saffron-soft); color: var(--saffron); }
    .tools { display: flex; gap: 6px; flex-wrap: wrap; } code { font: 11.5px ui-monospace, Consolas, monospace; background: var(--bg-2); border: 1px solid var(--line-2); padding: 3px 9px; border-radius: 7px; } .out { font-size: 12px; font-style: normal; }
    .sw { position: relative; width: 42px; height: 24px; display: inline-block; } .sw input { opacity: 0; position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; cursor: pointer; z-index: 2; } .sw i { position: absolute; inset: 0; border-radius: 999px; background: var(--surface-3); border: 1px solid var(--line); transition: .2s; } .sw i::after { content: ''; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--ink-2); transition: .2s; } .sw input:checked + i { background: var(--gold-grad); border-color: transparent; } .sw input:checked + i::after { left: 21px; background: var(--gold-ink); }
    .box { padding: 22px 26px; margin-bottom: 18px; display: grid; gap: 12px; } .bh { display: flex; justify-content: space-between; align-items: flex-end; gap: 20px; flex-wrap: wrap; } .bh h3 { font-size: 26px; margin-top: 4px; } .steps { width: 260px; }
    .guards { margin: 0; padding-left: 18px; display: grid; gap: 7px; color: var(--ink-2); }
    .flow { display: grid; justify-items: center; margin-bottom: 26px; } .level { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 12px; width: min(100%, 1100px); align-items: start; } .level:not(.par) { width: min(100%, 580px); }
    .link { display: grid; justify-items: center; gap: 4px; padding: 7px 0; } .ln { width: 2px; height: 20px; background: linear-gradient(var(--gold-2), var(--gold-3)); }
    .node { text-align: left; padding: 15px 16px; display: grid; gap: 8px; align-content: start; width: 100%; transition: border-color .15s; } .node:hover, .node.on { border-color: var(--gold); } .node.aiy { box-shadow: 0 0 0 1px rgba(255,154,60,.25), var(--shadow); }
    .top { display: flex; gap: 9px; align-items: center; flex-wrap: wrap; } .t { font-size: 18px; flex: 1; min-width: 110px; } .n { width: 22px; height: 22px; border-radius: 50%; background: var(--gold-grad); color: var(--gold-ink); display: grid; place-items: center; font-size: 11px; font-weight: 700; flex: none; } .p { font-size: 12.5px; }
    .cas { margin: 4px 0 0; padding: 0; list-style: none; display: grid; gap: 7px; font-size: 12.5px; } .cost { display: inline-block; font-size: 10px; font-weight: 700; letter-spacing: .06em; text-transform: uppercase; padding: 1px 8px; border-radius: 999px; margin-right: 8px; background: var(--line-2); color: var(--ink-2); } .cost.local { background: rgba(111,138,166,.2); color: #9fb6cc; } .cost.ai { background: var(--saffron-soft); color: var(--saffron); }
    .when { background: var(--saffron-soft); color: var(--saffron); padding: 8px 12px; border-radius: 9px; font-size: 12.5px; } .gl { margin: 0; padding-left: 18px; font-size: 12.5px; color: var(--ink-2); display: grid; gap: 3px; }
    @media (max-width: 900px) { .level { grid-auto-flow: row; } .g { grid-template-columns: 1fr; } }
  `],
})
export class Agents implements OnInit {
  private api = inject(Api); auth = inject(Auth);
  d = signal<any>(null); policy = signal<any>(null); sel = signal('');
  llm = signal<any>(null); f = signal({ provider: 'none', model: '', baseUrl: '', apiKey: '' }); defaults = signal<Record<string, string>>({});
  saving = signal(false); testing = signal(false); result = signal<any>(null); savedMsg = signal('');
  icon = (id: string) => AGENT_ICON[id] ?? 'agents';
  label = (p: string) => ({ gemini: 'Google Gemini', openai: 'OpenAI-compatible', ollama: 'Ollama', none: 'Off' } as any)[p] ?? p;
  on = (id: string) => this.policy()?.data.agents?.[id] !== false;

  levels = computed<string[][]>(() => {
    const d = this.d(); if (!d) return [];
    const ids: string[] = d.stages.map((s: any) => s.id); const edges = d.edges.filter((e: any) => ids.includes(e.source) && ids.includes(e.target));
    const depth: Record<string, number> = {};
    const walk = (id: string): number => depth[id] ?? (depth[id] = edges.filter((e: any) => e.target === id).map((e: any) => walk(e.source)).reduce((a: number, b: number) => Math.max(a, b + 1), 0));
    ids.forEach(walk); const rows: string[][] = []; ids.forEach((id) => (rows[depth[id]] ??= []).push(id)); return rows.filter(Boolean);
  });
  stage = (id: string) => this.d().stages.find((s: any) => s.id === id);
  index = (id: string) => this.d().stages.findIndex((s: any) => s.id === id) + 1;

  async ngOnInit() {
    this.d.set(await this.api.get('/graph')); this.policy.set(await this.api.get('/policy'));
    if (this.auth.isAdmin()) await this.loadLlm();
  }
  async loadLlm() { const v = await this.api.get('/settings/llm'); this.llm.set(v); this.defaults.set(v.defaults); this.f.set({ provider: v.provider, model: v.model, baseUrl: v.baseUrl, apiKey: '' }); }
  up(k: string, v: string) { this.f.update((x) => ({ ...x, [k]: v })); this.savedMsg.set(''); }
  pick(provider: string) { this.f.update(() => ({ provider, model: '', baseUrl: provider === 'ollama' ? 'http://localhost:11434' : '', apiKey: '' })); this.result.set(null); }
  async saveLlm() { this.saving.set(true); const f = this.f(); try { const b: any = { provider: f.provider, model: f.model, baseUrl: f.baseUrl }; if (f.apiKey.trim()) b.apiKey = f.apiKey; const v = await this.api.put('/settings/llm', b); this.llm.set(v); this.f.update((x) => ({ ...x, apiKey: '', model: v.model })); this.savedMsg.set('Saved. Applies to the next case.'); } finally { this.saving.set(false); } }
  async clearKey() { const f = this.f(); const v = await this.api.put('/settings/llm', { provider: f.provider, model: f.model, baseUrl: f.baseUrl, apiKey: '' }); this.llm.set(v); this.savedMsg.set('Key removed.'); }
  async test() { this.testing.set(true); this.result.set(null); try { await this.saveLlm(); this.result.set(await this.api.post('/settings/llm/test')); } catch (e: any) { this.result.set({ ok: false, error: e.message }); } finally { this.testing.set(false); } }
  async toggleAgent(id: string, on: boolean) { const p = this.policy(); const agents = { ...(p.data.agents ?? {}), [id]: on }; this.policy.set(await this.api.put('/policy', { agents })); }
  async setSteps(n: number) { const p = this.policy(); const agents = { ...(p.data.agents ?? {}), maxSteps: n }; this.policy.set(await this.api.put('/policy', { agents })); }
}
