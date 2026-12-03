import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Post, Put, Query, Req, Res, UploadedFiles, UseInterceptors } from '@nestjs/common';
import { AnyFilesInterceptor } from '@nestjs/platform-express';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { q, q1, getPolicy } from '../core/db';
import { config } from '../core/config';
import { sha256, hmac } from '../core/crypto';
import { createRun } from '../pipeline/graph';
import { bus } from '../pipeline/events';
import { decide, purity } from '../pipeline/policy';
import { llmEnabled, testModel, llmCall } from '../llm/llm';
import { viewLlmSettings, saveLlmSettings } from '../llm/settings';
import { fullPlan } from '../pipeline/plan';
import { seedSandbox } from '../seed/seed';
import { Public, MinRole, audit } from '../auth/auth';
import { activeIntegration, buildAdapter, saveIntegration, publicView, syncFromErp, importCsv, exportCsv, csvRows } from '../connectors/erp';
import { decrypt } from '../core/crypto';
import { notifyConfig, saveNotifyConfig, testWebhook } from '../core/notify';
import { RULE_PACK } from '../compliance/legal';
import { listsInfo } from '../connectors/sanctions';
import { redactPure } from '../sanitise/sanitise';
import { coreName } from '../matching/similarity';

const SANDBOX_DIR = path.join(config.root, 'data/demo');
const ALLOWED = /\.(pdf|png|jpe?g|txt)$/i;
const upload = () => AnyFilesInterceptor({ limits: { fileSize: 15 * 1024 * 1024, files: 12 }, fileFilter: (_r, f, cb) => cb(null, ALLOWED.test(f.originalname)) });

async function createSubmission(o: { kind: string; form: any; scenario?: string | null; source: 'analyst' | 'portal' | 'sandbox'; by?: string; files: { filename: string; path: string; declaredType?: string }[]; fast?: boolean }) {
  const ref = 'PRK-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const [s] = await q(`INSERT INTO submissions(kind, scenario, form, source, created_by, reference) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`, [o.kind, o.scenario ?? null, o.form, o.source, o.by ?? null, ref]);
  for (const f of o.files) await q(`INSERT INTO documents(submission_id, filename, path, sha256, declared_type) VALUES ($1,$2,$3,$4,$5)`, [s.id, f.filename, f.path, sha256(fs.readFileSync(f.path)), f.declaredType ?? null]);
  return { runId: await createRun(s.id, !!o.fast), reference: ref };
}

