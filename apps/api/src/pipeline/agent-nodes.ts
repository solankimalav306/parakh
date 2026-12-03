import { z } from 'zod';
import { q } from '../core/db';
import { hmac } from '../core/crypto';
import { getPolicy } from '../core/db';
import { config } from '../core/config';
import { llmEnabled, llmCall } from '../llm/llm';
import { runAgent } from '../agents/runtime';
import { trace } from '../agents/trace';
import { searchNews, fetchPage, registry, sanctionsCandidates, checkDomain, fetchWebsite, getDomainFacts } from '../agents/tools';
import { screenName } from '../connectors/sanctions';
import { registryLookup, newsSearch, authoritativeRegistry, registrySources } from '../connectors/external';
import { modeLabel } from '../core/scope';
import { nameSimilarity, jaccard } from '../matching/similarity';
import { personMatch } from '../matching/person';
import { fsWeights } from '../matching/fellegi';
import { Finding, Flag } from './types';
import { S, NodeOut, flag, ADVERSE, identityEvidence } from './nodes';

const FREE_MAIL = /^(gmail|yahoo|outlook|hotmail|proton|icloud|rediffmail|live|aol)\./i;

/** What an agent may be told about the vendor: public identifiers only. No contact person, no bank details. */
function publicIdentity(s: S): string {
  const f = s.form, c = s.canonical;
  const ids = [c.companyNo?.value ?? f.companyNo, c.taxId?.value ?? f.taxId].filter(Boolean).join(', ');
  return `Legal name: ${c.legalName?.value ?? f.legalName}\nCountry: ${f.country}\nRegistered address: ${c.address?.value ?? f.address ?? 'unknown'}\nPublic registration / tax numbers: ${ids || 'none given'}`;
}
const agentOn = async (key: 'media' | 'sanctions' | 'footprint') => llmEnabled() && (await getPolicy()).data.agents?.[key] !== false;
const maxSteps = async () => (await getPolicy()).data.agents?.maxSteps ?? 5;

/* ─────────────────────────── registry (deterministic tool) ─────────────────────────── */
export async function registryNode(s: S): Promise<NodeOut> {
  const flags: Flag[] = [], findings: Finding[] = [];
  const name = s.canonical.legalName?.value ?? s.form.legalName;
  const keys = [s.canonical.companyNo?.value, s.canonical.taxId?.value, s.form.companyNo, s.form.taxId].filter(Boolean) as string[];
  const reg = await registryLookup(s.form.country, keys, name);
  if (!reg) {
    const authoritative = authoritativeRegistry(s.form.country);
    flags.push(flag(authoritative
      ? { code: 'REGISTRY_NOT_FOUND', severity: 'warn', owner: 'reviewer', decidedBy: 'rule', message: `Could not confirm "${name}" in the ${s.form.country} company registry.` }
      : { code: 'REGISTRY_UNVERIFIED', severity: 'info', owner: 'reviewer', decidedBy: 'rule', message: `Not verified against a registry: only ${registrySources(s.form.country)} is connected for ${s.form.country}, so absence there proves nothing. Connect a national registry source to automate this check.` }));
    return { update: { flags }, tier: 'rule', summary: authoritative ? `Not found in the ${s.form.country} registry` : `Could not verify: ${registrySources(s.form.country)} has no record (not proof of absence)`, detail: { ids: keys.length, source: registrySources(s.form.country) } };
  }
  findings.push({ kind: 'registry', severity: 'info', summary: `${reg.source}: ${reg.legalName}, ${reg.status}${reg.incorporated ? `, incorporated ${reg.incorporated}` : ''}` });
  const sim = nameSimilarity(name, reg.legalName);
  if (sim < 0.85) flags.push(flag({ code: 'REGISTRY_NAME_MISMATCH', severity: 'high', owner: 'reviewer', decidedBy: 'rule', message: `Registry lists "${reg.legalName}", but the submission says "${name}" (similarity ${sim.toFixed(2)}).`, evidence: { registry: reg.legalName, submitted: name } }));
  if (reg.status !== 'active') flags.push(flag({ code: 'REGISTRY_INACTIVE', severity: 'high', owner: 'reviewer', decidedBy: 'rule', message: `Registry shows "${reg.legalName}" as ${reg.status}.` }));
  return { update: { flags, findings }, tier: 'rule', summary: `${reg.legalName} is ${reg.status} on the ${s.form.country} registry${sim < 0.85 ? ' but the name differs' : ''}`, detail: { record: reg } };
}

