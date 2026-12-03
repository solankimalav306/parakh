import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

export const API = '/api';

export type Me = { id: number; email: string; name: string; role: 'admin' | 'reviewer' | 'viewer'; mustChange: boolean };

@Injectable({ providedIn: 'root' })
export class Api {
  private router = inject(Router);
  private async req<T>(method: string, path: string, body?: any, form?: FormData): Promise<T> {
    const r = await fetch(`${API}${path}`, {
      method, credentials: 'same-origin',
      headers: form ? undefined : body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: form ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
    if (r.status === 401 && !path.startsWith('/auth/') && !path.startsWith('/intake/')) { this.router.navigate(['/login']); throw new Error('Sign in required'); }
    const text = await r.text();
    let data: any; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!r.ok) throw new Error(Array.isArray(data?.message) ? data.message.join(', ') : data?.message ?? `${r.status}`);
    return data as T;
  }
  get = <T = any>(p: string) => this.req<T>('GET', p);
  post = <T = any>(p: string, b?: any) => this.req<T>('POST', p, b ?? {});
  put = <T = any>(p: string, b: any) => this.req<T>('PUT', p, b);
  patch = <T = any>(p: string, b: any) => this.req<T>('PATCH', p, b);
  del = <T = any>(p: string) => this.req<T>('DELETE', p);
  upload = <T = any>(p: string, fd: FormData) => this.req<T>('POST', p, undefined, fd);
}

@Injectable({ providedIn: 'root' })
export class Auth {
  private api = inject(Api);
  me = signal<Me | null>(null);
  ready = signal(false);
  isAdmin = computed(() => this.me()?.role === 'admin');
  canAct = computed(() => this.me()?.role === 'admin' || this.me()?.role === 'reviewer');

  async load() {
    try { this.me.set(await this.api.get<Me>('/auth/me')); } catch { this.me.set(null); }
    this.ready.set(true);
  }
  async login(email: string, password: string) { this.me.set(await this.api.post<Me>('/auth/login', { email, password })); }
  async bootstrap(b: any) { this.me.set(await this.api.post<Me>('/auth/bootstrap', b)); }
  async logout() { await this.api.post('/auth/logout'); this.me.set(null); }
}

/* ---------- shared vocabulary ---------- */
export const STATUS: Record<string, { label: string; tone: 'gold' | 'amber' | 'ruby' | 'saffron'; word: string }> = {
  approved: { label: 'Pure', tone: 'gold', word: 'Approved' },
  pending_vendor: { label: 'Awaiting vendor', tone: 'amber', word: 'Vendor to fix' },
  pending_review: { label: 'Under assay', tone: 'amber', word: 'Needs review' },
  rejected: { label: 'Rejected', tone: 'ruby', word: 'Do not pay' },
  running: { label: 'Assaying', tone: 'saffron', word: 'In progress' },
  error: { label: 'Error', tone: 'ruby', word: 'Run failed' },
};
export const TIER: Record<string, string> = { rule: 'Rule', match: 'Matching', 'local-ai': 'Local AI', llm: 'AI', agent: 'Agent', human: 'Human' };
export const COUNTRY: Record<string, string> = { IN: 'India', US: 'United States', UK: 'United Kingdom' };
// Windows cannot render flag emoji, so show the country code instead
export const FLAG = (c: string) => c;

export function ago(iso: string): string {
  const s = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`; if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`; return `${Math.round(s / 86400)}d ago`;
}
export const money = (n: number) => (!n ? '$0' : n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
export const karat = (p: number) => Math.round((p / 999) * 240) / 10;
