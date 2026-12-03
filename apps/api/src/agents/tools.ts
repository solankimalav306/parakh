import * as fs from 'fs';
import * as path from 'path';
import { z } from 'zod';
import { config } from '../core/config';
import { useLive } from '../core/scope';
import { AgentTool } from './runtime';
import { normaliseName } from '../matching/similarity';
import { screenName } from '../connectors/sanctions';
import { registryLookup, newsSearch } from '../connectors/external';
import { safeFetch, htmlToText, googleNews, domainFacts } from '../connectors/web';

/**
 * Agent tools. In "replay" mode (default) they read recorded fixtures so a demo behaves identically every time;
 * in "live" mode they reach the real public web. Every observation is plain text for the model to read.
 */

const live = () => useLive();
function fixture<T>(name: string, fallback: T): T {
  const f = path.join(config.root, 'data/fixtures', name);
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : fallback;
}

/** Large companies often refuse automated visitors. That says nothing about the business: report it as unknown, never as page content. */
function blockedNote(r: { status: number; text: string; err?: string }): string | null {
  const t = r.text.slice(0, 600).toLowerCase();
  const denied = r.status === 401 || r.status === 403 || r.status === 429 || r.status === 503 || /access denied|forbidden|captcha|are you a robot|attention required|request blocked/.test(t);
  if (r.status === 0) return `The site could not be reached (${r.err ?? 'no response'}). Treat the website as unknown, not as a concern.`;
  if (denied) return `The website refused automated access (HTTP ${r.status || 'blocked'}). Many large companies do this. It says nothing about the business: treat the website content as unknown, not as a concern.`;
  if (r.status >= 400) return `The page returned HTTP ${r.status} and has no usable content. Treat it as unknown.`;
  return null;
}

export const searchNews: AgentTool = {
  name: 'search_news',
  description: 'Search recent news for a company name. Returns up to 8 headlines with source, date, URL and a snippet. Put the exact company name in the query.',
  schema: z.object({ query: z.string().describe('Company name, optionally with a word like fraud, fine, lawsuit') }),
  run: async ({ query }) => {
    const items = live()
      ? await googleNews(query.includes('"') ? query : `"${query}"`).catch(() => [])
      : (await newsSearch(query.replace(/\b(fraud|fine|fined|lawsuit|sanction|sanctions|investigation|scam|bribery)\b/gi, ''))).map((a) => ({ title: a.title, url: a.url, date: a.date, source: a.source, snippet: a.snippet }));
    if (!items.length) return 'No articles found.';
    return items.map((a, i) => `${i + 1}. ${a.title} | ${a.source}, ${a.date} | ${a.url}\n   ${a.snippet}`).join('\n');
  },
};

export const fetchPage: AgentTool = {
  name: 'fetch_page',
  description: 'Read the text of a web page (first ~2,500 characters). Use it to check whether an article is really about this company.',
  schema: z.object({ url: z.string().url() }),
  run: async ({ url }) => {
    if (!live()) {
      const rec = fixture<any[]>('news.json', []).find((a) => a.url === url);
      return rec ? `${rec.title}\n${rec.snippet}\n(${rec.source}, ${rec.date})` : 'Page not available in recorded sample mode.';
    }
    if (/(^|\.)news\.google\.com$/i.test(new URL(url).hostname)) return 'Google News links are redirect pages and cannot be read directly. Judge from the headline, source and snippet in the search results.';
    const r = await safeFetch(url).catch((e: any) => ({ status: 0, text: '', finalUrl: url, err: e.message as string }));
    const blocked = blockedNote(r);
    return blocked ?? (htmlToText(r.text).slice(0, 2500) || 'The page had no readable text.');
  },
};

export const registry: AgentTool = {
  name: 'registry_lookup',
  description: 'Look up an official company registry record by country (IN, US, UK) and a registration or tax number.',
  schema: z.object({ country: z.enum(['IN', 'US', 'UK']), id: z.string() }),
  run: async ({ country, id }) => {
    const r = await registryLookup(country, [id], undefined);
    return r ? `${r.legalName} | status ${r.status} | incorporated ${r.incorporated ?? 'n/a'} | ${r.address ?? ''} | directors: ${(r.directors ?? []).join(', ') || 'n/a'} | source ${r.source}` : 'No registry record found for that identifier.';
  },
};

export const sanctionsCandidates: AgentTool = {
  name: 'sanctions_candidates',
  description: 'List possible matches on the OFAC (US), UN and UK sanctions lists for a name, with list type, programme and remarks (addresses, aliases, ID numbers). Returns at most 6.',
  schema: z.object({ name: z.string() }),
  run: async ({ name }) => {
    const r = screenName(name, 0.8);
    if (!r.hits.length) return `No candidates at 0.80 similarity or above across ${r.listSize.toLocaleString()} listed names.`;
    return r.hits.slice(0, 6).map((h, i) => `${i + 1}. "${h.name}" | ${h.type} | ${h.source} | programme ${h.program || 'n/a'} | similarity ${h.score}\n   remarks: ${h.remarks || 'none'}`).join('\n');
  },
};

export type Facts = { resolves?: boolean; mx?: boolean; registered?: string; ageDays?: number; known: boolean };
/** Structured domain facts for deterministic checks: recorded fixture in replay mode, real DNS + RDAP in live mode. */
export async function getDomainFacts(domain: string): Promise<Facts> {
  const d = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!live()) {
    const rec = fixture<Record<string, any>>('footprint.json', {})[d];
    return rec ? { resolves: rec.resolves, mx: rec.mx, registered: rec.registered, ageDays: rec.ageDays, known: true } : { known: false };
  }
  const f = await domainFacts(d);
  return { resolves: f.resolves, mx: f.hasMx, registered: f.registered, ageDays: f.ageDays, known: true };
}

export const checkDomain: AgentTool = {
  name: 'check_domain',
  description: 'Check a domain: does it resolve, does it have mail records, when was it registered.',
  schema: z.object({ domain: z.string() }),
  run: async ({ domain }) => {
    const d = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!live()) {
      const rec = fixture<Record<string, any>>('footprint.json', {})[d];
      return rec ? `${d}: resolves=${rec.resolves}, mail records=${rec.mx}, registered ${rec.registered} (${rec.ageDays} days ago), registrar ${rec.registrar ?? 'n/a'}.` : `${d}: no recorded data (recorded sample mode). Treat as unknown, not as a concern.`;
    }
    const f = await domainFacts(d);
    return `${f.domain}: resolves=${f.resolves}, mail records=${f.hasMx}, ${f.registered ? `registered ${f.registered} (${f.ageDays} days ago)` : 'registration date unavailable'}${f.registrar ? `, registrar ${f.registrar}` : ''}.`;
  },
};

export const fetchWebsite: AgentTool = {
  name: 'fetch_website',
  description: 'Read the home page text of a company website (first ~2,000 characters) to see what the business says it does and where it is.',
  schema: z.object({ domain: z.string() }),
  run: async ({ domain }) => {
    const d = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (!live()) return fixture<Record<string, any>>('footprint.json', {})[d]?.site ?? 'No recorded website content (recorded sample mode).';
    const r = await safeFetch(`https://${d}`).catch((e: any) => ({ status: 0, text: '', finalUrl: d, err: e.message as string }));
    const blocked = blockedNote(r);
    return blocked ?? (htmlToText(r.text).slice(0, 2000) || 'The home page had no readable text.');
  },
};

export const norm = normaliseName;
