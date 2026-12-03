import { chromium } from 'playwright';
const [, , scenario, tab = 'Flags', theme = 'light'] = process.argv;
const base = 'http://localhost:3000';
const r = await fetch(`${base}/api/demo/${scenario}`, { method: 'POST' }).then((r) => r.json());
for (let i = 0; i < 90; i++) { const d = await fetch(`${base}/api/runs/${r.runId}`).then((r) => r.json()); if (d.run.status !== 'running') break; await new Promise((s) => setTimeout(s, 500)); }
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: theme })).newPage();
await p.goto(`${base}/runs/${r.runId}`, { waitUntil: 'networkidle' });
await p.getByRole('button', { name: new RegExp('^' + tab) }).click();
await p.waitForTimeout(400);
await p.screenshot({ path: new URL(`./out/${scenario}-${tab}-${theme}.png`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), fullPage: false });
await b.close();
console.log('run', r.runId);
