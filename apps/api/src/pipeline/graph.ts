import { Annotation, StateGraph, START, END } from '@langchain/langgraph';
import { q } from '../core/db';
import { config } from '../core/config';
import { emit } from './events';
import * as N from './nodes';
import * as AN from './agent-nodes';
import { erpSync } from './erp-node';
import { purity } from './policy';
import { legalBasis } from '../compliance/legal';
import { notify } from '../core/notify';
import { scopeStore } from '../core/scope';
import { forgetRun } from '../llm/llm';
import { clearTraceSeq } from '../agents/trace';
import { Candidate, Finding, Flag, DocInfo, VendorForm } from './types';

const concat = <T>(a: T[], b: T[]) => (a ?? []).concat(b ?? []);

const State = Annotation.Root({
  runId: Annotation<number>(),
  submissionId: Annotation<number>(),
  kind: Annotation<'new' | 'bank_change'>(),
  scope: Annotation<'sandbox' | 'live'>(),
  form: Annotation<VendorForm>(),
  docs: Annotation<DocInfo[]>(),
  candidates: Annotation<Candidate[]>({ reducer: concat, default: () => [] }),
  canonical: Annotation<N.S['canonical']>({ reducer: (_a, b) => b, default: () => ({}) }),
  flags: Annotation<Flag[]>({ reducer: concat, default: () => [] }),
  findings: Annotation<Finding[]>({ reducer: concat, default: () => [] }),
  decision: Annotation<N.S['decision']>(),
  matchedVendor: Annotation<N.S['matchedVendor']>(),
});

const seqs = new Map<number, number>();
const paced = new Set<number>();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tiers = new Map<number, Record<string, number>>();

/** Wrap a node: persist + stream a step (running → done) so the UI shows each stage as it executes. */
function node(name: string, fn: (s: N.S) => Promise<N.NodeOut>) {
  return async (state: typeof State.State) => {
    const s = state as unknown as N.S;
    const seq = (seqs.get(s.runId) ?? 0) + 1;
    seqs.set(s.runId, seq);
    const t0 = Date.now();
    const [row] = await q(`INSERT INTO run_steps(run_id, seq, node, status) VALUES ($1,$2,$3,'running') RETURNING id`, [s.runId, seq, name]);
    emit(s.runId, { type: 'step', step: { id: row.id, seq, node: name, status: 'running' } });
    try {
      const out = await fn(s);
      if (paced.has(s.runId)) await sleep(config.demoPacingMs);
      const ms = Date.now() - t0;
      await q(`UPDATE run_steps SET status='done', tier=$2, summary=$3, detail=$4, duration_ms=$5, cost_usd=$6 WHERE id=$1`, [row.id, out.tier, out.summary, out.detail === undefined ? null : JSON.stringify(out.detail), ms, out.cost ?? 0]);
      const t = tiers.get(s.runId) ?? {}; t[out.tier] = (t[out.tier] ?? 0) + 1; tiers.set(s.runId, t);
      emit(s.runId, { type: 'step', step: { id: row.id, seq, node: name, status: 'done', tier: out.tier, summary: out.summary, detail: out.detail, duration_ms: ms, cost_usd: out.cost ?? 0 } });
      return out.update as any;
    } catch (e: any) {
      const ms = Date.now() - t0;
      await q(`UPDATE run_steps SET status='error', summary=$2, duration_ms=$3 WHERE id=$1`, [row.id, String(e.message).slice(0, 300), ms]);
      emit(s.runId, { type: 'step', step: { id: row.id, seq, node: name, status: 'error', summary: String(e.message).slice(0, 300), duration_ms: ms } });
      throw e;
    }
  };
}

export const graph = new StateGraph(State)
  .addNode('ingest', node('ingest', N.ingest))
  .addNode('sanitise', node('sanitise', N.sanitiseNode))
  .addNode('classify', node('classify', N.classify))
  .addNode('extract', node('extract', N.extract))
  .addNode('fuse', node('fuse', N.fuse))
  .addNode('rules', node('rules', N.rules))
  .addNode('internal', node('internal', N.internal))
  .addNode('registry', node('registry', AN.registryNode))
  .addNode('sanctions', node('sanctions', AN.sanctionsNode))
  .addNode('media', node('media', AN.mediaNode))
  .addNode('footprint', node('footprint', AN.footprintNode))
  .addNode('conflict', node('conflict', AN.conflictNode))
  .addNode('decide', node('decide', N.decideNode))
  .addNode('communicate', node('communicate', N.communicate))
  .addNode('erp_sync', node('erp_sync', erpSync))
  .addEdge(START, 'ingest')
  .addEdge('ingest', 'sanitise')
  .addEdge('sanitise', 'classify')
  .addEdge('classify', 'extract')
  .addEdge('extract', 'fuse')
  // seven independent checks run in parallel; the decision waits for all of them
  .addEdge('fuse', 'rules')
  .addEdge('fuse', 'internal')
  .addEdge('fuse', 'registry')
  .addEdge('fuse', 'sanctions')
  .addEdge('fuse', 'media')
  .addEdge('fuse', 'footprint')
  .addEdge('fuse', 'conflict')
  .addEdge(['rules', 'internal', 'registry', 'sanctions', 'media', 'footprint', 'conflict'], 'decide')
  .addEdge('decide', 'communicate')
  .addEdge('communicate', 'erp_sync')
  .addEdge('erp_sync', END)
  .compile();

