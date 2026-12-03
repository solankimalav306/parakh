import { chromium } from 'playwright';
const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
p.on('console', (m) => console.log('console', m.type(), m.text().slice(0, 200)));
await p.goto('http://localhost:3000/login', { waitUntil: 'networkidle' }); await p.waitForTimeout(2500);
console.log(await p.evaluate(() => { const f = document.querySelector('.form'); if (!f) return 'no .form'; const cs = getComputedStyle(f); return { opacity: cs.opacity, display: cs.display, w: f.getBoundingClientRect().width, h: f.getBoundingClientRect().height, anim: cs.animationName, text: f.textContent.slice(0, 80) }; }));
await p.screenshot({ path: new URL('./out/login-dbg.png', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1') });
await b.close();
