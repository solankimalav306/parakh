/**
 * Real-data benchmark for the vendor name matcher, from GLEIF (public, free, no login).
 * Real company names (GB, IN, US) are perturbed in realistic ways to make "same company" pairs;
 * different real companies, including hard ones that share a first word, make the negatives.
 *   npm run benchmark:gleif
 */
import { nameSimilarity } from '../matching/similarity';

type Rec = { legal: string; country: string };

async function page(country: string, n: number): Promise<Rec[]> {
  const url = `https://api.gleif.org/api/v1/lei-records?filter[entity.legalAddress.country]=${country}&page[size]=100&page[number]=${n}`;
  const r = await fetch(url, { headers: { Accept: 'application/vnd.api+json' }, signal: AbortSignal.timeout(30000) });
  if (!r.ok) return [];
  const j: any = await r.json();
  return (j.data ?? []).map((d: any) => ({ legal: d.attributes.entity.legalName?.name as string, country })).filter((x: Rec) => x.legal);
}

function f1(tp: number, fp: number, fn: number) {
  const p = tp / Math.max(1, tp + fp), r = tp / Math.max(1, tp + fn);
  return { precision: p, recall: r, f1: (2 * p * r) / Math.max(1e-9, p + r) };
}

const SUFFIX: [RegExp, string][] = [
  [/\bLimited\b/i, 'Ltd'], [/\bLtd\b\.?/i, 'Limited'], [/\bPrivate Limited\b/i, 'Pvt Ltd'], [/\bPvt\.? Ltd\.?/i, 'Private Limited'],
  [/\bIncorporated\b/i, 'Inc'], [/\bInc\b\.?/i, 'Incorporated'], [/\bCorporation\b/i, 'Corp'], [/&/, 'and'], [/\bLLC\b/i, 'L.L.C.'],
];
let seed = 11;
const rnd = (m: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % m; };
const variants: Record<string, (n: string) => string | null> = {
  'legal-suffix swap': (n) => { for (const [re, to] of SUFFIX) if (re.test(n)) return n.replace(re, to); return null; },
  'case + punctuation': (n) => n.toUpperCase().replace(/[.,]/g, '') + (rnd(2) ? '' : '.'),
  'letter transposition': (n) => { const i = 1 + rnd(Math.max(1, n.length - 3)); return n.length > 6 ? n.slice(0, i) + n[i + 1] + n[i] + n.slice(i + 2) : null; },
  'leading "The" dropped': (n) => (/^the /i.test(n) ? n.replace(/^the /i, '') : null),
  'word order': (n) => { const w = n.split(' '); return w.length >= 3 ? [w[1], w[0], ...w.slice(2)].join(' ') : null; },
};

(async () => {
  const all: Rec[] = [];
  for (const c of ['GB', 'IN', 'US']) for (let n = 1; n <= 4; n++) all.push(...(await page(c, n)));
  const names = [...new Set(all.map((r) => r.legal))].filter((n) => n.split(' ').length >= 2);

  const pos: { kind: string; a: string; b: string }[] = [];
  for (const n of names) for (const [kind, fn] of Object.entries(variants)) { const v = fn(n); if (v && v !== n) pos.push({ kind, a: n, b: v }); }

  const byFirst = new Map<string, string[]>();
  for (const n of names) { const k = n.toLowerCase().split(/\s+/)[0]; byFirst.set(k, [...(byFirst.get(k) ?? []), n]); }
  const hard: [string, string][] = [];
  for (const g of byFirst.values()) for (let i = 0; i + 1 < g.length; i++) if (g[i] !== g[i + 1]) hard.push([g[i], g[i + 1]]);
  const rand: [string, string][] = names.slice(0, 600).map((n) => [n, names[rnd(names.length)]] as [string, string]).filter(([a, b]) => a !== b);

  console.log(`GLEIF: ${all.length} real entities, ${names.length} multi-word legal names (GB, IN, US)`);
  console.log(`  ${pos.length} variants of the SAME company across ${Object.keys(variants).length} realistic change types`);
  console.log(`  ${hard.length} HARD negatives (different companies sharing a first word, e.g. numbered SPVs and trusts), ${rand.length} random negatives\n`);
  console.log('threshold   precision   recall      F1     hard false-match rate');
  for (const t of [0.85, 0.93]) {
    const tp = pos.filter((p) => nameSimilarity(p.a, p.b) >= t).length;
    const fnn = pos.length - tp;
    const fpH = hard.filter(([a, b]) => nameSimilarity(a, b) >= t).length;
    const fpR = rand.filter(([a, b]) => nameSimilarity(a, b) >= t).length;
    const m = f1(tp, fpH + fpR, fnn);
    console.log(`  ${t.toFixed(2)}      ${(m.precision * 100).toFixed(1).padStart(6)}%   ${(m.recall * 100).toFixed(1).padStart(6)}%   ${(m.f1 * 100).toFixed(1).padStart(5)}%    ${((fpH / Math.max(1, hard.length)) * 100).toFixed(1)}% (${fpH}/${hard.length})`);
  }
  console.log('\nRecall by change type at 0.93:');
  for (const kind of Object.keys(variants)) {
    const g = pos.filter((p) => p.kind === kind);
    const ok = g.filter((p) => nameSimilarity(p.a, p.b) >= 0.93).length;
    console.log(`  ${kind.padEnd(24)} ${((ok / Math.max(1, g.length)) * 100).toFixed(1).padStart(5)}%  (${ok}/${g.length})`);
  }
  console.log('\nStill matched wrongly at 0.93 (sample):');
  hard.filter(([a, b]) => nameSimilarity(a, b) >= 0.93).slice(0, 6).forEach(([a, b]) => console.log(`  "${a}"  vs  "${b}"`));
})();
