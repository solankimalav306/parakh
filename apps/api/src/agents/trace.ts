import { q } from '../core/db';
import { emit } from '../pipeline/events';

export type TraceKind = 'plan' | 'thought' | 'tool_call' | 'observation' | 'finding' | 'final' | 'note';
const seqs = new Map<string, number>();

/** Persist and stream one step of an agent's work, so the UI can show it live and replay it later. */
export async function trace(runId: number, agent: string, kind: TraceKind, text: string, data?: any) {
  const k = `${runId}:${agent}`;
  const seq = (seqs.get(k) ?? 0) + 1;
  seqs.set(k, seq);
  const t = { agent, seq, kind, text: text.slice(0, 1200), data: data ?? null, at: new Date().toISOString() };
  await q(`INSERT INTO agent_traces(run_id, agent, seq, kind, text, data) VALUES ($1,$2,$3,$4,$5,$6)`, [runId, agent, seq, kind, t.text, data === undefined ? null : JSON.stringify(data)]);
  emit(runId, { type: 'trace', trace: t });
}
export const clearTraceSeq = (runId: number) => { for (const k of [...seqs.keys()]) if (k.startsWith(`${runId}:`)) seqs.delete(k); };
