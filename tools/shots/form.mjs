import { chromium } from 'playwright';
const b = await chromium.launch();
const p = await (await b.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
await p.goto('http://localhost:3000/new', { waitUntil: 'networkidle' });
const errs=[]; p.on('pageerror',e=>errs.push(e.message)); await p.waitForTimeout(700); console.log('errors:', errs.length?errs:'none'); await p.screenshot({ path: new URL('./out/new.png', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1') });
await b.close();