function saveUploads(files: Express.Multer.File[], types: Record<string, string>) {
  fs.mkdirSync(config.uploads, { recursive: true });
  return (files ?? []).map((f) => {
    const p = path.join(config.uploads, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}-${f.originalname.replace(/[^\w.\-]/g, '_')}`);
    fs.writeFileSync(p, f.buffer);
    return { filename: f.originalname, path: p, declaredType: types[f.originalname] };
  });
}

function cleanForm(raw: any) {
  const s = (v: any, n = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : undefined);
  if (!s(raw.legalName) || !['IN', 'US', 'UK'].includes(raw.country)) throw new BadRequestException('Legal name and a supported country (IN, US, UK) are required.');
  return {
    legalName: s(raw.legalName), country: raw.country, taxId: s(raw.taxId, 40), pan: s(raw.pan, 20), companyNo: s(raw.companyNo, 40), address: s(raw.address, 300),
    email: s(raw.email, 120), phone: s(raw.phone, 40), contactName: s(raw.contactName, 120), category: s(raw.category, 40) ?? 'default', claimsMsme: !!raw.claimsMsme,
    bank: raw.bank ? { accountNumber: s(raw.bank.accountNumber, 40), iban: s(raw.bank.iban, 40), code: s(raw.bank.code, 20), holder: s(raw.bank.holder, 120) } : undefined,
  };
}

const scopeWhere = (scope?: string) => (scope === 'sandbox' ? `s.source='sandbox'` : scope === 'all' ? 'TRUE' : `s.source<>'sandbox'`);

@Controller()
export class PublicController {
  @Public() @Get('health')
  health() { return { ok: true }; }

  /* ── vendor intake portal: vendors submit themselves via a private link ── */
  @Public() @Get('intake/:token')
  async intakeInfo(@Param('token') token: string) {
    const w = await q1(`SELECT name FROM workspace WHERE id=1 AND intake_token=$1`, [token]);
    if (!w) throw new NotFoundException('This link is not valid.');
    return { workspace: w.name };
  }

  @Public() @Post('intake/:token') @UseInterceptors(upload())
  async intakeSubmit(@Param('token') token: string, @Body() body: any, @UploadedFiles() files: Express.Multer.File[], @Req() req: any) {
    if (!(await q1(`SELECT 1 FROM workspace WHERE id=1 AND intake_token=$1`, [token]))) throw new NotFoundException('This link is not valid.');
    if (!rate(req.ip, 8)) throw new BadRequestException('Too many submissions from this address. Try again later.');
    let raw: any; try { raw = JSON.parse(body.form); } catch { throw new BadRequestException('Invalid form.'); }
    const form = cleanForm(raw);
    if (!files?.length) throw new BadRequestException('Attach at least one document (PDF, PNG or JPG).');
    let types: Record<string, string> = {}; try { types = body.types ? JSON.parse(body.types) : {}; } catch { /* optional */ }
    const { reference } = await createSubmission({ kind: 'new', form, source: 'portal', by: 'vendor portal', files: saveUploads(files, types) });
    return { reference };
  }

  /** What the vendor is allowed to see: a status word and the non-confidential list of things to fix. */
  @Public() @Get('intake/:token/status/:ref')
  async intakeStatus(@Param('token') token: string, @Param('ref') ref: string) {
    if (!(await q1(`SELECT 1 FROM workspace WHERE id=1 AND intake_token=$1`, [token]))) throw new NotFoundException();
    const r = await q1(`SELECT r.id, r.status FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE s.reference=$1 ORDER BY r.id DESC LIMIT 1`, [ref]);
    if (!r) throw new NotFoundException('Reference not found.');
    const msg = r.status === 'pending_vendor' ? await q1(`SELECT subject, body FROM messages WHERE run_id=$1 ORDER BY id DESC LIMIT 1`, [r.id]) : null;
    const label = { running: 'We are checking your documents', approved: 'Approved. You are set up as a supplier.', pending_vendor: 'We need a few things from you', pending_review: 'Under review by our team', rejected: 'We are unable to onboard you at this time', error: 'Under review by our team' } as any;
    return { status: label[r.status] ?? 'Received', needs: msg?.body ?? null };
  }
}
const hits = new Map<string, number[]>();
function rate(ip: string, max: number) { const now = Date.now(); const a = (hits.get(ip) ?? []).filter((t) => now - t < 3600_000); a.push(now); hits.set(ip, a); return a.length <= max; }

@Controller()
export class ApiController {
  /* ───────────── cases ───────────── */
  @MinRole('reviewer') @Post('submissions') @UseInterceptors(upload())
  async submit(@Body() body: any, @UploadedFiles() files: Express.Multer.File[], @Req() req: any) {
    let raw: any; try { raw = JSON.parse(body.form); } catch { throw new BadRequestException('Invalid form.'); }
    if (!files?.length) throw new BadRequestException('Attach at least one document.');
    const kind = body.kind === 'bank_change' ? 'bank_change' : 'new';
    let types: Record<string, string> = {}; try { types = body.types ? JSON.parse(body.types) : {}; } catch { /* optional */ }
    const out = await createSubmission({ kind, form: cleanForm(raw), source: 'analyst', by: req.user.email, files: saveUploads(files, types) });
    await audit(req, 'case.submitted', out.reference);
    return out;
  }

  @Get('runs')
  async runs(@Query('scope') scope?: string) {
    return q(`
      SELECT r.id, r.status, r.cost_usd, r.llm_calls, r.tier_counts, r.purity, r.started_at, r.finished_at,
             s.kind, s.scenario, s.source, s.reference, s.form->>'legalName' AS vendor, s.form->>'country' AS country,
             r.decision->>'headline' AS headline,
             (SELECT COUNT(*)::int FROM flags f WHERE f.run_id=r.id AND f.severity IN ('high','critical') AND NOT f.dismissed) AS serious_flags,
             (SELECT COUNT(*)::int FROM flags f WHERE f.run_id=r.id AND f.severity<>'info' AND NOT f.dismissed) AS open_flags
      FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE ${scopeWhere(scope)} ORDER BY r.id DESC LIMIT 300`);
  }

  /** Permanently removes a case and everything attached to it (flags, traces, calls). Admin only, always audited. */
  @MinRole('admin') @Delete('runs/:id')
  async deleteRun(@Param('id') id: string, @Req() req: any) {
    const r = await q1(`SELECT r.submission_id, s.reference, s.form->>'legalName' AS vendor FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE r.id=$1`, [id]);
    if (!r) throw new NotFoundException();
    await q(`DELETE FROM submissions WHERE id=$1`, [r.submission_id]);
    await audit(req, 'case.deleted', `${r.reference} ${r.vendor ?? ''}`.trim());
    return { ok: true };
  }

  @Get('runs/:id')
  async run(@Param('id') id: string) {
    const run = await q1(`SELECT r.*, s.kind, s.scenario, s.source, s.reference, s.form FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE r.id=$1`, [id]);
    if (!run) throw new NotFoundException();
    const [steps, flags, findings, candidates, messages, docs, feedback, traces] = await Promise.all([
      q(`SELECT * FROM run_steps WHERE run_id=$1 ORDER BY seq`, [id]),
      q(`SELECT * FROM flags WHERE run_id=$1 ORDER BY CASE severity WHEN 'critical' THEN 0 WHEN 'high' THEN 1 WHEN 'warn' THEN 2 ELSE 3 END, id`, [id]),
      q(`SELECT * FROM findings WHERE run_id=$1 ORDER BY id`, [id]),
      q(`SELECT * FROM field_candidates WHERE run_id=$1 ORDER BY field, id`, [id]),
      q(`SELECT * FROM messages WHERE run_id=$1`, [id]),
      q(`SELECT d.id, d.filename, d.declared_type FROM documents d JOIN runs r ON r.submission_id=d.submission_id WHERE r.id=$1`, [id]),
      q(`SELECT * FROM feedback WHERE run_id=$1 ORDER BY id`, [id]),
      q(`SELECT agent, seq, kind, text, data, at FROM agent_traces WHERE run_id=$1 ORDER BY id`, [id]),
    ]);
    return { run, steps, flags, findings, candidates, messages, docs, feedback, traces, rulePack: RULE_PACK };
  }

  @Get('runs/:id/llm-calls')
  llmCalls(@Param('id') id: string) {
    return q(`SELECT id, role, task, provider, model, cache_hit, tokens_in, tokens_out, cost_usd, latency_ms, payload, output FROM llm_calls WHERE run_id=$1 ORDER BY id`, [id]);
  }

  /** Server-sent events: replay stored steps and traces, then stream live ones. */
  @Get('runs/:id/events')
  async events(@Param('id') id: string, @Req() req: any, @Res() res: any) {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders?.();
    const send = (e: any) => res.write(`data: ${JSON.stringify(e)}\n\n`);
    const listener = (e: any) => { send(e); if (e.type === 'done') res.end(); };
    bus.on(`run:${id}`, listener);
    (await q(`SELECT * FROM run_steps WHERE run_id=$1 ORDER BY seq`, [id])).forEach((s) => send({ type: 'step', step: s }));
    (await q(`SELECT agent, seq, kind, text, data, at FROM agent_traces WHERE run_id=$1 ORDER BY id`, [id])).forEach((t) => send({ type: 'trace', trace: t }));
    const run = await q1(`SELECT status, decision FROM runs WHERE id=$1`, [id]);
    if (run && run.status !== 'running') { send({ type: 'run', status: run.status, decision: run.decision }); send({ type: 'done' }); res.end(); }
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    req.on('close', () => { clearInterval(ping); bus.off(`run:${id}`, listener); });
  }

  /* ───────────── reviewer actions (these become feedback and are audited) ───────────── */
  @MinRole('reviewer') @Post('runs/:id/override')
  async override(@Param('id') id: string, @Body() b: { status: string; reason?: string }, @Req() req: any) {
    if (!['approved', 'rejected', 'pending_vendor', 'pending_review'].includes(b.status)) throw new BadRequestException('Unknown status.');
    const run = await q1(`SELECT status FROM runs WHERE id=$1`, [id]);
    if (!run) throw new NotFoundException();
    await q(`INSERT INTO feedback(run_id, action, from_status, to_status, reason, by_user) VALUES ($1,'override',$2,$3,$4,$5)`, [id, run.status, b.status, b.reason ?? null, req.user.email]);
    const seq = (await q1(`SELECT COALESCE(MAX(seq),0)+1 n FROM run_steps WHERE run_id=$1`, [id])).n;
    await q(`INSERT INTO run_steps(run_id, seq, node, status, tier, summary) VALUES ($1,$2,'human_override','done','human',$3)`, [id, seq, `${req.user.name} changed the verdict ${run.status} → ${b.status}${b.reason ? `: ${b.reason}` : ''}`]);
    await q(`UPDATE runs SET status=$2 WHERE id=$1`, [id, b.status]);
    await audit(req, 'case.override', `#${id}`, { from: run.status, to: b.status, reason: b.reason });
    return { ok: true };
  }

  @MinRole('reviewer') @Post('runs/:id/flags/:flagId/dismiss')
  async dismiss(@Param('id') id: string, @Param('flagId') flagId: string, @Body() b: { reason?: string }, @Req() req: any) {
    const f = await q1(`UPDATE flags SET dismissed=true WHERE id=$1 AND run_id=$2 RETURNING code`, [flagId, id]);
    if (!f) throw new NotFoundException();
    const left = await q(`SELECT code, severity, owner, message, evidence FROM flags WHERE run_id=$1 AND NOT dismissed`, [id]);
    const p = await getPolicy();
    const d = decide(left.map((x: any) => ({ ...x, decidedBy: 'rule' })), p.version);
    const run = await q1(`SELECT status FROM runs WHERE id=$1`, [id]);
    await q(`INSERT INTO feedback(run_id, action, from_status, to_status, flag_code, reason, by_user) VALUES ($1,'dismiss_flag',$2,$3,$4,$5,$6)`, [id, run.status, d.status, f.code, b.reason ?? null, req.user.email]);
    await q(`UPDATE runs SET status=$2, decision=$3, purity=$4 WHERE id=$1`, [id, d.status, d, purity(left as any)]);
    await audit(req, 'flag.dismissed', `#${id} ${f.code}`, { reason: b.reason });
    return { ok: true, status: d.status, decision: d };
  }

  /** Ask Parakh: a question about one case, answered from that case's own evidence. It cannot change a verdict. */
  @MinRole('reviewer') @Post('runs/:id/ask')
  async ask(@Param('id') id: string, @Body() b: { question: string; history?: { q: string; a: string }[] }) {
    if (!llmEnabled()) throw new BadRequestException('Add an AI key in Settings to ask questions about a case.');
    if (!b.question?.trim()) throw new BadRequestException('Ask a question.');
    const run = await q1(`SELECT r.*, s.form FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE r.id=$1`, [id]);
    if (!run) throw new NotFoundException();
    const [flags, findings, steps, canon] = await Promise.all([
      q(`SELECT code, severity, owner, message, dismissed, evidence->'legal' AS legal FROM flags WHERE run_id=$1`, [id]),
      q(`SELECT kind, summary, dismissed_reason FROM findings WHERE run_id=$1`, [id]),
      q(`SELECT node, tier, summary FROM run_steps WHERE run_id=$1 ORDER BY seq`, [id]),
      q(`SELECT field, value_display, source, chosen FROM field_candidates WHERE run_id=$1 AND chosen`, [id]),
    ]);
    const f = run.form;
    const ctx = [
      `Vendor: ${f.legalName} (${f.country}). Verdict: ${run.status}. Headline: ${run.decision?.headline}. Purity ${run.purity ?? 'n/a'}/999.`,
      `Flags:\n${flags.map((x: any) => `- [${x.code}] ${x.severity}${x.dismissed ? ' (dismissed)' : ''}, owner ${x.owner}: ${x.message}${x.legal ? ` | legal basis: ${(x.legal.provisions ?? []).join('; ')}` : ''}`).join('\n') || '- none'}`,
      `Research findings:\n${findings.map((x: any) => `- ${x.kind}: ${x.summary}${x.dismissed_reason ? ` (dismissed: ${x.dismissed_reason})` : ''}`).join('\n') || '- none'}`,
      `Verified record:\n${canon.map((x: any) => `- ${x.field}: ${x.value_display} (from ${x.source})`).join('\n')}`,
      `Steps:\n${steps.map((x: any) => `- ${x.node} [${x.tier}]: ${x.summary}`).join('\n')}`,
    ].join('\n\n');
    // redact before anything leaves: known personal values plus patterns; originals are put back locally
    const known = [f.contactName && { kind: 'PERSON', value: f.contactName }, f.bank?.holder && { kind: 'HOLDER', value: f.bank.holder }, f.email && { kind: 'EMAIL', value: f.email }, f.phone && { kind: 'PHONE', value: f.phone }].filter(Boolean) as any[];
    const red = redactPure(ctx + '\n\nPrevious questions:\n' + (b.history ?? []).slice(-4).map((h) => `Q: ${h.q}\nA: ${h.a}`).join('\n') + `\n\nQuestion: ${b.question.slice(0, 600)}`, known);
    const r = await llmCall({
      runId: Number(id), role: 'writer', task: 'case_assistant',
      system: "You are Parakh's case assistant for a payments-control team. Answer ONLY from the case data you are given. Be concise and plain-spoken. Cite flag codes in square brackets, and cite the legal basis when it is given. You cannot approve, reject or change a verdict: if asked to, explain that a reviewer must use the Override button. If the data does not answer the question, say so.",
      input: red.text, schema: z.object({ answer: z.string() }),
    });
    let answer = r.value.answer;
    for (const v of red.vault) answer = answer.split(v.token).join(v.original);
    return { answer, cached: r.cached };
  }

  /* ───────────── analytics, vendors, notifications ───────────── */
  @Get('insights')
  async insights(@Query('scope') scope?: string, @Query('days') days?: string) {
    const w = scopeWhere(scope); const d = Math.min(365, Math.max(1, Number(days) || 30));
    const base = `FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE ${w} AND r.status<>'running' AND r.started_at > now() - ($1 || ' days')::interval`;
    const [totals] = await q(`SELECT COUNT(*)::int total,
        COUNT(*) FILTER (WHERE r.status='approved')::int approved, COUNT(*) FILTER (WHERE r.status IN ('pending_vendor','pending_review'))::int pending, COUNT(*) FILTER (WHERE r.status='rejected')::int rejected,
        COALESCE(AVG(r.cost_usd),0)::float avg_cost, COALESCE(SUM(r.cost_usd),0)::float total_cost, COALESCE(AVG(r.llm_calls),0)::float avg_llm_calls, COALESCE(AVG(r.purity),0)::float avg_purity,
        COALESCE(percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (r.finished_at-r.started_at))),0)::float median_seconds ${base}`, [d]);
    const series = await q(`SELECT to_char(date_trunc('day', r.started_at),'YYYY-MM-DD') AS day, COUNT(*)::int n, COUNT(*) FILTER (WHERE r.status='approved')::int approved, COUNT(*) FILTER (WHERE r.status='rejected')::int rejected, COUNT(*) FILTER (WHERE r.status LIKE 'pending%')::int pending ${base} GROUP BY 1 ORDER BY 1`, [d]);
    const tiers = await q(`SELECT key AS tier, SUM(value::int)::int n FROM runs r JOIN submissions s ON s.id=r.submission_id, jsonb_each_text(r.tier_counts) WHERE ${w} AND r.started_at > now() - ($1 || ' days')::interval GROUP BY key ORDER BY n DESC`, [d]);
    const flags = await q(`SELECT f.code, f.severity, COUNT(*)::int n FROM flags f JOIN runs r ON r.id=f.run_id JOIN submissions s ON s.id=r.submission_id WHERE ${w} AND r.started_at > now() - ($1 || ' days')::interval GROUP BY 1,2 ORDER BY n DESC LIMIT 12`, [d]);
    const reasons = await q(`SELECT f.code, COUNT(*)::int n FROM flags f JOIN runs r ON r.id=f.run_id JOIN submissions s ON s.id=r.submission_id WHERE ${w} AND f.owner='vendor' AND f.severity='warn' AND r.started_at > now() - ($1 || ' days')::interval GROUP BY 1 ORDER BY n DESC LIMIT 6`, [d]);
    const agents = await q(`SELECT t.agent, COUNT(DISTINCT t.run_id)::int runs, COUNT(*) FILTER (WHERE t.kind='tool_call')::int tool_calls FROM agent_traces t JOIN runs r ON r.id=t.run_id JOIN submissions s ON s.id=r.submission_id WHERE ${w} AND r.started_at > now() - ($1 || ' days')::interval GROUP BY 1 ORDER BY 2 DESC`, [d]);
    const [llm] = await q(`SELECT COUNT(*)::int calls, COUNT(*) FILTER (WHERE c.cache_hit)::int cache_hits, COALESCE(SUM(c.cost_usd),0)::float cost FROM llm_calls c JOIN runs r ON r.id=c.run_id JOIN submissions s ON s.id=r.submission_id WHERE ${w} AND r.started_at > now() - ($1 || ' days')::interval`, [d]);
    const overrides = await q(`SELECT COALESCE(fb.flag_code,'(status override)') code, fb.action, COUNT(*)::int n FROM feedback fb JOIN runs r ON r.id=fb.run_id JOIN submissions s ON s.id=r.submission_id WHERE ${w} GROUP BY 1,2 ORDER BY n DESC LIMIT 10`);
    const byStatus = await q(`SELECT r.status, COUNT(*)::int n FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE ${w} AND r.started_at > now() - ($1 || ' days')::interval GROUP BY 1`, [d]);
    return { totals, series, tiers, flags, llm, agents, overrides, byStatus, vendorReasons: reasons, llmProvider: llmEnabled() ? config.llm.provider : 'none', days: d };
  }

  @Get('vendors')
  async vendors(@Query('scope') scope?: string) {
    const src = scope === 'sandbox' ? ['sandbox'] : ['erp', 'local'];
    return q(`SELECT v.id, v.name, v.country, v.tax_id, v.company_no, v.source, v.external_id, v.created_at,
        (SELECT COUNT(*)::int FROM vendor_banks b WHERE b.vendor_id=v.id) AS banks,
        (SELECT r.status FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE lower(s.form->>'legalName')=lower(v.name) ORDER BY r.id DESC LIMIT 1) AS last_status,
        (SELECT r.purity FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE lower(s.form->>'legalName')=lower(v.name) ORDER BY r.id DESC LIMIT 1) AS last_purity
      FROM vendors_cache v WHERE v.source = ANY($1) ORDER BY v.name LIMIT 1000`, [src]);
  }

  @MinRole('viewer') @Get('vendors/export.csv')
  async exportVendors(@Res() res: any) { res.set({ 'Content-Type': 'text/csv', 'Content-Disposition': 'attachment; filename="parakh-vendors.csv"' }); res.send(await exportCsv()); }

  @Get('notifications')
  async notifications() {
    const items = await q(`SELECT * FROM notifications ORDER BY id DESC LIMIT 50`);
    return { items, unread: items.filter((n: any) => !n.read).length };
  }
  @Post('notifications/read') async readAll() { await q(`UPDATE notifications SET read=true WHERE NOT read`); return { ok: true }; }

  @Get('workspace')
  async workspace(@Req() req: any) {
    const w = await q1(`SELECT name, intake_token FROM workspace WHERE id=1`);
    return { name: w?.name, intakeToken: req.user.role === 'admin' ? w?.intake_token : undefined, lists: listsInfo(), rulePack: RULE_PACK, ai: llmEnabled() ? config.llm.provider : 'none', externalMode: process.env.EXTERNAL_MODE === 'replay' ? 'recorded everywhere' : 'live for real cases, recorded for sandbox' };
  }
  @MinRole('admin') @Post('workspace/rotate-intake')
  async rotate(@Req() req: any) { const t = crypto.randomBytes(18).toString('base64url'); await q(`UPDATE workspace SET intake_token=$1 WHERE id=1`, [t]); await audit(req, 'intake.rotated'); return { intakeToken: t }; }

  @Get('graph') graph() { return fullPlan(); }

  /* ───────────── settings (admin) ───────────── */
  @Get('policy') getPolicy() { return getPolicy(); }
  @MinRole('admin') @Put('policy')
  async putPolicy(@Body() data: any, @Req() req: any) {
    const cur = await getPolicy();
    await q(`UPDATE org_policy SET data=$1, version=version+1, updated_at=now() WHERE id=1`, [{ ...cur.data, ...data }]);
    await audit(req, 'policy.updated');
    return getPolicy();
  }

  @MinRole('admin') @Get('settings/llm') llmSettings() { return viewLlmSettings(); }
  @MinRole('admin') @Put('settings/llm')
  async saveLlm(@Body() b: any, @Req() req: any) { const v = await saveLlmSettings(b); await audit(req, 'ai.configured', b.provider, { model: b.model, keyChanged: b.apiKey !== undefined }); return v; }
  @MinRole('admin') @Post('settings/llm/test') testLlm() { return testModel(); }

  @MinRole('admin') @Get('settings/notify') async getNotify() { return notifyConfig(); }
  @MinRole('admin') @Put('settings/notify')
  async putNotify(@Body() b: any, @Req() req: any) { try { const c = await saveNotifyConfig({ webhookUrl: b.webhookUrl ?? '', kinds: b.kinds, owner: b.owner ?? '' }); await audit(req, 'notify.configured'); return c; } catch (e: any) { throw new BadRequestException(e.message); } }
  @MinRole('admin') @Post('settings/notify/test') async testNotify() { try { return await testWebhook(); } catch (e: any) { throw new BadRequestException(e.message); } }

  /* ───────────── ERP integration (admin) ───────────── */
  @MinRole('admin') @Get('integrations')
  async integrations() {
    const i = await activeIntegration();
    return { active: publicView(i) ?? null, mirror: await q(`SELECT source, COUNT(*)::int n FROM vendors_cache GROUP BY source`) };
  }
  @MinRole('admin') @Put('integrations')
  async putIntegration(@Body() b: any, @Req() req: any) {
    if (!['odoo', 'rest', 'csv'].includes(b.kind)) throw new BadRequestException('Unknown ERP type.');
    const i = await saveIntegration({ kind: b.kind, name: b.name, config: b.config ?? {}, secret: b.secret, allowSandboxWrites: b.allowSandboxWrites });
    await audit(req, 'erp.configured', b.kind, { url: b.config?.url ?? b.config?.baseUrl });
    return publicView(i);
  }
  @MinRole('admin') @Delete('integrations')
  async disconnect(@Req() req: any) { await q(`UPDATE integrations SET active=false`); await q(`DELETE FROM vendors_cache WHERE source='erp'`); await audit(req, 'erp.disconnected'); return { ok: true }; }

  /** Test a connection, saved or not. A hosted Parakh can only reach an ERP its server can see: say so plainly. */
  @MinRole('admin') @Post('integrations/test')
  async testIntegration(@Body() b: any) {
    try {
      let adapter;
      if (b?.kind) {
        const cur = await activeIntegration();
        const secret = b.secret ?? (cur?.kind === b.kind && cur?.secret_enc ? JSON.parse(decrypt(cur.secret_enc)).secret : '');
        adapter = buildAdapter(b.kind, b.config ?? {}, secret ?? '');
      } else {
        const cur2 = await activeIntegration(); if (!cur2) return { ok: false, detail: 'No ERP connected yet.' };
        adapter = buildAdapter(cur2.kind, cur2.config, cur2.secret_enc ? JSON.parse(decrypt(cur2.secret_enc)).secret : '');
      }
      return await adapter.ping();
    } catch (e: any) {
      const m = String(e.message ?? e);
      return { ok: false, detail: /ECONNREFUSED|ENOTFOUND|fetch failed|timeout|aborted/i.test(m) ? `Could not reach the ERP from this server (${m.slice(0, 80)}). If Parakh is hosted, your ERP must be reachable from it: through a VPN, a tunnel, or an API gateway.` : m.slice(0, 220) };
    }
  }
  @MinRole('admin') @Post('integrations/sync')
  async syncErp(@Req() req: any) { try { const r = await syncFromErp(); await audit(req, 'erp.synced', undefined, r); return r; } catch (e: any) { throw new BadRequestException(String(e.message).slice(0, 200)); } }

  @MinRole('admin') @Post('integrations/csv') @UseInterceptors(AnyFilesInterceptor({ limits: { fileSize: 20 * 1024 * 1024 } }))
  async csvImport(@UploadedFiles() files: Express.Multer.File[], @Req() req: any) {
    if (!files?.[0]) throw new BadRequestException('Choose a CSV file.');
    try { const r = await importCsv(files[0].buffer.toString('utf8')); await audit(req, 'erp.csv_imported', files[0].originalname, r); return r; } catch (e: any) { throw new BadRequestException(e.message); }
  }

  /* ───────────── conflict-of-interest register (admin) ───────────── */
  @MinRole('admin') @Get('insiders')
  async insiders() {
    const [n] = await q(`SELECT COUNT(*)::int n FROM insiders WHERE source='live'`);
    const list = await q(`SELECT ref, role, department, (address IS NOT NULL) AS has_address, (bank_hash IS NOT NULL) AS has_bank, (phone_hash IS NOT NULL) AS has_phone, cardinality(related) AS relations FROM insiders WHERE source='live' ORDER BY id LIMIT 200`);
    return { count: n.n, sample: list };
  }
  @MinRole('admin') @Post('insiders/import') @UseInterceptors(AnyFilesInterceptor({ limits: { fileSize: 10 * 1024 * 1024 } }))
  async importInsiders(@UploadedFiles() files: Express.Multer.File[], @Req() req: any) {
    if (!files?.[0]) throw new BadRequestException('Choose a CSV file.');
    const rows = csvRows(files[0].buffer.toString('utf8'));
    const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
    const col = (...n: string[]) => head.findIndex((h) => n.includes(h));
    const [iN, iR, iD, iE, iP, iA, iB, iRel] = [col('name', 'employee', 'full_name'), col('role', 'title', 'position'), col('department', 'dept'), col('email'), col('phone', 'mobile'), col('address', 'home_address'), col('bank_account', 'account_number', 'iban'), col('related', 'relatives', 'related_parties', 'associated_companies')];
    if (iN < 0) throw new BadRequestException('Expected a "name" column. Optional: role, department, email, phone, address, bank_account, related (separate several with ;).');
    await q(`DELETE FROM insiders WHERE source='live'`);
    let n = 0;
    for (const r of rows.slice(1)) {
      const g = (i: number) => (i >= 0 ? (r[i] ?? '').trim() : '');
      if (!g(iN)) continue;
      const phone = g(iP).replace(/\D/g, '').slice(-10);
      await q(`INSERT INTO insiders(source, ref, name, role, department, email_domain, phone_hash, address, bank_hash, related) VALUES ('live',$1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [`E-${String(++n).padStart(3, '0')}`, g(iN), g(iR) || null, g(iD) || null, g(iE).split('@')[1]?.toLowerCase() || null, phone.length >= 9 ? hmac(phone) : null, g(iA) || null, g(iB) ? hmac(g(iB).replace(/\s/g, '')) : null, g(iRel) ? g(iRel).split(';').map((x) => x.trim()).filter(Boolean) : []]);
    }
    await audit(req, 'insiders.imported', files[0].originalname, { count: n });
    return { imported: n };
  }
  @MinRole('admin') @Delete('insiders') async clearInsiders(@Req() req: any) { await q(`DELETE FROM insiders WHERE source='live'`); await audit(req, 'insiders.cleared'); return { ok: true }; }

  /* ───────────── sandbox: safe test data, never touches your ERP ───────────── */
  @Get('sandbox/scenarios')
  scenarios() {
    if (!fs.existsSync(SANDBOX_DIR)) return [];
    return fs.readdirSync(SANDBOX_DIR).filter((d) => fs.existsSync(path.join(SANDBOX_DIR, d, 'scenario.json'))).sort().map((id) => {
      const j = JSON.parse(fs.readFileSync(path.join(SANDBOX_DIR, id, 'scenario.json'), 'utf8'));
      return { id, title: j.title, blurb: j.blurb, expect: j.expect, kind: j.kind, country: j.form?.country };
    });
  }
  @MinRole('reviewer') @Post('sandbox/run/:id')
  async runScenario(@Param('id') id: string, @Query('fast') fast: string, @Req() req: any) {
    const dir = path.join(SANDBOX_DIR, id.replace(/[^\w-]/g, ''));
    if (!fs.existsSync(path.join(dir, 'scenario.json'))) throw new NotFoundException('unknown scenario');
    const j = JSON.parse(fs.readFileSync(path.join(dir, 'scenario.json'), 'utf8'));
    return createSubmission({ kind: j.kind, form: j.form, scenario: id, source: 'sandbox', by: req.user.email, fast: fast === '1', files: j.docs.map((d: any) => ({ filename: d.file, path: path.join(dir, d.file), declaredType: d.declaredType })) });
  }
  /** Restore sandbox vendors and insiders; clears sandbox runs only. Live data is never touched. */
  @MinRole('admin') @Post('sandbox/reset')
  async resetSandbox(@Req() req: any) {
    await q(`DELETE FROM submissions WHERE source='sandbox'`);
    await seedSandbox();
    await audit(req, 'sandbox.reset');
    return { ok: true };
  }
  @MinRole('admin') @Post('sandbox/clear-runs')
  async clearSandboxRuns() { await q(`DELETE FROM submissions WHERE source='sandbox'`); return { ok: true }; }

  /** Used only by the sandbox evaluation: restore the matching mirror without deleting run history. */
  @MinRole('admin') @Post('sandbox/restore-vendors')
  async restoreVendors() { await seedSandbox(); return { ok: true }; }
}

export { coreName };
