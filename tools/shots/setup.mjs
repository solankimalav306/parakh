import { chromium } from 'playwright';
const out = (n) => new URL(`./out/${n}.png`, import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
await p.goto('http://localhost:3000/', { waitUntil: 'networkidle' }); await p.waitForTimeout(1800);
console.log('redirected to:', new URL(p.url()).pathname);
await p.screenshot({ path: out('first-run') });
await b.close();
