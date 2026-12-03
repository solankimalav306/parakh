import { BadRequestException, Body, Controller, Get, Param, Patch, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import * as crypto from 'crypto';
import { q, q1 } from '../core/db';
import { Public, MinRole, audit, cookieHeader, hashPassword, passwordProblem, signSession, tempPassword, throttleLogin, clearThrottle, verifyPassword } from './auth';

const secure = (req: any) => req.secure || req.headers['x-forwarded-proto'] === 'https';
const emailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

const safeEq = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
@Controller('auth')
export class AuthController {
  /** Tells the UI whether to show first-run setup or sign-in. */
  @Public() @Get('status')
  async status() {
    const n = (await q1(`SELECT COUNT(*)::int n FROM users`)).n;
    const w = await q1(`SELECT name FROM workspace WHERE id=1`);
    return { initialised: n > 0, workspace: w?.name ?? null, needsSetupCode: n === 0 && !!process.env.SETUP_TOKEN };
  }

  /** First-run only: creates the workspace and its first admin. */
  @Public() @Post('bootstrap')
  async bootstrap(@Body() b: { workspace: string; name: string; email: string; password: string; setupCode?: string }, @Req() req: any, @Res({ passthrough: true }) res: any) {
    if ((await q1(`SELECT COUNT(*)::int n FROM users`)).n > 0) throw new BadRequestException('This workspace is already set up.');
    const want = process.env.SETUP_TOKEN;
    if (want && !safeEq(b.setupCode ?? '', want)) throw new BadRequestException('The setup code is not right.');
    if (!b.workspace?.trim() || !b.name?.trim() || !emailOk(b.email ?? '')) throw new BadRequestException('Workspace, your name and a valid email are required.');
    const bad = passwordProblem(b.password ?? '');
    if (bad) throw new BadRequestException(bad);
    await q(`INSERT INTO workspace(id, name, intake_token) VALUES (1,$1,$2) ON CONFLICT (id) DO UPDATE SET name=$1`, [b.workspace.trim(), crypto.randomBytes(18).toString('base64url')]);
    const u = await q1(`INSERT INTO users(email, name, role, password_hash) VALUES ($1,$2,'admin',$3) RETURNING id, email, name, role`, [b.email.trim().toLowerCase(), b.name.trim(), hashPassword(b.password)]);
    req.user = u;
    await audit(req, 'workspace.created', b.workspace.trim());
    res.setHeader('Set-Cookie', cookieHeader(signSession(u.id, 1), secure(req)));
    return { id: u.id, email: u.email, name: u.name, role: u.role, mustChange: false };
  }

  @Public() @Post('login')
  async login(@Body() b: { email: string; password: string }, @Req() req: any, @Res({ passthrough: true }) res: any) {
    const email = (b.email ?? '').trim().toLowerCase();
    const key = `${req.ip}|${email}`;
    if (!throttleLogin(key)) throw new BadRequestException('Too many attempts. Try again in 15 minutes.');
    const u = await q1(`SELECT * FROM users WHERE email=$1`, [email]);
    // same cost + message whether the account exists or not
    const ok = u ? verifyPassword(b.password ?? '', u.password_hash) : (verifyPassword('x', hashPassword('y')), false);
    if (!ok || !u.active) { await audit({ ip: req.ip }, 'login.failed', email, { email }); throw new UnauthorizedException('Email or password is incorrect.'); }
    clearThrottle(key);
    await q(`UPDATE users SET last_login=now() WHERE id=$1`, [u.id]);
    req.user = u;
    await audit(req, 'login', email);
    res.setHeader('Set-Cookie', cookieHeader(signSession(u.id, 1), secure(req)));
    return { id: u.id, email: u.email, name: u.name, role: u.role, mustChange: u.must_change };
  }

  @Public() @Post('logout')
  logout(@Req() req: any, @Res({ passthrough: true }) res: any) {
    res.setHeader('Set-Cookie', cookieHeader('', secure(req), true));
    return { ok: true };
  }

  @Get('me')
  me(@Req() req: any) { return req.user; }

  @Post('password')
  async password(@Body() b: { current: string; next: string }, @Req() req: any) {
    const u = await q1(`SELECT * FROM users WHERE id=$1`, [req.user.id]);
    if (!verifyPassword(b.current ?? '', u.password_hash)) throw new BadRequestException('Current password is incorrect.');
    const bad = passwordProblem(b.next ?? '');
    if (bad) throw new BadRequestException(bad);
    await q(`UPDATE users SET password_hash=$2, must_change=false WHERE id=$1`, [u.id, hashPassword(b.next)]);
    await audit(req, 'password.changed', u.email);
    return { ok: true };
  }
}

@Controller()
export class TeamController {
  @MinRole('admin') @Get('users')
  users() { return q(`SELECT id, email, name, role, active, last_login, created_at FROM users ORDER BY id`); }

  /** Admin invites a teammate; the temporary password is shown once. */
  @MinRole('admin') @Post('users')
  async invite(@Body() b: { email: string; name: string; role: 'admin' | 'reviewer' | 'viewer' }, @Req() req: any) {
    if (!emailOk(b.email ?? '') || !b.name?.trim()) throw new BadRequestException('Name and a valid email are required.');
    if (!['admin', 'reviewer', 'viewer'].includes(b.role)) throw new BadRequestException('Unknown role.');
    if (await q1(`SELECT 1 FROM users WHERE email=$1`, [b.email.trim().toLowerCase()])) throw new BadRequestException('That email already has an account.');
    const temp = tempPassword();
    const u = await q1(`INSERT INTO users(email, name, role, password_hash, must_change) VALUES ($1,$2,$3,$4,true) RETURNING id, email, name, role`, [b.email.trim().toLowerCase(), b.name.trim(), b.role, hashPassword(temp)]);
    await audit(req, 'user.invited', u.email, { role: u.role });
    return { ...u, temporaryPassword: temp };
  }

  @MinRole('admin') @Patch('users/:id')
  async update(@Param('id') id: string, @Body() b: { role?: string; active?: boolean; resetPassword?: boolean }, @Req() req: any) {
    const target = await q1(`SELECT * FROM users WHERE id=$1`, [id]);
    if (!target) throw new BadRequestException('No such user.');
    if (target.id === req.user.id && (b.active === false || (b.role && b.role !== 'admin'))) throw new BadRequestException('You cannot demote or disable yourself.');
    if (b.role && ['admin', 'reviewer', 'viewer'].includes(b.role)) await q(`UPDATE users SET role=$2 WHERE id=$1`, [id, b.role]);
    if (typeof b.active === 'boolean') await q(`UPDATE users SET active=$2 WHERE id=$1`, [id, b.active]);
    let temp: string | undefined;
    if (b.resetPassword) { temp = tempPassword(); await q(`UPDATE users SET password_hash=$2, must_change=true WHERE id=$1`, [id, hashPassword(temp)]); }
    await audit(req, 'user.updated', target.email, { role: b.role, active: b.active, reset: !!b.resetPassword });
    return { ok: true, temporaryPassword: temp };
  }

  @MinRole('admin') @Get('audit')
  auditLog() { return q(`SELECT id, at, user_email, action, target, detail, ip FROM audit_log ORDER BY id DESC LIMIT 300`); }
}