/* ─────────────────────────── sanctions: screen, then an analyst agent reviews hits ─────────────────────────── */
const SanctionsReport = z.object({
  summary: z.string(),
  verdicts: z.array(z.object({
    candidate: z.string(), list: z.string(),
    verdict: z.enum(['same', 'different', 'unsure']),
    confidence: z.number(), reason: z.string(),
  })),
});

export async function sanctionsNode(s: S): Promise<NodeOut> {
  const flags: Flag[] = [], findings: Finding[] = [];
  const name = s.canonical.legalName?.value ?? s.form.legalName;
  const holder = s.canonical.accountHolder?.value;
  const names = [...new Set([name, holder].filter(Boolean) as string[])];
  let listSize = 0;
  const hits: { screened: string; h: ReturnType<typeof screenName>['hits'][number] }[] = [];
  for (const n of names) { const r = screenName(n, 0.8); listSize = r.listSize; r.hits.forEach((h) => hits.push({ screened: n, h })); }

  if (!hits.length) return { update: { flags, findings }, tier: 'rule', summary: `Clear against ${listSize.toLocaleString()} listed names (OFAC, UN, UK)`, detail: { screened: names } };

  // Level-1 review by an agent: a bare name similarity is not a match
  let verdicts: z.infer<typeof SanctionsReport>['verdicts'] = [];
  let tier: 'rule' | 'agent' = 'rule', cost = 0, failure: string | undefined;
  if (await agentOn('sanctions')) {
    const list = hits.slice(0, 6).map((x, i) => `${i + 1}. Screened name "${x.screened}" ~ listed "${x.h.name}" | ${x.h.type} | ${x.h.source} | programme ${x.h.program || 'n/a'} | similarity ${x.h.score}\n   remarks: ${x.h.remarks || 'none'}`).join('\n');
    const r = await runAgent<z.infer<typeof SanctionsReport>>({
      runId: s.runId, agent: 'sanctions',
      system: 'You are a sanctions-screening analyst doing level-1 review of fuzzy name hits for a payments-control team. A hit is "same" only if the name AND at least one other identifier (country, address, registration number, entity type, known alias) is consistent with the vendor. A name similarity on its own is NOT enough. If the list remarks do not let you decide, answer "unsure". Be conservative: never clear a hit you cannot explain.',
      goal: `Vendor under review:\n${publicIdentity(s)}\n\nPossible sanctions matches found by name screening:\n${list}\n\nFor each candidate give a verdict (same / different / unsure) with a one-sentence reason that cites the evidence. You may search for aliases or check the company registry.`,
      tools: [sanctionsCandidates, registry], output: SanctionsReport, maxSteps: await maxSteps(),
    });
    cost = r.cost; failure = r.failure;
    if (r.value) { verdicts = r.value.verdicts; tier = 'agent'; }
  }

  for (const { screened, h } of hits.slice(0, 6)) {
    const v = verdicts.find((x) => normalised(x.candidate) === normalised(h.name));
    const strong = h.score >= 0.95;
    findings.push({ kind: 'sanctions', severity: strong ? 'critical' : 'high', summary: `"${screened}" ~ "${h.name}" (${h.program || h.source}) on ${h.source}, similarity ${h.score}${v ? `. Analyst: ${v.verdict}, ${v.reason}` : ''}`, entityConfidence: v ? (v.verdict === 'same' ? v.confidence : 1 - v.confidence) : undefined });
  }
  const top = hits[0];
  const topV = verdicts.find((x) => normalised(x.candidate) === normalised(top.h.name));
  const strong = top.h.score >= 0.95;
  // An agent may lower the urgency of a fuzzy hit, but a hit is never auto-cleared: a person has to clear it.
  const sev = topV?.verdict === 'different' && topV.confidence >= 0.7 && !strong ? 'warn' : strong && topV?.verdict !== 'different' ? 'critical' : 'high';
  flags.push(flag({
    code: strong ? 'SANCTIONS_MATCH' : 'SANCTIONS_POTENTIAL', severity: sev, owner: 'reviewer', confidential: true, decidedBy: tier === 'agent' ? 'agent' : 'rule',
    message: `"${top.screened}" ${strong ? 'matches' : 'is similar to'} listed party "${top.h.name}" (${top.h.source}, ${top.h.program || 'n/a'}).${topV ? ` Analyst view: ${topV.verdict} (${Math.round(topV.confidence * 100)}%), ${topV.reason}` : ''}`,
    evidence: { ...top.h, analyst: topV ?? null },
  }));
  if (failure) await trace(s.runId, 'sanctions', 'note', `Agent unavailable (${failure}); used name screening alone.`);
  return { update: { flags, findings }, tier, cost, summary: `${hits.length} possible list hit${hits.length === 1 ? '' : 's'} · ${tier === 'agent' ? 'analyst agent reviewed' : 'screened by name'} · top: "${top.h.name}" (${top.h.score})`, detail: { hits: hits.slice(0, 6).map((x) => ({ screened: x.screened, listed: x.h.name, score: x.h.score, source: x.h.source })), verdicts } };
}
const normalised = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');

