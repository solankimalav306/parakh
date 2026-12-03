import { Component, OnInit, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { Api, Auth } from '../core';
import { Crystal, Logo } from '../ui';

/** Sign-in, and first-run workspace setup when no account exists yet. */
@Component({
  selector: 'page-login',
  imports: [Crystal, Logo],
  template: `
    <div class="wrap">
      <section class="hero">
        <p-logo [size]="34"/>
        <div class="art"><p-crystal [size]="260"/></div>
        <h1 class="serif">Know who<br/><span class="gold-text">you're paying.</span></h1>
        <p class="deva sub">जानिए, किसे भुगतान कर रहे हैं</p>
        <p class="lede">Parakh assays every vendor before the money moves: their documents, registries, sanctions, news and conflicts of interest, checked by agents and settled by rules you can audit.</p>
        <ul class="pts"><li>Verdicts you can explain to an auditor</li><li>Agents that cite their sources</li><li>Your ERP stays where it is</li></ul>
      </section>
      <section class="panel">
        @if (!status()) { <div class="card form shimmer" style="height:340px" aria-busy="true"></div> } @else {
        <div class="card form rise">
          @if (status()?.initialised === false) {
            <span class="label">First-time setup</span>
            <h2 class="serif">Create your workspace</h2>
            <p class="muted">You will be the administrator. You can invite your team afterwards.</p>
            @if (status()?.needsSetupCode) { <label class="field">Setup code <span class="muted">from your hosting settings</span><input type="password" [value]="f().setupCode" (input)="set('setupCode', $any($event.target).value)" autocomplete="off"/></label> }
            <label class="field">Company or workspace name<input [value]="f().workspace" (input)="set('workspace', $any($event.target).value)" autocomplete="organization"/></label>
            <label class="field">Your name<input [value]="f().name" (input)="set('name', $any($event.target).value)" autocomplete="name"/></label>
            <label class="field">Work email<input type="email" [value]="f().email" (input)="set('email', $any($event.target).value)" autocomplete="email"/></label>
            <label class="field">Password <span class="muted">at least 10 characters, with a number</span><input type="password" [value]="f().password" (input)="set('password', $any($event.target).value)" autocomplete="new-password" (keydown.enter)="submit()"/></label>
          } @else {
            <span class="label">Welcome back</span>
            <h2 class="serif">Sign in{{ status()?.workspace ? ' to ' + status()?.workspace : '' }}</h2>
            <label class="field">Email<input type="email" [value]="f().email" (input)="set('email', $any($event.target).value)" autocomplete="username"/></label>
            <label class="field">Password<input type="password" [value]="f().password" (input)="set('password', $any($event.target).value)" autocomplete="current-password" (keydown.enter)="submit()"/></label>
          }
          @if (err()) { <p class="err" role="alert">{{ err() }}</p> }
          <button class="btn gold big" (click)="submit()" [disabled]="busy()">{{ busy() ? 'One moment…' : status()?.initialised === false ? 'Create workspace' : 'Sign in' }}</button>
        </div>
        }
        <p class="foot muted">Parakh · assay for vendor risk. Sessions are encrypted and expire after 12 hours.</p>
      </section>
    </div>
  `,
  styles: [`
    .wrap { min-height: 100vh; display: grid; grid-template-columns: minmax(0, 1.15fr) minmax(380px, 1fr); }
    .hero { position: relative; padding: 48px 56px; display: flex; flex-direction: column; gap: 18px; justify-content: center; overflow: hidden; border-right: 1px solid var(--line); background: radial-gradient(700px 500px at 20% 10%, rgba(163,34,58,.3), transparent 60%), radial-gradient(600px 420px at 90% 100%, rgba(255,154,60,.12), transparent 60%); }
    .hero > p-logo { position: absolute; top: 40px; left: 56px; } .art { position: absolute; right: 36px; top: 96px; opacity: .95; }
    h1 { font-size: clamp(54px, 7vw, 96px); line-height: .98; position: relative; margin-top: 90px; } .sub { color: var(--gold); font-size: 22px; margin: 0; position: relative; }
    .lede { max-width: 520px; color: var(--ink-2); font-size: 16px; line-height: 1.65; position: relative; margin: 6px 0 0; }
    .pts { list-style: none; padding: 0; margin: 10px 0 0; display: grid; gap: 10px; position: relative; } .pts li { display: flex; align-items: center; gap: 12px; color: var(--ink-2); } .pts li::before { content: '✦'; color: var(--gold); }
    .panel { display: grid; place-content: center; padding: 40px 28px; gap: 16px; } .form { padding: 34px; width: min(440px, 92vw); display: grid; gap: 16px; } h2 { font-size: 36px; } .form p { margin: 0; }
    .big { padding: 13px 20px; font-size: 14px; margin-top: 6px; } .err { color: var(--ruby-2); font-size: 13px; } .foot { text-align: center; font-size: 12px; margin: 0; }
    @media (max-width: 980px) { .wrap { grid-template-columns: 1fr; } .hero { display: none; } }
  `],
})
export class Login implements OnInit {
  private api = inject(Api);
  private auth = inject(Auth);
  private router = inject(Router);
  status = signal<{ initialised: boolean; workspace: string | null; needsSetupCode?: boolean } | null>(null);
  f = signal({ workspace: '', name: '', email: '', password: '', setupCode: '' });
  busy = signal(false); err = signal('');
  async ngOnInit() {
    await this.auth.load();
    if (this.auth.me()) { this.router.navigate(['/inbox']); return; }
    this.status.set(await this.api.get('/auth/status'));
  }
  set(k: string, v: string) { this.f.update((x) => ({ ...x, [k]: v })); this.err.set(''); }
  async submit() {
    this.busy.set(true); this.err.set('');
    try {
      const f = this.f();
      if (this.status()?.initialised === false) await this.auth.bootstrap(f); else await this.auth.login(f.email, f.password);
      this.router.navigate([this.auth.me()?.mustChange ? '/team' : '/inbox']);
    } catch (e: any) { this.err.set(e.message); } finally { this.busy.set(false); }
  }
}
