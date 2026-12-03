/**
 * Downloads the public sanctions lists and normalises them into data/sanctions/lists.json.
 *   OFAC SDN (US) · UN Security Council consolidated list · UK Sanctions List (FCDO)
 * EU consolidated list needs a free access token and is not included yet.
 * Run: npm run sanctions:refresh   (schedule daily in production)
 */
import * as fs from 'fs';
import * as path from 'path';
import { config } from '../core/config';
import { csvRows } from '../connectors/erp';

type Entry = { id: string; name: string; type: string; source: string; program: string; country: string; remarks: string };
const clean = (s: string) => (s ?? '').replace(/\s+/g, ' ').replace(/-0-/g, '').trim();
async function get(url: string) {
  const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(180000) });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.text();
}

async function ofac(): Promise<Entry[]> {
  const rows = csvRows(await get('https://www.treasury.gov/ofac/downloads/sdn.csv'));
  return rows.filter((c) => clean(c[1])).map((c) => ({
    id: `ofac-${c[0]}`, name: clean(c[1]), type: clean(c[2]) === 'individual' ? 'individual' : 'entity', source: 'OFAC SDN (US)',
    program: clean(c[3]), country: '', remarks: clean(c[11] ?? '').slice(0, 400),
  }));
}

async function un(): Promise<Entry[]> {
  const xml = await get('https://scsanctions.un.org/resources/xml/en/consolidated.xml');
  const out: Entry[] = [];
  const tag = (b: string, t: string) => clean((b.match(new RegExp(`<${t}>([\\s\\S]*?)</${t}>`)) ?? [])[1] ?? '');
  for (const kind of ['ENTITY', 'INDIVIDUAL'] as const) {
    for (const m of xml.matchAll(new RegExp(`<${kind}>([\\s\\S]*?)</${kind}>`, 'g'))) {
      const b = m[1];
      const ref = tag(b, 'REFERENCE_NUMBER') || tag(b, 'DATAID');
      const primary = kind === 'ENTITY' ? tag(b, 'FIRST_NAME') : ['FIRST_NAME', 'SECOND_NAME', 'THIRD_NAME', 'FOURTH_NAME'].map((t) => tag(b, t)).filter(Boolean).join(' ');
      const meta = { type: kind === 'ENTITY' ? 'entity' : 'individual', source: 'UN Consolidated', program: tag(b, 'UN_LIST_TYPE'), country: '', remarks: tag(b, 'COMMENTS1').slice(0, 400) };
      if (primary) out.push({ id: `un-${ref}`, name: primary, ...meta });
      for (const a of b.matchAll(/<ALIAS_NAME>([\s\S]*?)<\/ALIAS_NAME>/g)) { const n = clean(a[1]); if (n) out.push({ id: `un-${ref}`, name: n, ...meta }); }
    }
  }
  return out;
}

async function uk(): Promise<Entry[]> {
  const text = (await get('https://sanctionslist.fcdo.gov.uk/docs/UK-Sanctions-List.csv')).replace(/^Report Date[^\n]*\n/, '');
  const rows = csvRows(text);
  const h = rows[0]; const ix = (n: string) => h.indexOf(n);
  const [iId, iN1, iN6, iType, iDes, iRegime, iCountry, iOther] = ['Unique ID', 'Name 1', 'Name 6', 'Name type', 'Designation Type', 'Regime Name', 'Address Country', 'Other Information'].map(ix);
  const out: Entry[] = []; const seen = new Set<string>();
  for (const c of rows.slice(1)) {
    if (c[iDes] === 'Ship') continue;
    const individual = c[iDes] === 'Individual';
    const given = [1, 2, 3, 4, 5].map((n) => clean(c[ix(`Name ${n}`)] ?? '')).filter(Boolean).join(' ');
    const name = clean(individual ? `${given} ${c[iN6] ?? ''}` : c[iN6] || given);
    if (!name) continue;
    const key = `${c[iId]}|${name}`;
    if (seen.has(key)) continue; seen.add(key);
    out.push({ id: `uk-${c[iId]}`, name, type: individual ? 'individual' : 'entity', source: 'UK Sanctions List', program: clean(c[iRegime] ?? '').slice(0, 120), country: clean(c[iCountry] ?? ''), remarks: clean(c[iOther] ?? '').slice(0, 300) });
  }
  return out;
}

(async () => {
  const all: Entry[] = [];
  for (const [label, fn] of [['OFAC', ofac], ['UN', un], ['UK', uk]] as const) {
    try { const e = await fn(); console.log(`${label}: ${e.length} names`); all.push(...e); }
    catch (err: any) { console.warn(`${label} failed: ${err.message}`); }
  }
  const dir = path.join(config.root, 'data/sanctions');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'lists.json'), JSON.stringify({ refreshed: new Date().toISOString(), entries: all }));
  console.log(`Wrote ${all.length} entries to data/sanctions/lists.json`);
})();