/* ─────────────────────────── adverse media agent ─────────────────────────── */
const MediaReport = z.object({
  summary: z.string(),
  findings: z.array(z.object({
    headline: z.string(), url: z.string(), date: z.string(),
    category: z.enum(['fraud', 'sanctions', 'litigation', 'insolvency', 'regulatory', 'bribery', 'safety', 'other', 'none']),
    about_this_vendor: z.enum(['yes', 'no', 'unsure']),
    confidence: z.number(), reason: z.string(),
  })),
});

export async function mediaNode(s: S): Promise<NodeOut> {
  const policy = (await getPolicy()).data;
  const flags: Flag[] = [], findings: Finding[] = [];
  const name = s.canonical.legalName?.value ?? s.form.legalName;
  let tier: 'agent' | 'rule' | 'llm' = 'rule', cost = 0, adverse = 0, dismissed = 0, note = '';

  type F = z.infer<typeof MediaReport>['findings'][number];
  let items: F[] | null = null;

  if (await agentOn('media')) {
    const r = await runAgent<z.infer<typeof MediaReport>>({
      runId: s.runId, agent: 'media',
      system: 'You are an adverse-media analyst for a payments-control team. Find credible news about fraud, sanctions, bribery, litigation, insolvency or regulatory action involving THIS company, and for every article decide whether it is about this company or only a company with a similar name. Many companies share names, so check legal form (LLC vs Pvt Ltd), country, city and registration number before saying "yes". Cite the URL of every article. If you find nothing relevant, submit an empty list.',
      goal: `Investigate this vendor:\n${publicIdentity(s)}\n\nSearch the news for the company name, read an article when its headline is ambiguous, and report every article about fraud, sanctions, litigation, insolvency, regulatory action or bribery, including same-name articles you dismissed (with the reason).`,
      tools: [searchNews, fetchPage], output: MediaReport, maxSteps: await maxSteps(),
    });
    cost = r.cost;
    if (r.value) { items = r.value.findings; tier = 'agent'; note = r.value.summary; }
    else note = `Agent unavailable (${r.failure}); used the rule-based check.`;
  }

  if (items === null) {
    // deterministic fallback: headline search + evidence scoring (+ optional closed-answer AI judge)
    const arts = (await newsSearch(name)).slice(0, 6);
    items = [];
    for (const a of arts) {
      const text = `${a.title}. ${a.snippet}`;
      const ev = identityEvidence(text, s);
      items.push({ headline: a.title, url: a.url, date: a.date, category: ADVERSE.test(text) ? 'other' : 'none', about_this_vendor: ev.conf >= policy.adverseMediaConfidence ? 'yes' : ev.conf > 0.35 ? 'unsure' : 'no', confidence: ev.conf, reason: ev.why.join(', ') });
    }
  }

  for (const f of items) {
    const adverseCat = f.category !== 'none';
    // ensemble guard: an agent "yes" is downgraded when plain evidence (legal form, place) clearly contradicts it
    const ev = identityEvidence(`${f.headline}`, s);
    let who = f.about_this_vendor;
    let reason = f.reason;
    if (who === 'yes' && ev.conf < 0.25) { who = 'unsure'; reason += ` (downgraded: ${ev.why.join(', ')})`; }
    if (who === 'yes' && adverseCat && f.confidence >= policy.adverseMediaConfidence) {
      adverse++;
      findings.push({ kind: 'adverse_media', severity: 'high', summary: f.headline, url: f.url, entityConfidence: f.confidence });
      flags.push(flag({ code: 'ADVERSE_MEDIA', severity: 'high', owner: 'reviewer', confidential: true, decidedBy: tier, message: `Adverse media (${f.category}) about this vendor, ${Math.round(f.confidence * 100)}% sure: "${f.headline}" (${f.date}).`, evidence: { url: f.url, why: reason } }));
    } else if (who === 'unsure' && adverseCat) {
      findings.push({ kind: 'adverse_media', severity: 'warn', summary: f.headline, url: f.url, entityConfidence: f.confidence, dismissedReason: undefined });
      flags.push(flag({ code: 'ADVERSE_MEDIA_UNSURE', severity: 'warn', owner: 'reviewer', confidential: true, decidedBy: tier, message: `Possible adverse media, could not confirm it is this vendor: "${f.headline}". ${reason}`, evidence: { url: f.url, why: reason } }));
    } else {
      dismissed++;
      findings.push({ kind: 'news', severity: 'info', summary: f.headline, url: f.url, entityConfidence: f.confidence, dismissedReason: who === 'no' ? `Probably a different company: ${reason}` : undefined });
    }
  }
  return {
    update: { flags, findings }, tier, cost,
    summary: `${tier === 'agent' ? 'Agent searched the news' : 'Searched the news'} · ${items.length} article${items.length === 1 ? '' : 's'} · ${adverse} adverse about this vendor, ${dismissed} dismissed${note && tier !== 'agent' ? ` · ${note}` : ''}`,
    detail: { mode: modeLabel(), agent: tier === 'agent', note },
  };
}

