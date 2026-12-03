// Visual check: drive the real UI and save screenshots. Usage: node shoot.mjs <scenario> [--dark]
import { chromium } from 'playwright';
import fs from 'fs';

const base = 'http://localhost:3000';
const scenario = process.argv[2] ?? 'H-clean-uk';
const dark = process.argv.includes('--dark');
const out = new URL('./out/', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1');
fs.mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, colorScheme: dark ? 'dark' : 'light' });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text()));

await page.goto(base, { waitUntil: 'networkidle' });
await page.screenshot({ path: `${out}queue${dark ? '-dark' : ''}.png` });

// start a sample from the real UI
await page.getByRole('button', { name: /try a sample|hide samples/i }).first().click().catch(() => {});
await page.waitForTimeout(300);
await page.screenshot({ path: `${out}samples${dark ? '-dark' : ''}.png` });
const resp = page.waitForResponse((r) => r.url().includes('/api/demo/') && r.request().method() === 'POST');
await page.locator('button.sample', { hasText: new RegExp(scenario.split('-').slice(1).join(' ').slice(0, 6), 'i') }).first().click().catch(async () => {
  await page.locator('button.sample').first().click();
});
await resp;
await page.waitForURL(/runs\/\d+/);
await page.waitForTimeout(700);
await page.screenshot({ path: `${out}run-live${dark ? '-dark' : ''}.png` });
await page.waitForFunction(() => !document.querySelector('.stamp.run'), null, { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}run-done${dark ? '-dark' : ''}.png`, fullPage: true });
for (const tab of ['Record', 'Research', 'Message', 'Privacy']) {
  await page.getByRole('button', { name: new RegExp('^' + tab) }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${out}tab-${tab.toLowerCase()}${dark ? '-dark' : ''}.png` });
}
await page.goto(base + '/insights', { waitUntil: 'networkidle' });
await page.screenshot({ path: `${out}insights${dark ? '-dark' : ''}.png`, fullPage: true });
await page.goto(base + '/settings', { waitUntil: 'networkidle' });
await page.screenshot({ path: `${out}settings${dark ? '-dark' : ''}.png`, fullPage: true });
console.log('errors:', errors.length ? errors : 'none');
await browser.close();
