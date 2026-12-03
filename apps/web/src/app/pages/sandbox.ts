import { Component, OnInit, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { Api, Auth, COUNTRY, FLAG, ago } from '../core';
import { Hallmark, Icon } from '../ui';

@Component({
  selector: 'page-sandbox',
  imports: [Hallmark, Icon, RouterLink],
  template: `
    <header class="rise"><span class="label">Test environment</span><h1 class="serif">Sandbox</h1>
      <p class="muted">Realistic vendors, documents, registries and an insider register to train your team and try Parakh safely. Sandbox cases use their own vendor master and <b>never write to your ERP</b>.</p></header>

    <div class="banner card rise"><p-icon name="shield" [size]="18"/><span>Everything below runs the real pipeline: real OCR, real agents (if you have added an AI key), real rules. Only the data is synthetic.</span>
      @if (auth.isAdmin()) { <button class="btn sm" (click)="reset()" [disabled]="busy()">{{ resetting() ? 'Restoring…' : 'Reset sandbox' }}</button> }</div>

    <div class="grid rise">
      @for (s of scenarios(); track s.id) {
        <article class="card hover sc">
          <div class="top"><p-hallmark [status]="s.expect" size="md"/><span class="chip">{{ flag(s.country) }} {{ country(s.country) }}</span></div>
          <h3 class="serif">{{ s.title }}</h3>
          <p class="muted">{{ s.blurb }}</p>
          <div class="act"><span class="label">Expected: {{ s.expect.replace('_', ' ') }}</span>
            @if (auth.canAct()) { <button class="btn gold sm" (click)="run(s.id)" [disabled]="!!busy()">{{ busy() === s.id ? 'Starting…' : 'Run scenario' }}</button> }</div>
        </article>
      }
    </div>

    @if (runs().length) {
      <section class="card rise past"><div class="ph"><span class="label">Recent sandbox cases</span></div>
        <table><tbody>@for (r of runs().slice(0, 8); track r.id) {
          <tr class="row" [routerLink]="['/cases', r.id]"><td class="serif nm">{{ r.vendor }}</td><td><p-hallmark [status]="r.status" [purity]="r.purity" size="sm"/></td><td class="muted hl">{{ r.headline }}</td><td class="r muted">{{ ago(r.started_at) }}</td></tr> }</tbody></table></section>
    }
  `,
  styles: [`
    h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 10px; } header p { max-width: 720px; margin: 0 0 22px; font-size: 15px; }
    .banner { display: flex; align-items: center; gap: 14px; padding: 14px 20px; margin-bottom: 22px; border-color: rgba(212,175,90,.3); background: rgba(212,175,90,.05); } .banner span { flex: 1; color: var(--ink-2); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: 16px; margin-bottom: 26px; } .sc { padding: 22px; display: grid; gap: 12px; align-content: start; }
    .top { display: flex; justify-content: space-between; align-items: center; } h3 { font-size: 26px; } .sc p { margin: 0; font-size: 13px; line-height: 1.6; } .act { display: flex; justify-content: space-between; align-items: center; margin-top: 6px; }
    .past { overflow: hidden; } .ph { padding: 14px 20px 4px; } .nm { font-size: 18px; } .hl { max-width: 460px; font-size: 12.5px; } .r { text-align: right; }
  `],
})
export class Sandbox implements OnInit {
  private api = inject(Api); private router = inject(Router); auth = inject(Auth);
  ago = ago; flag = FLAG; country = (c: string) => COUNTRY[c] ?? c;
  scenarios = signal<any[]>([]); runs = signal<any[]>([]); busy = signal<string | null>(null); resetting = signal(false);
  async ngOnInit() { this.scenarios.set(await this.api.get('/sandbox/scenarios')); this.runs.set(await this.api.get('/runs?scope=sandbox')); }
  async run(id: string) { this.busy.set(id); try { const { runId } = await this.api.post(`/sandbox/run/${id}`); this.router.navigate(['/cases', runId]); } finally { this.busy.set(null); } }
  async reset() { this.resetting.set(true); this.busy.set('reset'); await this.api.post('/sandbox/reset'); this.runs.set([]); this.busy.set(null); this.resetting.set(false); }
}