/* ─────────────────────────── digital footprint agent ─────────────────────────── */
const FootprintReport = z.object({
  summary: z.string(),
  website_found: z.boolean(),
  email_domain_matches_business: z.enum(['yes', 'no', 'unknown']),
  domain_age_days: z.number(),
  concerns: z.array(z.string()),
  verdict: z.enum(['consistent', 'suspicious', 'insufficient']),
});

export async function footprintNode(s: S): Promise<NodeOut> {
  const flags: Flag[] = [];
  const email = s.form.email ?? '';
  const domain = email.split('@')[1]?.toLowerCase();
  const name = s.canonical.legalName?.value ?? s.form.legalName;
  if (!domain) return { update: { flags }, tier: 'rule', summary: 'No contact email on the submission: nothing to check' };
  if (FREE_MAIL.test(domain)) {
    flags.push(flag({ code: 'FREE_EMAIL_DOMAIN', severity: 'info', owner: 'reviewer', decidedBy: 'rule', message: `The contact email uses a free mail provider (${domain}) rather than a company domain.` }));
    return { update: { flags }, tier: 'rule', summary: `Free mail domain (${domain}): no company website to check` };
  }

  const facts = await getDomainFacts(domain);
  // Missing data is never a concern: with no recorded data (replay mode) there is nothing for an agent to verify.
  if (!facts.known) return { update: { flags }, tier: 'rule', summary: `${domain}: no recorded data, nothing to verify`, detail: { domain, known: false } };
  let tier: 'agent' | 'rule' = 'rule', cost = 0, summary = '', concerns: string[] = [], verdict: 'consistent' | 'suspicious' | 'insufficient' = 'insufficient';
  if (await agentOn('footprint')) {
    const r = await runAgent<z.infer<typeof FootprintReport>>({
      runId: s.runId, agent: 'footprint',
      system: 'You verify that a vendor\'s digital footprint is consistent with the business it claims to be. Check the contact email domain, when it was registered, and whether the website exists and describes the same kind of business in the same place. A very young domain (under 90 days) for a company incorporated years ago is a concern. Missing data is NOT a concern: say "insufficient". A website that refuses automated access (403, access denied, captcha) is also NOT a concern: large companies do this.',
      goal: `Vendor:\n${publicIdentity(s)}\nContact email domain: ${domain}\n\nCheck the domain and read the website, then report whether the footprint is consistent with this business.`,
      tools: [checkDomain, fetchWebsite], output: FootprintReport, maxSteps: await maxSteps(),
    });
    cost = r.cost;
    if (r.value) { tier = 'agent'; summary = r.value.summary; concerns = r.value.concerns; verdict = r.value.verdict; if (r.value.domain_age_days >= 0 && facts.ageDays === undefined) facts.ageDays = r.value.domain_age_days; }
  }
  if (tier === 'rule') {
    if (facts.known && facts.resolves === false) concerns.push(`${domain} does not resolve`);
    if (facts.known && facts.ageDays !== undefined && facts.ageDays < 90) concerns.push(`${domain} was registered only ${facts.ageDays} days ago`);
    verdict = concerns.length ? 'suspicious' : facts.known ? 'consistent' : 'insufficient';
    summary = facts.known ? `Domain facts checked without AI` : 'No data available for this domain';
  }
  if (facts.ageDays !== undefined && facts.ageDays < 90 && !concerns.some((c) => /day/.test(c))) concerns.push(`${domain} was registered only ${facts.ageDays} days ago`);
  if (verdict === 'suspicious' || concerns.length)
    flags.push(flag({ code: facts.ageDays !== undefined && facts.ageDays < 90 ? 'NEW_DOMAIN' : 'DIGITAL_FOOTPRINT_SUSPICIOUS', severity: 'warn', owner: 'reviewer', confidential: true, decidedBy: tier, message: `Digital footprint of ${name} raises concerns: ${concerns.join('; ') || summary}.`, evidence: { domain, ...facts, concerns } }));
  return { update: { flags }, tier, cost, summary: `${domain}: ${verdict}${facts.ageDays !== undefined ? ` · domain ${facts.ageDays} days old` : ''}${concerns.length ? ` · ${concerns.length} concern${concerns.length === 1 ? '' : 's'}` : ''}`, detail: { domain, facts, verdict, concerns, agent: tier === 'agent' } };
}

