import * as dns from 'dns/promises';
import * as net from 'net';

/** Safe outbound web access for agents: no private networks, size and time limits, redirects re-checked. */

function isPrivate(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
  }
  const x = ip.toLowerCase();
  return x === '::1' || x.startsWith('fc') || x.startsWith('fd') || x.startsWith('fe80') || x.startsWith('::ffff:127.') || x.startsWith('::ffff:10.') || x.startsWith('::ffff:192.168.');
}

async function assertPublic(u: URL) {
  if (!/^https?:$/.test(u.protocol)) throw new Error('only http(s) URLs are allowed');
  if (net.isIP(u.hostname)) { if (isPrivate(u.hostname)) throw new Error('private address blocked'); return; }
  const addrs = await dns.lookup(u.hostname, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivate(a.address))) throw new Error('host resolves to a private address');
}

export async function safeFetch(url: string, accept = 'text/html,application/xhtml+xml,application/xml,text/plain', maxBytes = 400_000): Promise<{ status: number; text: string; finalUrl: string }> {
  let cur = new URL(url);
  for (let hop = 0; hop < 4; hop++) {
    await assertPublic(cur);
    const r = await fetch(cur, { redirect: 'manual', headers: { 'User-Agent': 'ParakhBot/1.0 (vendor verification)', Accept: accept }, signal: AbortSignal.timeout(9000) });
    if (r.status >= 300 && r.status < 400 && r.headers.get('location')) { cur = new URL(r.headers.get('location')!, cur); continue; }
    const reader = r.body?.getReader();
    let got = 0; const chunks: Buffer[] = [];
    while (reader) { const { done, value } = await reader.read(); if (done) break; got += value.length; chunks.push(Buffer.from(value)); if (got >= maxBytes) { await reader.cancel(); break; } }
    return { status: r.status, text: Buffer.concat(chunks).toString('utf8'), finalUrl: cur.toString() };
  }
  throw new Error('too many redirects');
}

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|svg|iframe)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

export type NewsItem = { title: string; url: string; date: string; source: string; snippet: string };

/** Google News RSS: free, no key. Returns the newest matches for a quoted company name. */
export async function googleNews(query: string, max = 8): Promise<NewsItem[]> {
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en&gl=US&ceid=US:en`;
  const { text } = await safeFetch(url, 'application/rss+xml,application/xml,text/xml', 600_000);
  const items: NewsItem[] = [];
  for (const m of text.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const b = m[1];
    const g = (t: string) => (b.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) ?? [])[1] ?? '';
    const unwrap = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
    const title = htmlToText(unwrap(g('title')));
    if (title) items.push({ title, url: unwrap(g('link')).trim(), date: unwrap(g('pubDate')).slice(0, 16), source: htmlToText(unwrap(g('source'))), snippet: htmlToText(unwrap(g('description'))).slice(0, 240) });
    if (items.length >= max) break;
  }
  return items;
}

let rdapMap: Record<string, string> | null = null;
/** RDAP server for a TLD, from the IANA bootstrap file (rdap.org is unreliable). */
async function rdapBase(domain: string): Promise<string | undefined> {
  if (!rdapMap) {
    try {
      const j: any = await (await fetch('https://data.iana.org/rdap/dns.json', { signal: AbortSignal.timeout(8000) })).json();
      rdapMap = {}; for (const [tlds, urls] of j.services) for (const t of tlds) rdapMap[t] = urls[0];
    } catch { rdapMap = {}; }
  }
  const parts = domain.split('.');
  return rdapMap[parts.slice(-1)[0]];
}

export type DomainFacts = { domain: string; resolves: boolean; hasMx: boolean; registered?: string; ageDays?: number; registrar?: string; error?: string };

export async function domainFacts(domain: string): Promise<DomainFacts> {
  const d = domain.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const out: DomainFacts = { domain: d, resolves: false, hasMx: false };
  try { out.resolves = (await dns.resolve4(d).catch(() => dns.resolve6(d))).length > 0; } catch { /* NXDOMAIN */ }
  try { out.hasMx = (await dns.resolveMx(d)).length > 0; } catch { /* none */ }
  try {
    const base = await rdapBase(d);
    const r = base ? await fetch(`${base}domain/${encodeURIComponent(d)}`, { headers: { Accept: 'application/rdap+json' }, signal: AbortSignal.timeout(8000) }) : ({ ok: false } as any);
    if (r.ok) {
      const j: any = await r.json();
      const reg = (j.events ?? []).find((e: any) => e.eventAction === 'registration')?.eventDate;
      if (reg) { out.registered = String(reg).slice(0, 10); out.ageDays = Math.floor((Date.now() - new Date(reg).getTime()) / 864e5); }
      out.registrar = (j.entities ?? []).find((e: any) => (e.roles ?? []).includes('registrar'))?.vcardArray?.[1]?.find((x: any) => x[0] === 'fn')?.[3];
    }
  } catch (e: any) { out.error = 'registration data unavailable'; }
  return out;
}
