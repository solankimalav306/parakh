import * as fs from 'fs';
import * as path from 'path';
import { config } from '../core/config';
import { coreName, jaroWinkler, jaccard, normaliseName } from '../matching/similarity';

/**
 * Sanctions screening runs LOCALLY against the downloaded OFAC SDN list (public, free) plus a small
 * set of clearly fictional demo entries. An inverted token index is the blocker; Jaro–Winkler / Jaccard
 * on legal-suffix-stripped names is the matcher. Zero API cost, zero data leaving the machine.
 */

type Entry = { id: string; name: string; core: string; type: string; program: string; source: string; remarks: string };

let entries: Entry[] | null = null;
let refreshed = '';
export const listsInfo = () => { load(); return { refreshed, size: entries!.length, sources: ['OFAC SDN (US)', 'UN Consolidated', 'UK Sanctions List'] }; };
let index = new Map<string, number[]>();
const STOP = new Set(['and', 'the', 'of', 'trading', 'group', 'international', 'company', 'general', 'services', 'holding', 'holdings']);

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
    else if (c === ',' && !q) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

function load() {
  if (entries) return;
  entries = [];
  // Preferred: merged OFAC + UN + UK list built by `npm run sanctions:refresh`
  const merged = path.join(config.root, 'data/sanctions/lists.json');
  const sdn = path.join(config.root, 'data/sanctions/sdn.csv');
  if (fs.existsSync(merged)) {
    const j = JSON.parse(fs.readFileSync(merged, 'utf8'));
    refreshed = j.refreshed;
    for (const e of j.entries) {
      const core = coreName(e.name);
      if (core) entries.push({ id: e.id, name: e.name, core, type: e.type, program: e.program, source: e.source, remarks: [e.country, e.remarks].filter(Boolean).join(' | ') });
    }
  } else if (fs.existsSync(sdn)) {
    for (const line of fs.readFileSync(sdn, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue;
      const c = parseCsvLine(line);
      if (!c[1] || c[1].trim() === '' || c[1].includes('-0-')) continue;
      const type = c[2]?.trim().replace('-0-', '');
      entries.push({ id: `ofac-${c[0]}`, name: c[1], core: coreName(c[1]), type: type || 'entity', program: c[3]?.trim(), source: 'OFAC SDN', remarks: (c[11] ?? '').replace('-0-', '').trim() });
    }
  }
  const demo = path.join(config.root, 'data/fixtures/sanctions-demo.json');
  if (fs.existsSync(demo)) {
    for (const d of JSON.parse(fs.readFileSync(demo, 'utf8'))) {
      entries.push({ id: d.id, name: d.name, core: coreName(d.name), type: 'entity', program: d.program, source: 'Demo watchlist (fictional)', remarks: d.remarks ?? '' });
    }
  }
  entries.forEach((e, i) => {
    for (const t of new Set(e.core.split(' ').filter((t) => t.length > 2 && !STOP.has(t)))) {
      if (!index.has(t)) index.set(t, []);
      index.get(t)!.push(i);
    }
  });
}

export type SanctionsHit = { id: string; name: string; program: string; source: string; score: number; type: string; remarks: string };

export function screenName(name: string, min = 0.88): { hits: SanctionsHit[]; listSize: number; candidates: number } {
  load();
  const core = coreName(name);
  const toks = core.split(' ').filter((t) => t.length > 2 && !STOP.has(t));
  const cand = new Map<number, number>();
  for (const t of toks) for (const i of index.get(t) ?? []) cand.set(i, (cand.get(i) ?? 0) + 1);
  const hits: SanctionsHit[] = [];
  for (const [i, shared] of cand) {
    const e = entries![i];
    // require the shared tokens to cover most of the shorter name; avoids "one common word" false hits
    const need = Math.max(1, Math.min(toks.length, e.core.split(' ').length) - (toks.length > 2 ? 1 : 0));
    if (shared < need) continue;
    // Typos are only plausible between names with the same number of words; otherwise require token overlap.
    // This stops "Zenith Traders" matching the one-word entry "ZENITH" on a shared prefix.
    const sameShape = core.split(' ').length === e.core.split(' ').length;
    const score = sameShape ? Math.max(jaroWinkler(core, e.core), jaccard(core, e.core)) : jaccard(core, e.core);
    if (score >= min) hits.push({ id: e.id, name: e.name, program: e.program, source: e.source, score: Math.round(score * 100) / 100, type: e.type, remarks: e.remarks.slice(0, 400) });
  }
  hits.sort((a, b) => b.score - a.score);
  return { hits: hits.slice(0, 5), listSize: entries!.length, candidates: cand.size };
}

export const _normalise = normaliseName;