/* ─────────────────────────── conflict of interest ─────────────────────────── */
const COIJudge = z.object({ verdict: z.enum(['likely_same_person', 'likely_different', 'unsure']), reason: z.string() });

export async function conflictNode(s: S): Promise<NodeOut> {
  const flags: Flag[] = [], findings: Finding[] = [];
  const source = s.scope === 'sandbox' ? 'sandbox' : 'live';
  const insiders: any[] = await q(`SELECT * FROM insiders WHERE source=$1`, [source]);
  if (!insiders.length) return { update: { flags }, tier: 'rule', summary: source === 'sandbox' ? 'No sandbox insiders loaded' : 'No conflict-of-interest register imported yet. Add one under Integrations.', detail: { register: 0 } };

  const f = s.form, c = s.canonical;
  const reg = await registryLookup(f.country, [c.companyNo?.value, c.taxId?.value, f.companyNo, f.taxId].filter(Boolean) as string[]);
  const personal = (n?: string) => !!n && !/\b(ltd|limited|llc|inc|pvt|plc|llp|corp|co|company|bank|trading|traders|enterprises|industries)\b/i.test(n);
  const people: { name: string; role: string }[] = [
    ...(f.contactName ? [{ name: f.contactName, role: 'contact' }] : []),
    ...(reg?.directors ?? []).map((n) => ({ name: n, role: 'director' })),
    ...(personal(c.accountHolder?.value) ? [{ name: c.accountHolder!.value, role: 'account holder' }] : []),
  ];
  const acct = (c.iban?.value ?? c.accountNumber?.value ?? '').replace(/\s/g, '');
  const bankHash = acct ? hmac(acct) : '';
  const phoneKey = (f.phone ?? '').replace(/\D/g, '').slice(-10);
  const phoneHash = phoneKey.length >= 9 ? hmac(phoneKey) : '';
  const addrs = [c.address?.value ?? f.address, reg?.address].filter(Boolean) as string[];
  const vendorNames = [c.legalName?.value ?? f.legalName, ...people.map((p) => p.name)];

  type Hit = { ref: string; role: string; dept: string; total: number; shared: string[]; nameNote: string; who?: string; person?: string; bank: boolean };
  const hits: Hit[] = [];
  for (const ins of insiders) {
    let best: { level: string; detail: string; who: string; person: string } | null = null;
    for (const p of people) {
      const m = personMatch(p.name, ins.name);
      const rank = { exact: 3, strong: 2, possible: 1, none: 0 } as any;
      if (m.level !== 'none' && (!best || rank[m.level] > rank[best.level])) best = { level: m.level, detail: m.detail, who: p.role, person: p.name };
    }
    const addrHit = !!ins.address && addrs.some((a) => jaccard(a, ins.address) >= 0.6);
    const phoneHit = !!phoneHash && ins.phone_hash === phoneHash;
    const bankHit = !!bankHash && ins.bank_hash === bankHash;
    const relatedHit = (ins.related ?? []).some((r: string) => vendorNames.some((v) => nameSimilarity(v, r) >= 0.9));
    const { total, parts } = fsWeights({
      insiderName: best && (best.level === 'exact' || best.level === 'strong') ? true : null,
      insiderAddr: ins.address && addrs.length ? (addrHit ? true : null) : null,
      phone: phoneHash && ins.phone_hash ? (phoneHit ? true : null) : null,
      bank: bankHash && ins.bank_hash ? (bankHit ? true : null) : null,
      related: relatedHit ? true : null,
    });
    const shared = [best && (best.level === 'exact' || best.level === 'strong') ? 'name' : best ? 'name (partial)' : '', addrHit && 'address', phoneHit && 'phone', bankHit && 'bank account', relatedHit && 'declared relationship'].filter(Boolean) as string[];
    if (shared.length) hits.push({ ref: ins.ref, role: ins.role ?? '', dept: ins.department ?? '', total, shared, nameNote: best?.detail ?? '', who: best?.who, person: best?.person, bank: bankHit });
    void parts;
  }
  hits.sort((a, b) => b.total - a.total);
  const top = hits[0];
  if (!top) return { update: { flags, findings }, tier: 'rule', summary: `No overlap with ${insiders.length} people on the register`, detail: { register: insiders.length } };

  let tier: 'rule' | 'llm' = 'rule', cost = 0, judged = '';
  let level: 'match' | 'possible' | 'none' = top.bank || top.total >= 9 ? 'match' : top.total >= 4 || top.shared.length ? 'possible' : 'none';

  // fuzzy band: an AI judge sees a pseudonymised dossier (no names, no addresses, no numbers)
  if (level === 'possible' && llmEnabled()) {
    try {
      const r = await llmCall({
        runId: s.runId, role: 'judge', task: 'conflict_of_interest_review',
        system: 'You review possible conflicts of interest between a vendor and a company insider, using only an anonymised comparison. Decide whether the evidence suggests the same person or a close connection. If the evidence is only a partial name match, answer unsure or likely_different.',
        input: `Insider ${top.ref}, ${top.role || 'role unknown'}, ${top.dept || 'department unknown'}.\nVendor person role: ${top.who ?? 'n/a'}.\nName comparison: ${top.nameNote || 'no name match'}.\nShared attributes: ${top.shared.join(', ') || 'none'}.`,
        schema: COIJudge,
      });
      tier = 'llm'; cost = r.costUsd; judged = r.value.reason;
      if (r.value.verdict === 'likely_same_person') level = 'match';
      if (r.value.verdict === 'likely_different' && !top.shared.some((x) => !x.startsWith('name'))) level = 'none';
    } catch { /* keep the deterministic level */ }
  }

  if (level !== 'none') {
    const who = top.person ? `${top.who ?? 'person'} "${top.person}"` : 'a person on this submission';
    const what = `${who} overlaps with insider ${top.ref}${top.role ? ` (${top.role}${top.dept ? ', ' + top.dept : ''})` : ''}: ${top.shared.join(', ')}.${judged ? ` AI review: ${judged}` : ''}`;
    flags.push(flag(top.bank
      ? { code: 'BANK_SHARED_WITH_INSIDER', severity: 'critical', owner: 'reviewer', confidential: true, decidedBy: 'match', message: `The bank account on this submission belongs to insider ${top.ref}${top.role ? ` (${top.role})` : ''}. ${what}`, evidence: { insider: top.ref, shared: top.shared } }
      : level === 'match'
        ? { code: 'CONFLICT_OF_INTEREST', severity: 'high', owner: 'reviewer', confidential: true, decidedBy: tier === 'llm' ? 'llm' : 'match', message: `Possible conflict of interest: ${what}`, evidence: { insider: top.ref, shared: top.shared, score: top.total } }
        : { code: 'POSSIBLE_CONFLICT', severity: 'warn', owner: 'reviewer', confidential: true, decidedBy: tier === 'llm' ? 'llm' : 'match', message: `Weak overlap that may be a conflict of interest: ${what}`, evidence: { insider: top.ref, shared: top.shared, score: top.total } }));
    findings.push({ kind: 'conflict', severity: level === 'match' ? 'high' : 'warn', summary: what });
  }
  return {
    update: { flags, findings }, tier, cost,
    summary: level === 'none' ? `Checked ${insiders.length} people: overlap judged coincidental` : `${level === 'match' ? 'Conflict' : 'Weak overlap'} with insider ${top.ref}: ${top.shared.join(', ')}`,
    detail: { register: insiders.length, top: { ref: top.ref, shared: top.shared, score: top.total } },
  };
}
