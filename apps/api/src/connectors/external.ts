import * as fs from 'fs';
import * as path from 'path';
import { config } from '../core/config';
import { useLive } from '../core/scope';
import { normaliseName } from '../matching/similarity';
import { googleNews } from './web';

/**
 * Registry + news connectors.
 *  - Sandbox runs read recorded fixtures (fictional companies), so scenarios repeat exactly.
 *  - Real runs never read a fixture: registry = Companies House (with COMPANIES_HOUSE_KEY, UK) and GLEIF (free,
 *    covers entities that hold a Legal Entity Identifier); news = Google News.
 */

function fixture<T>(name: string): T {
  const f = path.join(config.root, 'data/fixtures', name);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : ([] as any);
}

export type RegistryRecord = {
  country: string; key: string; legalName: string; status: 'active' | 'dissolved' | 'struck-off';
  incorporated?: string; address?: string; directors?: string[]; source: string;
};

/** Is there a registry we can trust to say "this company does not exist" for this country? */
export function authoritativeRegistry(country: string): boolean {
  return !useLive() || (country === 'UK' && !!process.env.COMPANIES_HOUSE_KEY);
}
export function registrySources(country: string): string {
  if (!useLive()) return 'recorded sample registry';
  return country === 'UK' && process.env.COMPANIES_HOUSE_KEY ? 'UK Companies House and GLEIF' : 'GLEIF (entities with a Legal Entity Identifier only)';
}

export async function registryLookup(country: string, keys: string[], name?: string): Promise<RegistryRecord | null> {
  const wanted = keys.filter(Boolean).map((k) => k.replace(/[\s-]/g, '').toUpperCase());
  if (!useLive()) {
    const hit = fixture<RegistryRecord[]>('registry.json').find((r) => r.country === country && wanted.includes(r.key.replace(/[\s-]/g, '').toUpperCase()));
    return hit ? { ...hit, source: hit.source + ' (recorded sample)' } : null;
  }

  if (country === 'UK' && process.env.COMPANIES_HOUSE_KEY) {
    for (const k of wanted) {
      if (!/^(\d{8}|[A-Z]{2}\d{6})$/.test(k)) continue;
      const r = await fetch(`https://api.company-information.service.gov.uk/company/${k}`, {
        headers: { Authorization: 'Basic ' + Buffer.from(process.env.COMPANIES_HOUSE_KEY + ':').toString('base64') }, signal: AbortSignal.timeout(10000),
      }).catch(() => null);
      if (r?.ok) {
        const j: any = await r.json();
        return { country, key: k, legalName: j.company_name, status: j.company_status === 'active' ? 'active' : 'dissolved', incorporated: j.date_of_creation, address: Object.values(j.registered_office_address ?? {}).join(', '), source: 'UK Companies House' };
      }
    }
  }

  // GLEIF: free, no key. Try the registration number first (GB company numbers are stored as "registeredAs"), then the name.
  const iso = country === 'UK' ? 'GB' : country;
  const tries: string[] = [];
  for (const k of wanted) tries.push(`filter[entity.registeredAs]=${encodeURIComponent(k)}&filter[entity.legalAddress.country]=${iso}`);
  if (name) tries.push(`filter[entity.legalName]=${encodeURIComponent(name)}&filter[entity.legalAddress.country]=${iso}`);
  for (const q of tries) {
    const r = await fetch(`https://api.gleif.org/api/v1/lei-records?${q}&page[size]=3`, { headers: { Accept: 'application/vnd.api+json' }, signal: AbortSignal.timeout(10000) }).catch(() => null);
    if (!r?.ok) continue;
    const j: any = await r.json();
    const e = j.data?.[0]?.attributes?.entity;
    if (e?.legalName?.name) {
      return {
        country, key: j.data[0].id, legalName: e.legalName.name, status: e.status === 'ACTIVE' ? 'active' : 'dissolved',
        incorporated: e.creationDate?.slice(0, 10), address: [e.legalAddress?.addressLines?.join(', '), e.legalAddress?.city, e.legalAddress?.postalCode].filter(Boolean).join(', '), source: 'GLEIF',
      };
    }
  }
  return null;
}

export type NewsArticle = { title: string; url: string; date: string; snippet: string; source: string };

export async function newsSearch(companyName: string): Promise<NewsArticle[]> {
  if (!useLive()) {
    const core = normaliseName(companyName).split(' ').filter((t) => t.length > 2).slice(0, 3);
    return fixture<NewsArticle[]>('news.json')
      .filter((a) => { const t = normaliseName(a.title + ' ' + a.snippet); return core.length > 0 && core.every((c) => t.includes(c)); })
      .map((h) => ({ ...h, source: h.source + ' (recorded sample)' }));
  }
  try { return (await googleNews(`"${companyName}"`, 8)).map((a) => ({ title: a.title, url: a.url, date: a.date, snippet: a.snippet, source: a.source || 'Google News' })); }
  catch { return []; }
}
