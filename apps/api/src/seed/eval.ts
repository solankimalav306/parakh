/**
 * Evaluation harness: runs every sandbox scenario against the live API, checks the verdict, and runs
 * each one TWICE to prove determinism (same verdict, same flags). Needs an account:
 *   EVAL_EMAIL=... EVAL_PASSWORD=... npm run eval
 */
const BASE = process.env.API ?? 'http://localhost:3000/api';
let cookie = '';

async function j(p: string, init: RequestInit = {}) {
  const r = await fetch(BASE + p, { ...init, headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}), ...(init.headers as any) } });
  const sc = r.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  const text = await r.text();
  try { return JSON.parse(text); } catch { return text; }
}

async function runOnce(id: string) {
  const { runId } = await j(`/sandbox/run/${id}?fast=1`, { method: 'POST' });
  for (let i = 0; i < 300; i++) {
    const d = await j(`/runs/${runId}`);
    if (d.run.status !== 'running') {
      return {
        status: d.run.status as string,
        flags: d.flags.filter((f: any) => f.severity !== 'info').map((f: any) => `${f.severity}:${f.code}`).sort() as string[],
        cost: Number(d.run.cost_usd), calls: d.run.llm_calls as number, purity: d.run.purity as number,
        ms: new Date(d.run.finished_at).getTime() - new Date(d.run.started_at).getTime(),
        tools: d.traces.filter((t: any) => t.kind === 'tool_call').length as number,
      };
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('timeout ' + id);
}

(async () => {
  const email = process.env.EVAL_EMAIL, password = process.env.EVAL_PASSWORD;
  if (!email || !password) { console.error('Set EVAL_EMAIL and EVAL_PASSWORD (an admin or reviewer account).'); process.exit(2); }
  const me = await j('/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  if (!me?.email) { console.error('Login failed'); process.exit(2); }
  const health = await j('/workspace');
  console.log(`AI: ${health.ai}   external: ${health.externalMode}\n`);

  const scenarios = await j('/sandbox/scenarios');
  let fail = 0;
  const rows: string[] = [];
  for (const s of scenarios) {
    await j('/sandbox/restore-vendors', { method: 'POST' });
    const a = await runOnce(s.id);
    if (s.expect === 'approved') await j('/sandbox/restore-vendors', { method: 'POST' });
    const b = await runOnce(s.id);
    const okStatus = a.status === s.expect;
    const same = a.status === b.status && JSON.stringify(a.flags) === JSON.stringify(b.flags);
    if (!okStatus || !same) fail++;
    rows.push(`${okStatus ? 'PASS' : 'FAIL'}  ${s.id.padEnd(26)} expect=${s.expect.padEnd(15)} got=${a.status.padEnd(15)} repeat=${same ? 'identical' : 'DIFFERENT'}  purity=${String(a.purity).padStart(3)}  ${String(a.ms).padStart(6)}ms  ${a.calls} AI calls, ${a.tools} tool calls  flags=[${a.flags.join(', ')}]${same ? '' : `\n      second run: ${b.status} [${b.flags.join(', ')}]`}`);
  }
  console.log('\n' + rows.join('\n'));
  console.log(`\n${scenarios.length - fail}/${scenarios.length} scenarios passed (verdict + determinism)`);
  await j('/sandbox/restore-vendors', { method: 'POST' });
  process.exit(fail ? 1 : 0);
})();
