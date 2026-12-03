import { Component, ElementRef, OnDestroy, ViewChild, computed, inject, signal } from '@angular/core';
import { DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { API, Api, Auth, COUNTRY, FLAG, TIER, money } from '../core';
import { Gem, Hallmark, Icon, Purity } from '../ui';

const SEQ = ['ingest', 'sanitise', 'classify', 'extract', 'fuse'];
const PAR = ['media', 'sanctions', 'footprint', 'conflict', 'registry', 'rules', 'internal'];
const END = ['decide', 'communicate', 'erp_sync'];
const META: Record<string, { label: string; icon: string; sub: string }> = {
  ingest: { label: 'Read the documents', icon: 'file', sub: 'Local OCR. Nothing leaves this machine.' },
  sanitise: { label: 'Redact sensitive data', icon: 'lock', sub: 'Account numbers, IDs and names become placeholders.' },
  classify: { label: 'Identify each document', icon: 'file', sub: 'Keywords first; AI only if unsure.' },
  extract: { label: 'Pull out the facts', icon: 'file', sub: 'Templates first; AI only if a field is missing.' },
  fuse: { label: 'Merge into one record', icon: 'check', sub: 'Every value keeps its source.' },
  media: { label: 'Adverse-media agent', icon: 'globe', sub: 'Searches the news and decides if each story is this company.' },
  sanctions: { label: 'Sanctions screen and analyst', icon: 'shield', sub: 'OFAC, UN and UK lists, matched locally.' },
  footprint: { label: 'Digital-footprint agent', icon: 'link', sub: 'Does the email domain and website fit the business?' },
  conflict: { label: 'Conflict-of-interest check', icon: 'scale', sub: 'Against your insider register.' },
  registry: { label: 'Registry verification', icon: 'file', sub: 'Is the company real, active and correctly named?' },
  rules: { label: 'Country rules', icon: 'check', sub: 'Tax IDs, bank codes, documents, with legal basis.' },
  internal: { label: 'Vendor-master match', icon: 'vendors', sub: 'Duplicates, look-alikes, shared bank accounts.' },
  decide: { label: 'Decide', icon: 'check', sub: 'A fixed policy. AI never decides.' },
  communicate: { label: 'Write to the vendor', icon: 'mail', sub: 'Only what the vendor may safely be told.' },
  erp_sync: { label: 'Update the ERP', icon: 'plug', sub: 'Through your connected adapter.' },
};
const SOURCE: Record<string, string> = { form: 'Submission form', tax_registration: 'Tax certificate', bank_proof: 'Bank letter', incorporation: 'Incorporation certificate', msme: 'MSME certificate', insurance: 'Insurance certificate', invoice: 'Invoice', unknown: 'Unrecognised file' };
const FIELD: Record<string, string> = { legalName: 'Legal name', taxId: 'Tax ID', pan: 'PAN', companyNo: 'Company no.', accountNumber: 'Account number', iban: 'IBAN', bankCode: 'Bank code', accountHolder: 'Account holder', address: 'Address', validUntil: 'Valid until' };
const SUGGEST = ['Why was this flagged?', 'What should I check before deciding?', 'Draft a reply to the vendor'];

@Component({
  selector: 'page-case',
  imports: [Hallmark, Purity, Icon, Gem, RouterLink, DecimalPipe, NgTemplateOutlet],
  template: `
    <a routerLink="/inbox" class="back muted"><p-icon name="chevron" [size]="14" class="flip"/> Cases</a>
    @if (d(); as d) {
      <header class="hd rise">
        <div class="ht">
          <span class="label">{{ d.run.kind === 'bank_change' ? 'Bank-change request' : 'New vendor' }} · {{ d.run.reference }} @if (d.run.source === 'sandbox') { · <span class="gold-text">Sandbox</span> } @if (d.run.source === 'portal') { · Vendor portal }</span>
          <h1 class="serif">{{ d.run.form.legalName }}</h1>
          <div class="chips"><span class="chip">{{ flag(d.run.form.country) }} {{ country(d.run.form.country) }}</span><span class="chip num">{{ money(+d.run.cost_usd) }}</span><span class="chip num">{{ d.run.llm_calls }} AI call{{ d.run.llm_calls === 1 ? '' : 's' }}</span>@if (toolCalls()) { <span class="chip saffron">{{ toolCalls() }} agent tool calls</span> }</div>
        </div>
      </header>

      <section class="verdict card rise" [class.ruby]="status() === 'rejected'" [class.live]="status() === 'running'">
        <div class="vh"><p-hallmark [status]="status()" [purity]="d.run.purity" size="lg"/></div>
        <div class="vb">
          <span class="label">{{ status() === 'running' ? 'Parakh is assaying this vendor' : 'Verdict' }}</span>
          <h2 class="serif">{{ headline() }}</h2>
          @if (reasons().length > 1) { <ul>@for (r of reasons().slice(0, 4); track r) { <li>{{ r }}</li> }</ul> @if (reasons().length > 4) { <span class="muted">+{{ reasons().length - 4 }} more in Flags</span> } }
          @if (d.run.purity != null) { <div class="pm"><p-purity [value]="d.run.purity"/></div> }
        </div>
        @if (status() !== 'running' && auth.canAct()) {
          <div class="va">
            @if (!acting()) {
              <span class="label">Reviewer</span>
              @if (status() !== 'approved') { <button class="btn" [class.gold]="status() !== 'rejected'" (click)="acting.set('approved')">Approve anyway</button> }
              @if (status() !== 'rejected') { <button class="btn danger" (click)="acting.set('rejected')">Reject</button> }
              @if (status() !== 'pending_vendor') { <button class="btn ghost" (click)="acting.set('pending_vendor')">Send back</button> }
            } @else {
              <span class="label">Reason, kept in the audit log</span>
              <textarea rows="2" [value]="reason()" (input)="reason.set($any($event.target).value)" placeholder="Why are you changing the verdict?"></textarea>
              <div class="row"><button class="btn gold" (click)="override()">Confirm</button><button class="btn ghost" (click)="acting.set(null)">Cancel</button></div>
            }
          </div>
        }
        @if (status() !== 'running' && auth.isAdmin()) {
          <div class="va">
            <span class="label">Admin</span>
            @if (!confirmDel()) { <button class="btn ghost" (click)="confirmDel.set(true)">Delete case</button> }
            @else { <span class="muted">This removes the case, its flags and traces for good.</span><div class="row"><button class="btn danger" (click)="remove()">Yes, delete</button><button class="btn ghost" (click)="confirmDel.set(false)">Keep</button></div> }
          </div>
        }
      </section>

      <div class="cols">
        <section class="thread">
          <div class="msg">
            <p-gem [size]="26"/>
            <div class="mb">
              <div class="who"><b>Parakh</b><span class="muted">{{ status() === 'running' ? 'working…' : 'finished' }}</span></div>
              <div class="card block">
                <div class="bh"><span class="label">Intake</span></div>
                @for (n of seq; track n) { <ng-container *ngTemplateOutlet="line; context: { $implicit: stage(n) }"/> }
              </div>

              <div class="card block par">
                <div class="bh"><span class="label">Seven checks, in parallel</span><span class="muted sm">agents investigate; rules settle</span></div>
                @for (n of par; track n) {
                  @let s = stage(n);
                  <div class="lane" [class.run]="s.state === 'running'">
                    <button class="lh" (click)="toggle(n)" [disabled]="!s.traces.length">
                      <span class="li" [class.agent]="s.traces.length"><p-icon [name]="s.icon" [size]="15"/></span>
                      <span class="lt"><b>{{ s.label }}</b><em>{{ s.summary || s.sub }}</em></span>
                      <span class="lr">
                        @if (s.state === 'running') { <span class="chip saffron"><i class="ring"></i>working</span> }
                        @else if (s.state === 'waiting') { <span class="chip">queued</span> }
                        @else { @if (s.tier) { <span class="chip" [class.saffron]="s.tier === 'agent' || s.tier === 'llm'" [class.gold]="s.tier === 'match' || s.tier === 'local-ai'">{{ tier(s.tier) }}</span> } @if (s.ms != null) { <span class="muted sm num">{{ dur(s.ms) }}</span> } }
                        @if (s.traces.length) { <p-icon name="down" [size]="14" [class.up]="isOpen(n)"/> }
                      </span>
                    </button>
                    @if (s.traces.length && isOpen(n)) {
                      <div class="trace">
                        @for (t of s.traces; track t.seq) {
                          @switch (t.kind) {
                            @case ('plan') { <div class="tp"><span class="label">Plan</span>{{ t.text }}</div> }
                            @case ('thought') { <div class="tt">{{ t.text }}</div> }
                            @case ('tool_call') { <div class="tc"><p-icon name="terminal" [size]="13"/><code>{{ t.text }}</code></div> }
                            @case ('observation') { <pre class="to">{{ t.text }}</pre> }
                            @case ('final') { <div class="tf"><p-icon name="check" [size]="14"/>Report submitted</div> }
                            @default { <div class="tn muted">{{ t.text }}</div> }
                          }
                        }
                      </div>
                    }
                  </div>
                }
              </div>

              <div class="card block">
                <div class="bh"><span class="label">Decision</span></div>
                @for (n of end; track n) { <ng-container *ngTemplateOutlet="line; context: { $implicit: stage(n) }"/> }
                @for (h of humans(); track h.id) { <div class="ln done"><span class="dotc"><p-icon name="user" [size]="12"/></span><span class="lt"><b>Reviewer decision</b><em>{{ h.summary }}</em></span><span class="lr"><span class="chip">Human</span></span></div> }
              </div>

              @for (m of d.messages; track m.id) {
                <div class="card mail"><div class="bh"><span class="label">Draft to the vendor</span><span class="chip">{{ m.drafted_by }}</span></div>
                  <div class="mh"><span class="muted">To</span> {{ m.to_vendor || '(no email on file)' }}<br/><span class="muted">Subject</span> {{ m.subject }}</div><pre>{{ m.body }}</pre></div>
              }
            </div>
          </div>

          @for (c of chat(); track $index) {
            @if (c.role === 'user') { <div class="msg me"><div class="bub">{{ c.text }}</div></div> }
            @else { <div class="msg"><p-gem [size]="26"/><div class="mb"><div class="who"><b>Parakh</b></div><div class="ans">{{ c.text }}</div></div></div> }
          }
          @if (asking()) { <div class="msg"><p-gem [size]="26"/><div class="mb"><div class="ans shimmer think">Reading the case…</div></div></div> }
          <div #bottom></div>

          <div class="composer card">
            @if (!chat().length) { <div class="sug">@for (s of suggest; track s) { <button class="chip" (click)="ask(s)" [disabled]="!aiOn() || asking()">{{ s }}</button> }</div> }
            <div class="cin">
              <input [value]="q()" (input)="q.set($any($event.target).value)" (keydown.enter)="ask()" [disabled]="!aiOn() || asking() || !auth.canAct()" [placeholder]="aiOn() ? 'Ask Parakh about this case…' : 'Add an AI key under Agents & plan to ask questions'"/>
              <button class="btn gold icon-btn" (click)="ask()" [disabled]="!aiOn() || asking() || !q().trim()" aria-label="Send"><p-icon name="send" [size]="16"/></button>
            </div>
            @if (askErr()) { <p class="err">{{ askErr() }}</p> }
          </div>
        </section>

        <aside class="panel">
          <nav class="tabs">@for (t of tabs; track t.id) { <button [class.on]="tab() === t.id" (click)="tab.set(t.id)">{{ t.label }}@if (t.id === 'flags' && active().length) { <i class="num">{{ active().length }}</i> }</button> }</nav>
          <div class="card pane">
            @switch (tab()) {
              @case ('flags') {
                @for (f of d.flags; track f.id) {
                  <div class="flag" [class.dis]="f.dismissed">
                    <span class="sev" [class]="f.severity"></span>
                    <div class="fb">
                      <div class="fm">{{ f.message }}</div>
                      <div class="fc"><span class="chip" [class.ruby]="f.severity === 'critical'" [class.amber]="f.severity === 'high' || f.severity === 'warn'">{{ f.severity }}</span><span class="chip">{{ f.owner === 'vendor' ? 'Vendor to fix' : 'Reviewer' }}</span><span class="chip">{{ tier(f.decided_by) }}</span>@if (f.evidence?.confidential) { <span class="chip ruby"><p-icon name="lock" [size]="11"/>Not shared with vendor</span> }@if (f.dismissed) { <span class="chip">Dismissed</span> }</div>
                      @if (f.evidence?.legal; as lg) {
                        <div class="legal"><span class="label"><p-icon name="scale" [size]="12"/> Legal basis</span>
                          @for (p of lg.provisions; track p) { <div>{{ p }}</div> }
                          <em>{{ lg.why }}</em>
                          <small class="muted">Rule pack {{ lg.pack }}. {{ lg.reviewed ? 'Reviewed by counsel.' : 'Informational, not legal advice: counsel sign-off pending.' }}</small></div>
                      }
                      @if (f.evidence?.parts?.length) {
                        <table class="w"><tbody>@for (p of f.evidence.parts; track p.field) { <tr><td>{{ p.field }} {{ p.agree ? 'agrees' : 'differs' }}</td><td class="r num" [class.neg]="p.weight < 0">{{ p.weight > 0 ? '+' : '' }}{{ p.weight }}</td></tr> }<tr class="tot"><td>Match score</td><td class="r num">{{ f.evidence.w }}</td></tr></tbody></table>
                      }
                      @if (f.evidence?.url) { <a class="lnk" [href]="f.evidence.url" target="_blank" rel="noopener">Source <p-icon name="external" [size]="12"/></a> }
                      @if (!f.dismissed && f.severity !== 'info' && status() !== 'running' && auth.canAct()) {
                        @if (dismissing() === f.id) { <div class="row"><input [value]="dReason()" (input)="dReason.set($any($event.target).value)" placeholder="Why is this not a problem?"/><button class="btn sm" (click)="dismiss(f.id)">Dismiss</button></div> }
                        @else { <button class="lnk" (click)="dismissing.set(f.id)">Not a problem</button> }
                      }
                    </div>
                  </div>
                } @empty { <p class="muted">{{ status() === 'running' ? 'Flags appear as checks finish.' : 'No flags. Every check passed.' }}</p> }
              }
              @case ('record') {
                <span class="label">Documents</span>
                <ul class="docs">@for (x of docRows(); track x.file) { <li><p-icon name="file" [size]="14"/><span>{{ x.file }}</span><em class="muted">{{ x.type }}</em></li> }</ul>
                <span class="label" style="display:block;margin-top:18px">Verified record, with provenance</span>
                <table class="prov"><thead><tr><th>Field</th><th>Value</th><th>Source</th></tr></thead><tbody>
                  @for (c of d.candidates; track c.id) { <tr [class.chosen]="c.chosen"><td class="muted">{{ field(c.field) }}</td><td>{{ c.value_display }}</td><td class="muted">{{ source(c.source) }}</td></tr> }
                </tbody></table>
              }
              @case ('research') {
                @if (d.run.source === 'sandbox') { <p class="srcnote"><b>Sandbox.</b> Registry records, news articles and domain data in this case are recorded sample data about fictional companies, including their links. Real cases use live sources.</p> }
                @else { <p class="srcnote live"><b>Live sources.</b> News from Google News, registry from GLEIF{{ d.run.form.country === 'UK' ? ' and Companies House when a key is set' : '' }}, domains from DNS and RDAP.</p> }
                @for (f of d.findings; track f.id) {
                  <div class="find" [class.dis]="f.dismissed_reason">
                    <span class="chip" [class.ruby]="f.severity === 'critical' || f.severity === 'high'" [class.amber]="f.severity === 'warn'">{{ kind(f.kind) }}</span>
                    <div><div>{{ f.summary }}</div>
                      @if (f.entity_confidence != null) { <div class="muted sm">Probability it is this vendor: {{ f.entity_confidence * 100 | number: '1.0-0' }}%</div> }
                      @if (f.dismissed_reason) { <div class="muted sm">Dismissed. {{ f.dismissed_reason }}</div> }
                      @if (f.url) { <a class="lnk" [href]="f.url" target="_blank" rel="noopener">Source <p-icon name="external" [size]="12"/></a> }</div>
                  </div>
                } @empty { <p class="muted">Nothing found yet.</p> }
              }
              @case ('privacy') {
                @if (!calls().length) {
                  <div class="ok"><span class="tick"><p-icon name="lock" [size]="16"/></span><div><b>No AI calls were made.</b><div class="muted">Everything on this case was settled by local rules, local models and matching. Nothing left this machine.</div></div></div>
                } @else {
                  <p class="muted">Exactly what was sent to the model, after redaction. Contact people, bank details and your insiders are never included.</p>
                  @for (c of calls(); track c.id) { <div class="call"><div class="row"><span class="chip saffron">{{ c.role }}</span><span class="muted sm">{{ c.model }}{{ c.cache_hit ? ' · replayed, no call' : '' }}</span></div><pre>{{ c.payload }}</pre></div> }
                }
                @if (redactionKeys().length) { <span class="label" style="display:block;margin-top:16px">Redacted before any AI step</span><div class="chips">@for (k of redactionKeys(); track k) { <span class="chip">{{ k }} × {{ redaction()[k] }}</span> }</div> }
              }
            }
          </div>
        </aside>
      </div>

      <ng-template #line let-s>
        <div class="ln" [class]="'ln ' + s.state">
          <span class="dotc">@if (s.state === 'running') { <i class="ring"></i> } @else if (s.state === 'done') { <p-icon name="check" [size]="13"/> } @else if (s.state === 'error') { <p-icon name="x" [size]="13"/> }</span>
          <span class="lt"><b>{{ s.label }}</b><em>{{ s.summary || s.sub }}</em></span>
          <span class="lr">@if (s.tier) { <span class="chip" [class.saffron]="s.tier === 'llm'" [class.gold]="s.tier === 'local-ai' || s.tier === 'match'">{{ tier(s.tier) }}</span> }@if (s.ms != null) { <span class="muted sm num">{{ dur(s.ms) }}</span> }</span>
        </div>
      </ng-template>
    } @else { <p class="muted" style="margin-top:40px">Loading…</p> }
  `,
  styles: [`
    .back { display: inline-flex; align-items: center; gap: 4px; margin-bottom: 14px; font-size: 13px; } .flip { transform: rotate(180deg); }
    .hd { margin-bottom: 18px; } h1 { font-size: clamp(36px, 4vw, 56px); margin: 8px 0 12px; } .chips { display: flex; gap: 8px; flex-wrap: wrap; }
    .verdict { display: grid; grid-template-columns: auto 1fr auto; gap: 28px; padding: 26px 30px; margin-bottom: 28px; align-items: center; border-left: 3px solid var(--gold); }
    .verdict.ruby { border-left-color: var(--ruby-2); } .verdict.live { border-left-color: var(--saffron); box-shadow: 0 0 0 1px rgba(255,154,60,.25), 0 20px 60px -30px rgba(255,154,60,.35); }
    .vb h2 { font-size: 28px; line-height: 1.2; margin: 6px 0 8px; max-width: 820px; } .vb ul { margin: 6px 0; padding-left: 18px; color: var(--ink-2); display: grid; gap: 3px; } .pm { max-width: 300px; margin-top: 12px; }
    .va { display: grid; gap: 8px; min-width: 210px; } .va textarea { resize: vertical; } .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; } .row input { flex: 1; min-width: 140px; }
    .cols { display: grid; grid-template-columns: minmax(0, 1fr) 440px; gap: 30px; align-items: start; }
    .msg { display: grid; grid-template-columns: 26px 1fr; gap: 14px; margin-bottom: 18px; } .msg.me { grid-template-columns: 1fr; justify-items: end; } .mb { min-width: 0; } .who { display: flex; gap: 10px; align-items: baseline; margin-bottom: 8px; } .who b { font-family: var(--display); font-size: 20px; }
    .bub { background: rgba(212,175,90,.12); border: 1px solid rgba(212,175,90,.3); padding: 10px 16px; border-radius: 18px 18px 4px 18px; max-width: 80%; } .ans { line-height: 1.65; white-space: pre-wrap; max-width: 760px; } .think { padding: 8px 14px; border-radius: 12px; display: inline-block; color: var(--muted); }
    .block { padding: 6px 0; margin-bottom: 14px; } .bh { display: flex; justify-content: space-between; align-items: center; padding: 12px 20px 8px; } .sm { font-size: 11.5px; }
    .ln, .lh { display: grid; grid-template-columns: 24px 1fr auto; gap: 14px; align-items: center; padding: 9px 20px; width: 100%; text-align: left; background: none; border: 0; }
    .lt { display: grid; min-width: 0; } .lt b { font-size: 13.5px; font-weight: 600; } .lt em { font-style: normal; font-size: 12.5px; color: var(--ink-2); line-height: 1.4; } .lr { display: flex; gap: 8px; align-items: center; }
    .ln.waiting b, .ln.waiting em { color: var(--faint); } .dotc { width: 22px; height: 22px; border-radius: 50%; display: grid; place-items: center; border: 1.5px solid var(--line); color: var(--gold-ink); } .ln.done .dotc { background: var(--gold-grad); border-color: transparent; } .ln.error .dotc { background: var(--ruby); color: #fff; border-color: transparent; }
    .ln.running .dotc { border-color: var(--saffron); }
    .lane { border-top: 1px solid var(--line-3); } .lane.run { background: linear-gradient(90deg, var(--saffron-soft), transparent); } .lh { cursor: pointer; } .lh[disabled] { cursor: default; }
    .li { width: 30px; height: 30px; border-radius: 9px; display: grid; place-items: center; background: var(--line-3); color: var(--ink-2); } .li.agent { background: var(--saffron-soft); color: var(--saffron); }
    .up { transform: rotate(180deg); } .ring { display: inline-block; width: 10px; height: 10px; border-radius: 50%; border: 2px solid currentColor; border-top-color: transparent; animation: spin .8s linear infinite; } .ln.running .ring { color: var(--saffron); }
    .trace { margin: 0 20px 14px 64px; padding: 14px 16px; border-left: 2px solid rgba(255,154,60,.4); background: rgba(255,154,60,.04); border-radius: 0 12px 12px 0; display: grid; gap: 10px; font-size: 12.5px; }
    .tp { color: var(--muted); } .tp .label { margin-right: 8px; } .tt { font-style: italic; color: var(--ink-2); } .tc { display: flex; align-items: center; gap: 8px; color: var(--saffron); } code { font: 12px ui-monospace, Consolas, monospace; background: var(--bg-2); padding: 3px 9px; border-radius: 7px; border: 1px solid var(--line-2); color: var(--ink); word-break: break-all; }
    .to { margin: 0; padding: 10px 12px; background: var(--bg-2); border: 1px solid var(--line-3); border-radius: 10px; font: 11.5px/1.55 ui-monospace, Consolas, monospace; white-space: pre-wrap; word-break: break-word; max-height: 170px; overflow: auto; color: var(--ink-2); } .tf { display: flex; gap: 8px; align-items: center; color: var(--gold-2); font-weight: 600; } .tn { font-size: 12px; }
    .mail { margin-bottom: 14px; padding-bottom: 14px; } .mh { padding: 0 20px 12px; line-height: 1.8; border-bottom: 1px solid var(--line-3); margin-bottom: 12px; } .mail pre { margin: 0; padding: 0 20px; font: 450 13.5px/1.65 var(--sans); white-space: pre-wrap; }
    .composer { position: sticky; bottom: 16px; padding: 12px 14px; margin-top: 18px; background: color-mix(in srgb, var(--surface) 92%, transparent); backdrop-filter: blur(12px); box-shadow: 0 18px 50px -20px rgba(0,0,0,.8); } .sug { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; } .sug .chip { cursor: pointer; background: transparent; } .sug .chip:hover { border-color: var(--gold); color: var(--ink); }
    .cin { display: flex; gap: 10px; align-items: center; } .cin input { border-radius: 999px; padding: 11px 18px; } .err { color: var(--ruby-2); font-size: 12.5px; margin: 8px 4px 0; }
    .panel { position: sticky; top: 76px; max-height: calc(100vh - 100px); overflow: auto; } .tabs { display: flex; gap: 2px; margin-bottom: 12px; border-bottom: 1px solid var(--line); } .tabs button { background: none; border: 0; padding: 10px 14px; color: var(--muted); font-weight: 550; border-bottom: 2px solid transparent; margin-bottom: -1px; font-size: 13px; } .tabs button.on { color: var(--gold-2); border-bottom-color: var(--gold); } .tabs i { font-style: normal; margin-left: 6px; background: var(--ruby); color: #fff; border-radius: 999px; padding: 0 7px; font-size: 10.5px; }
    .pane { padding: 18px 20px; } .flag { display: grid; grid-template-columns: 12px 1fr; gap: 12px; padding: 14px 0; border-bottom: 1px solid var(--line-3); } .flag:last-child { border: 0; } .flag.dis { opacity: .45; }
    .sev { width: 9px; height: 9px; border-radius: 50%; margin-top: 6px; background: var(--muted); } .sev.warn { background: var(--amber); } .sev.high { background: var(--gold-2); } .sev.critical { background: var(--ruby-2); box-shadow: 0 0 10px var(--ruby-2); }
    .fm { line-height: 1.5; } .fc { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; } .legal { margin-top: 10px; padding: 11px 13px; border: 1px solid var(--line); border-radius: 12px; background: rgba(212,175,90,.05); display: grid; gap: 4px; font-size: 12.5px; } .legal .label { display: flex; align-items: center; gap: 6px; color: var(--gold); } .legal em { color: var(--ink-2); font-style: normal; }
    .lnk { background: none; border: 0; color: var(--gold-2); font-weight: 600; font-size: 12px; padding: 6px 0 0; margin-right: 16px; display: inline-flex; gap: 5px; align-items: center; } .lnk:hover { text-decoration: underline; }
    table.w { margin-top: 10px; font-size: 12.5px; } table.w td { padding: 6px 4px; } .r { text-align: right; } .neg { color: var(--ruby-2); } .tot td { font-weight: 600; border-top: 1px solid var(--line); }
    .docs { list-style: none; padding: 0; margin: 8px 0 0; display: grid; gap: 8px; } .docs li { display: flex; gap: 10px; align-items: center; } .docs em { margin-left: auto; font-style: normal; font-size: 12px; }
    .prov { margin-top: 8px; font-size: 12.5px; } .prov td, .prov th { padding: 7px 6px; } .prov tr.chosen td { background: rgba(212,175,90,.08); }
.srcnote { margin: 0 0 12px; padding: 10px 13px; border-radius: 11px; background: var(--amber-soft); color: var(--amber); font-size: 12.5px; line-height: 1.5; } .srcnote.live { background: rgba(212,175,90,.1); color: var(--gold-2); }
    .find { display: grid; grid-template-columns: 110px 1fr; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--line-3); } .find .chip { align-self: start; justify-self: start; } .find.dis > div { opacity: .6; }
    .ok { display: flex; gap: 14px; align-items: flex-start; } .tick { width: 32px; height: 32px; border-radius: 50%; background: rgba(212,175,90,.14); color: var(--gold-2); display: grid; place-items: center; flex: none; } .call { margin: 14px 0; } .call pre { margin: 8px 0 0; padding: 11px; background: var(--bg-2); border: 1px solid var(--line-3); border-radius: 10px; font: 11.5px/1.5 ui-monospace, Consolas, monospace; white-space: pre-wrap; word-break: break-word; max-height: 220px; overflow: auto; }
    @media (max-width: 1180px) { .cols { grid-template-columns: 1fr; } .panel { position: static; max-height: none; } .verdict { grid-template-columns: 1fr; } }
  `],
})
export class CasePage implements OnDestroy {
  private api = inject(Api);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  confirmDel = signal(false);
  auth = inject(Auth);
  @ViewChild('bottom') endEl?: ElementRef;
  d = signal<any>(null); live = signal<any[]>([]); trs = signal<any[]>([]);
  tab = signal('flags'); tabs = [{ id: 'flags', label: 'Flags' }, { id: 'record', label: 'Record' }, { id: 'research', label: 'Research' }, { id: 'privacy', label: 'Privacy' }];
  closed = signal(new Set<string>());
  acting = signal<string | null>(null); reason = signal('');
  dismissing = signal<number | null>(null); dReason = signal('');
  calls = signal<any[]>([]);
  chat = signal<{ role: 'user' | 'ai'; text: string }[]>([]); q = signal(''); asking = signal(false); askErr = signal(''); aiOn = signal(false);
  seq = SEQ; par = PAR; end = END; suggest = SUGGEST; money = money; flag = FLAG;
  country = (c: string) => COUNTRY[c] ?? c; tier = (t: string) => TIER[t] ?? t; source = (s: string) => SOURCE[s] ?? s; field = (f: string) => FIELD[f] ?? f;
  kind = (k: string) => ({ registry: 'Registry', sanctions: 'Sanctions', adverse_media: 'Adverse media', news: 'News', conflict: 'Conflict' } as any)[k] ?? k;
  dur = (ms: number) => (ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
  private es?: EventSource; private id = 0;

  constructor() { this.route.paramMap.subscribe((p) => { this.id = +p.get('id')!; this.d.set(null); this.live.set([]); this.trs.set([]); this.chat.set([]); this.es?.close(); this.load(true); }); }
  ngOnDestroy() { this.es?.close(); }

  async load(connect = false) {
    const d = await this.api.get(`/runs/${this.id}`);
    this.d.set(d); this.live.set(d.steps); this.trs.set(d.traces);
    this.calls.set(await this.api.get(`/runs/${this.id}/llm-calls`).catch(() => []));
    const w = await this.api.get('/workspace').catch(() => null); this.aiOn.set(!!w && w.ai !== 'none');
    if (connect && d.run.status === 'running') this.listen();
  }
  listen() {
    this.es = new EventSource(`${API}/runs/${this.id}/events`);
    this.es.onmessage = (m) => {
      const e = JSON.parse(m.data);
      if (e.type === 'step') this.live.update((a) => { const i = a.findIndex((x) => x.id === e.step.id); const n = [...a]; i >= 0 ? (n[i] = { ...n[i], ...e.step }) : n.push(e.step); return n; });
      if (e.type === 'trace') this.trs.update((a) => (a.some((t) => t.agent === e.trace.agent && t.seq === e.trace.seq) ? a : [...a, e.trace]));
      if (e.type === 'run') this.d.update((d) => d && { ...d, run: { ...d.run, status: e.status, decision: e.decision } });
      if (e.type === 'done') { this.es?.close(); this.load(); }
    };
    this.es.onerror = () => { this.es?.close(); setTimeout(() => this.load(), 800); };
  }

  status = computed(() => this.d()?.run.status ?? 'running');
  headline = computed(() => (this.status() === 'running' ? 'Reading documents and consulting the checks…' : this.d()?.run.decision?.headline ?? ''));
  reasons = computed<string[]>(() => this.d()?.run.decision?.reasons ?? []);
  active = computed(() => (this.d()?.flags ?? []).filter((f: any) => !f.dismissed && f.severity !== 'info'));
  humans = computed(() => this.live().filter((s) => s.node === 'human_override'));
  toolCalls = computed(() => this.trs().filter((t) => t.kind === 'tool_call').length);
  redaction = computed<Record<string, number>>(() => this.live().find((s) => s.node === 'sanitise')?.detail?.counts ?? {});
  redactionKeys = computed(() => Object.keys(this.redaction()));
  docRows = computed(() => { const cls = this.live().find((s) => s.node === 'classify')?.detail ?? {}; return (this.d()?.docs ?? []).map((x: any) => ({ file: x.filename, type: SOURCE[cls[x.filename]] ?? cls[x.filename] ?? '…' })); });

  stage(node: string) {
    const s = this.live().find((x) => x.node === node);
    const m = META[node];
    return { node, ...m, state: s ? (s.status === 'done' ? 'done' : s.status) : 'waiting', tier: s?.tier, ms: s?.duration_ms, summary: s?.summary, traces: this.trs().filter((t) => t.agent === node) };
  }
  isOpen(n: string) { return !this.closed().has(n); }
  toggle(n: string) { this.closed.update((s) => { const x = new Set(s); x.has(n) ? x.delete(n) : x.add(n); return x; }); }

  async remove() { await this.api.del(`/runs/${this.id}`); this.router.navigate(['/inbox']); }
  async override() { await this.api.post(`/runs/${this.id}/override`, { status: this.acting(), reason: this.reason() }); this.acting.set(null); this.reason.set(''); await this.load(); }
  async dismiss(id: number) { await this.api.post(`/runs/${this.id}/flags/${id}/dismiss`, { reason: this.dReason() }); this.dismissing.set(null); this.dReason.set(''); await this.load(); }
  async ask(text?: string) {
    const question = (text ?? this.q()).trim(); if (!question || this.asking()) return;
    const history: { q: string; a: string }[] = []; const c = this.chat();
    for (let i = 0; i + 1 < c.length; i += 2) history.push({ q: c[i].text, a: c[i + 1].text });
    this.chat.update((x) => [...x, { role: 'user', text: question }]); this.q.set(''); this.asking.set(true); this.askErr.set('');
    try { const r = await this.api.post(`/runs/${this.id}/ask`, { question, history }); this.chat.update((x) => [...x, { role: 'ai', text: r.answer }]); }
    catch (e: any) { this.askErr.set(e.message); this.chat.update((x) => x.slice(0, -1)); }
    finally { this.asking.set(false); setTimeout(() => this.endEl?.nativeElement.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50); }
  }
}
