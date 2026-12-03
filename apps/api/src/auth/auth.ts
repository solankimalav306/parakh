import * as crypto from 'crypto';
import { SetMetadata, CanActivate, ExecutionContext, Injectable, UnauthorizedException, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { config } from '../core/config';
import { q, q1 } from '../core/db';

export type Role = 'admin' | 'reviewer' | 'viewer';
const RANK: Record<Role, number> = { viewer: 1, reviewer: 2, admin: 3 };
export const COOKIE = 'parakh_session';
const TTL_MS = 12 * 3600 * 1000;

export type SessionUser = { id: number; email: string; name: string; role: Role; mustChange: boolean };

/* ── password hashing: scrypt, per-user salt ── */
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16);
  const h = crypto.scryptSync(pw, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('base64')}$${h.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [alg, s, h] = stored.split('$');
  if (alg !== 'scrypt') return false;
  const calc = crypto.scryptSync(pw, Buffer.from(s, 'base64'), 64, { N: 16384, r: 8, p: 1 });
  const want = Buffer.from(h, 'base64');
  return calc.length === want.length && crypto.timingSafeEqual(calc, want);
}
export function passwordProblem(pw: string): string | null {
  if (pw.length < 10) return 'Use at least 10 characters.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Include letters and at least one number.';
  return null;
}
export const tempPassword = () => crypto.randomBytes(9).toString('base64url') + '7';

/* ── signed session token (HS256), kept in an httpOnly cookie ── */
const b64 = (o: any) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sig = (data: string) => crypto.createHmac('sha256', config.secret).update(data).digest('base64url');
export function signSession(uid: number, v: number): string {
  const body = `${b64({ alg: 'HS256' })}.${b64({ uid, v, exp: Date.now() + TTL_MS })}`;
  return `${body}.${sig(body)}`;
}
export function readSession(token: string | undefined): { uid: number; v: number } | null {
  if (!token) return null;
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) return null;
  const want = Buffer.from(sig(`${h}.${p}`));
  const got = Buffer.from(s);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  try {
    const pl = JSON.parse(Buffer.from(p, 'base64url').toString());
    return pl.exp > Date.now() ? { uid: pl.uid, v: pl.v } : null;
  } catch { return null; }
}
export function parseCookies(h?: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (h ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
export function cookieHeader(token: string, secure: boolean, clear = false) {
  return `${COOKIE}=${clear ? '' : token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${clear ? 0 : TTL_MS / 1000}${secure ? '; Secure' : ''}`;
}

/* ── login throttle: 6 attempts / 15 min per ip+email ── */
const attempts = new Map<string, { n: number; at: number }>();
export function throttleLogin(key: string): boolean {
  const now = Date.now();
  const a = attempts.get(key);
  if (!a || now - a.at > 15 * 60 * 1000) { attempts.set(key, { n: 1, at: now }); return true; }
  a.n++;
  return a.n <= 6;
}
export const clearThrottle = (key: string) => attempts.delete(key);

/* ── decorators + guard ── */
export const Public = () => SetMetadata('public', true);
export const MinRole = (r: Role) => SetMetadata('minRole', r);

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(private reflector: Reflector) {}
  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>('public', [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;
    const req = ctx.switchToHttp().getRequest();
    const sess = readSession(parseCookies(req.headers.cookie)[COOKIE]);
    if (!sess) throw new UnauthorizedException('Sign in required');
    const u = await q1(`SELECT id, email, name, role, must_change, active FROM users WHERE id=$1`, [sess.uid]);
    if (!u || !u.active) throw new UnauthorizedException('Account disabled');
    req.user = { id: u.id, email: u.email, name: u.name, role: u.role, mustChange: u.must_change } as SessionUser;
    const need = this.reflector.getAllAndOverride<Role>('minRole', [ctx.getHandler(), ctx.getClass()]) ?? 'viewer';
    if (RANK[req.user.role as Role] < RANK[need]) throw new ForbiddenException(`Requires ${need} access`);
    return true;
  }
}

export async function audit(req: any, action: string, target?: string, detail?: any) {
  await q(`INSERT INTO audit_log(user_id, user_email, action, target, detail, ip) VALUES ($1,$2,$3,$4,$5,$6)`, [
    req?.user?.id ?? null, req?.user?.email ?? detail?.email ?? null, action, target ?? null, detail ? JSON.stringify(detail) : null, req?.ip ?? null,
  ]);
}
