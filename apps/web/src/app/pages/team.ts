import { Component, OnInit, inject, signal } from '@angular/core';
import { Api, Auth, ago } from '../core';
import { Icon } from '../ui';

@Component({
  selector: 'page-team',
  imports: [Icon],
  template: `
    <header class="rise"><span class="label">Admin</span><h1 class="serif">Team &amp; access</h1><p class="muted">Who can see and decide, and how vendors reach you.</p></header>

    <section class="card box rise">
      <div class="bh"><div><span class="label">Vendor intake</span><h3 class="serif">Your vendor link</h3></div><button class="btn sm" (click)="rotate()">Rotate link</button></div>
      <p class="muted">Send this to vendors. They upload their details and documents themselves, see their status, and are told exactly what to fix. Anyone with the link can submit, so rotate it if it leaks.</p>
      <div class="lk"><p-icon name="link" [size]="16"/><code>{{ url() }}</code><button class="btn gold sm" (click)="copy()"><p-icon [name]="copied() ? 'check' : 'copy'" [size]="14"/>{{ copied() ? 'Copied' : 'Copy' }}</button></div>
    </section>

    <section class="card box rise">
      <div class="bh"><div><span class="label">People</span><h3 class="serif">Team</h3></div></div>
      <div class="inv">
        <input placeholder="Name" [value]="nu().name" (input)="setU('name', $any($event.target).value)"/><input placeholder="Work email" type="email" [value]="nu().email" (input)="setU('email', $any($event.target).value)"/>
        <select [value]="nu().role" (change)="setU('role', $any($event.target).value)"><option value="reviewer">Reviewer: can decide</option><option value="viewer">Viewer: read only</option><option value="admin">Admin: everything</option></select>
        <button class="btn gold" (click)="invite()" [disabled]="!nu().name || !nu().email">Invite</button>
      </div>
      @if (temp()) { <div class="temp"><b>Share this once.</b> Temporary password for {{ temp()!.email }}: <code>{{ temp()!.pw }}</code> They must change it at first sign-in.</div> }
      @if (err()) { <p class="err">{{ err() }}</p> }
      <table><thead><tr><th>Person</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        @for (u of users(); track u.id) {
          <tr [class.off]="!u.active"><td><b>{{ u.name }}</b><div class="muted sm">{{ u.email }}</div></td>
            <td><select [value]="u.role" (change)="setRole(u, $any($event.target).value)" [disabled]="u.id === auth.me()?.id"><option value="admin">Admin</option><option value="reviewer">Reviewer</option><option value="viewer">Viewer</option></select></td>
            <td class="muted">{{ u.last_login ? ago(u.last_login) : 'Never' }}</td>
            <td class="r">@if (u.id !== auth.me()?.id) { <button class="btn ghost sm" (click)="reset(u)">Reset password</button><button class="btn ghost sm" [class.danger]="u.active" (click)="toggle(u)">{{ u.active ? 'Disable' : 'Enable' }}</button> } @else { <span class="chip gold">You</span> }</td></tr>
        }
      </tbody></table>
    </section>

    <section class="card box rise">
      <div class="bh"><div><span class="label">Accountability</span><h3 class="serif">Audit log</h3></div><span class="muted sm">Last 300 events</span></div>
      <table><thead><tr><th>When</th><th>Who</th><th>Action</th><th>Target</th></tr></thead><tbody>
        @for (a of log(); track a.id) { <tr><td class="muted num">{{ ago(a.at) }}</td><td>{{ a.user_email || '—' }}</td><td><span class="chip">{{ a.action }}</span></td><td class="muted">{{ a.target }}</td></tr> }
      </tbody></table>
    </section>
  `,
  styles: [`
    h1 { font-size: clamp(38px, 4.2vw, 56px); margin: 8px 0 10px; } header p { margin: 0 0 22px; font-size: 15px; }
    .box { padding: 24px 26px; display: grid; gap: 14px; margin-bottom: 18px; } .bh { display: flex; justify-content: space-between; align-items: center; } .bh h3 { font-size: 28px; margin-top: 4px; } .box p { margin: 0; font-size: 13px; } .sm { font-size: 12px; }
    .lk { display: flex; align-items: center; gap: 12px; padding: 12px 14px; border: 1px solid var(--line); border-radius: 14px; background: var(--bg-2); color: var(--gold-2); } .lk code { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--ink); }
    code { font: 12.5px ui-monospace, Consolas, monospace; } .inv { display: grid; grid-template-columns: 1fr 1.2fr 1fr auto; gap: 10px; }
    .temp { padding: 12px 16px; border-radius: 12px; background: rgba(212,175,90,.1); color: var(--gold-2); } .temp code { background: var(--bg-2); padding: 3px 9px; border-radius: 7px; color: var(--ink); margin: 0 6px; } .err { color: var(--ruby-2); margin: 0; }
    tr.off { opacity: .45; } .r { text-align: right; white-space: nowrap; } td select { width: auto; padding: 6px 10px; }
    @media (max-width: 900px) { .inv { grid-template-columns: 1fr; } }
  `],
})
export class Team implements OnInit {
  private api = inject(Api); auth = inject(Auth); ago = ago;
  users = signal<any[]>([]); log = signal<any[]>([]); token = signal(''); copied = signal(false);
  nu = signal({ name: '', email: '', role: 'reviewer' }); temp = signal<{ email: string; pw: string } | null>(null); err = signal('');
  url = () => `${location.origin}/intake/${this.token()}`;
  async ngOnInit() { await this.load(); }
  async load() { const [u, l, w] = await Promise.all([this.api.get('/users'), this.api.get('/audit'), this.api.get('/workspace')]); this.users.set(u); this.log.set(l); this.token.set(w.intakeToken ?? ''); }
  setU(k: string, v: string) { this.nu.update((x) => ({ ...x, [k]: v })); this.err.set(''); }
  async invite() { try { const r = await this.api.post('/users', this.nu()); this.temp.set({ email: r.email, pw: r.temporaryPassword }); this.nu.set({ name: '', email: '', role: 'reviewer' }); await this.load(); } catch (e: any) { this.err.set(e.message); } }
  async setRole(u: any, role: string) { await this.api.patch(`/users/${u.id}`, { role }); await this.load(); }
  async toggle(u: any) { await this.api.patch(`/users/${u.id}`, { active: !u.active }); await this.load(); }
  async reset(u: any) { const r = await this.api.patch(`/users/${u.id}`, { resetPassword: true }); this.temp.set({ email: u.email, pw: r.temporaryPassword }); await this.load(); }
  async copy() { try { await navigator.clipboard.writeText(this.url()); localStorage.setItem('parakh-intake-shared', '1'); } catch { /* ignore */ } this.copied.set(true); setTimeout(() => this.copied.set(false), 1800); }
  async rotate() { const r = await this.api.post('/workspace/rotate-intake'); this.token.set(r.intakeToken); await this.load(); }
}