export async function executeRun(runId: number, fast = false) {
  const run = (await q(`SELECT r.*, s.kind, s.form, s.source AS sub_source FROM runs r JOIN submissions s ON s.id=r.submission_id WHERE r.id=$1`, [runId]))[0];
  const docs = await q(`SELECT id, filename, path, declared_type AS "declaredType" FROM documents WHERE submission_id=$1 ORDER BY id`, [run.submission_id]);
  seqs.set(runId, 0);
  tiers.set(runId, {});
  if (!fast && (await q(`SELECT scenario FROM submissions WHERE id=$1`, [run.submission_id]))[0]?.scenario) paced.add(runId);
  try {
    const scope = run.sub_source === 'sandbox' ? 'sandbox' : 'live';
    const final: any = await scopeStore.run({ scope }, () => graph.invoke({ runId, submissionId: run.submission_id, kind: run.kind, scope, form: run.form, docs }));
    // persist outputs
    for (const f of final.flags as Flag[])
      await q(`INSERT INTO flags(run_id, code, severity, owner, message, evidence, decided_by) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [runId, f.code, f.severity, f.owner, f.message, { ...(f.evidence ?? {}), confidential: !!f.confidential, vendorMessage: f.vendorMessage, legal: legalBasis(f.code, run.form.country) ?? null }, f.decidedBy]);
    for (const c of final.candidates as Candidate[]) {
      const chosen = final.canonical[c.field]?.source === c.source && final.canonical[c.field]?.value === c.value;
      const disp = /^(accountNumber|iban)$/.test(c.field) ? '••••' + c.value.slice(-4) : c.value;
      await q(`INSERT INTO field_candidates(run_id, field, value_display, source, method, confidence, chosen) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [runId, c.field, disp, c.source, c.method, c.confidence, chosen]);
    }
    for (const f of final.findings as Finding[])
      await q(`INSERT INTO findings(run_id, kind, severity, summary, url, entity_confidence, dismissed_reason) VALUES ($1,$2,$3,$4,$5,$6,$7)`, [runId, f.kind, f.severity, f.summary, f.url ?? null, f.entityConfidence ?? null, f.dismissedReason ?? null]);
    const d = final.decision;
    const cost = (await q(`SELECT COALESCE(SUM(cost_usd),0) c FROM run_steps WHERE run_id=$1`, [runId]))[0].c;
    const calls = (await q(`SELECT COUNT(*)::int n FROM llm_calls WHERE run_id=$1 AND cache_hit=false`, [runId]))[0].n;
    await q(`UPDATE runs SET status=$2, decision=$3, cost_usd=$4, llm_calls=$5, tier_counts=$6, purity=$7, finished_at=now() WHERE id=$1`, [runId, d.status, d, cost, calls, tiers.get(runId) ?? {}, purity(final.flags as Flag[])]);
    await alerts(runId, run.form.legalName, final.flags as Flag[], scope === 'sandbox');
    emit(runId, { type: 'run', status: d.status, decision: d });
  } catch (e: any) {
    await q(`UPDATE runs SET status='error', decision=$2, finished_at=now() WHERE id=$1`, [runId, { headline: 'Run failed: ' + e.message, reasons: [], status: 'error' }]);
    emit(runId, { type: 'run', status: 'error', decision: { headline: String(e.message) } });
  } finally {
    emit(runId, { type: 'done' });
    seqs.delete(runId); tiers.delete(runId); paced.delete(runId); forgetRun(runId); clearTraceSeq(runId);
  }
}

export async function createRun(submissionId: number, fast = false): Promise<number> {
  const [r] = await q(`INSERT INTO runs(submission_id) VALUES ($1) RETURNING id`, [submissionId]);
  setImmediate(() => executeRun(r.id, fast));
  return r.id;
}


/** Raise internal alerts (and a webhook, outside the sandbox) for the findings compliance must see. Never sent to the vendor. */
async function alerts(runId: number, vendor: string, flags: Flag[], sandbox: boolean) {
  const has = (...codes: string[]) => flags.find((f) => codes.includes(f.code) && f.severity !== 'info');
  const conflict = has('CONFLICT_OF_INTEREST', 'BANK_SHARED_WITH_INSIDER', 'POSSIBLE_CONFLICT');
  if (conflict) await notify({ sandbox, runId, kind: 'conflict', severity: conflict.severity, title: `Conflict of interest flagged: ${vendor}`, body: conflict.message });
  const sanc = has('SANCTIONS_MATCH', 'SANCTIONS_POTENTIAL');
  if (sanc && sanc.severity !== 'warn') await notify({ sandbox, runId, kind: 'sanctions', severity: sanc.severity, title: `Sanctions screening hit: ${vendor}`, body: sanc.message });
  const fraud = has('BANK_SHARED_WITH_OTHER_VENDOR', 'DOCUMENT_TAMPERING', 'LOOKALIKE_VENDOR');
  if (fraud) await notify({ sandbox, runId, kind: 'fraud', severity: fraud.severity, title: `Possible fraud attempt: ${vendor}`, body: fraud.message });
}
