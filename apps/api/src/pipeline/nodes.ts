import { z } from 'zod';
import { q, q1, getPolicy } from '../core/db';
import { hmac } from '../core/crypto';
import { config } from '../core/config';
import { readDocument } from '../ingest/ocr';
import { classifyByKeywords, detectInjection, DOC_TYPES, DocType } from '../ingest/classify';
import { extractWithRegex, missingRequired, Extracted } from '../ingest/extract';
import { sanitise, rehydrate } from '../sanitise/sanitise';
import { llmCall, llmEnabled } from '../llm/llm';
import * as V from '../validators';
import { coreName, nameSimilarity, jaccard, normaliseName } from '../matching/similarity';
import { fsWeights, fsDecide } from '../matching/fellegi';
import { embed, crossScore, toPgVector } from '../matching/semantic';
import { screenName } from '../connectors/sanctions';
import { registryLookup, newsSearch } from '../connectors/external';
import * as odoo from '../connectors/odoo';
import { Candidate, DocInfo, Finding, Flag, Tier, VendorForm } from './types';
import { decide } from './policy';

export type S = {
  runId: number;
  submissionId: number;
  kind: 'new' | 'bank_change';
  form: VendorForm;
  docs: DocInfo[];
  candidates: Candidate[];
  canonical: Record<string, { value: string; source: string }>;
  flags: Flag[];
  findings: Finding[];
  decision?: ReturnType<typeof decide>;
  scope: 'sandbox' | 'live';
  matchedVendor?: { id: number; name: string; externalId: string | null };
};

export type NodeOut = {
  update: Partial<S>;
  summary: string;
  tier: Tier;
  detail?: any;
  cost?: number;
};

const DOC_LABEL: Record<string, string> = {
  tax_registration: 'tax registration certificate',
  bank_proof: 'bank proof (bank letter or cancelled cheque)',
  incorporation: 'certificate of incorporation',
  msme: 'MSME (Udyam) certificate',
  insurance: 'certificate of insurance',
  invoice: 'invoice',
  unknown: 'unrecognised document',
};
const TAX_LABEL: Record<string, string> = { IN: 'GSTIN', US: 'EIN', UK: 'VAT number' };

export const flag = (f: Omit<Flag, 'decidedBy'> & { decidedBy?: Tier }): Flag => ({ decidedBy: 'rule', ...f });
const today = () => new Date().toISOString().slice(0, 10);

/* ───────────────────────────── 1. ingest ───────────────────────────── */
export async function ingest(s: S): Promise<NodeOut> {
  const docs: DocInfo[] = [];
  let ocr = 0, layer = 0;
  for (const d of s.docs) {
    const r = await readDocument(d.path);
    r.method === 'ocr-ocria-nano' ? ocr++ : layer++;
    docs.push({ ...d, text: r.text, readMethod: r.method });
  }
  return {
    update: { docs },
    tier: ocr ? 'local-ai' : 'rule',
    summary: `Read ${docs.length} document${docs.length === 1 ? '' : 's'} locally (${layer} text-layer, ${ocr} OCR via OCRia-nano)`,
    detail: docs.map((d) => ({ file: d.filename, method: d.readMethod, chars: d.text?.length })),
  };
}

/* ───────────────────────────── 2. sanitise ─────────────────────────── */
export async function sanitiseNode(s: S): Promise<NodeOut> {
  const known = [
    s.form.contactName && { kind: 'PERSON', value: s.form.contactName },
    s.form.bank?.holder && { kind: 'HOLDER', value: s.form.bank.holder },
    s.form.email && { kind: 'EMAIL', value: s.form.email },
    s.form.phone && { kind: 'PHONE', value: s.form.phone },
  ].filter(Boolean) as { kind: string; value: string }[];

  const counts: Record<string, number> = {};
  const flags: Flag[] = [];
  const docs: DocInfo[] = [];
  for (const d of s.docs) {
    const r = await sanitise(s.runId, d.text ?? '', known);
    for (const [k, v] of Object.entries(r.counts)) counts[k] = (counts[k] ?? 0) + v;
    const inj = detectInjection(d.text ?? '');
    if (inj.length)
      flags.push(flag({
        code: 'DOCUMENT_TAMPERING', severity: 'critical', owner: 'reviewer', confidential: true,
        message: `"${d.filename}" contains hidden instructions aimed at an AI reviewer ("${inj[0]}"). The text was treated as data and ignored.`,
        evidence: { file: d.filename, matches: inj },
      }));
    docs.push({ ...d, sanitised: r.text });
  }
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return {
    update: { docs, flags },
    tier: 'rule',
    summary: `Redacted ${total} sensitive value${total === 1 ? '' : 's'} before any AI step${flags.length ? ` · ${flags.length} injection attempt blocked` : ''}`,
    detail: { counts, certificate: { ok: true, failClosed: false } },
  };
}

/* ───────────────────────────── 3. classify ─────────────────────────── */
const ClassifySchema = z.object({ type: z.enum(DOC_TYPES as [DocType, ...DocType[]]) });

export async function classify(s: S): Promise<NodeOut> {
  const docs: DocInfo[] = [];
  const flags: Flag[] = [];
  let llmUsed = 0, cost = 0;
  const kinds: Record<string, string> = {};
  for (const d of s.docs) {
    const c = classifyByKeywords(d.text ?? '');
    let type = c.type;
    let by: Tier = 'rule';
    if (!c.confident && llmEnabled()) {
      try {
        const r = await llmCall({
          runId: s.runId, role: 'classifier', task: 'classify_document',
          system: `Classify the business document into exactly one of: ${DOC_TYPES.join(', ')}. Answer with the type only.`,
          input: (d.sanitised ?? '').slice(0, 1200), schema: ClassifySchema,
        });
        type = r.value.type; by = 'llm'; llmUsed++; cost += r.costUsd;
      } catch { /* fall back to keyword guess */ }
    }
    kinds[d.filename] = type;
    docs.push({ ...d, type, classifiedBy: by });

    if (type === 'unknown')
      flags.push(flag({ code: 'UNREADABLE_DOC', severity: 'warn', owner: 'vendor', message: `Could not tell what "${d.filename}" is.`, vendorMessage: `We couldn't recognise "${d.filename}". Please upload a clear copy of the requested document.`, decidedBy: by }));
    else if (d.declaredType && d.declaredType !== type && c.hits[type] >= 2)
      flags.push(flag({
        code: 'WRONG_DOC', severity: 'warn', owner: 'vendor', decidedBy: by,
        message: `"${d.filename}" was uploaded as ${DOC_LABEL[d.declaredType] ?? d.declaredType} but looks like ${DOC_LABEL[type]}.`,
        vendorMessage: `The file "${d.filename}" looks like ${DOC_LABEL[type]}, but we asked for your ${DOC_LABEL[d.declaredType] ?? d.declaredType}. Please upload the correct document.`,
        evidence: { file: d.filename, declared: d.declaredType, detected: type },
      }));
  }
  return {
    update: { docs, flags },
    tier: llmUsed ? 'llm' : 'rule',
    cost,
    summary: `Classified ${docs.length} documents (${llmUsed ? `${llmUsed} needed AI` : 'all by keywords, no AI needed'})`,
    detail: kinds,
  };
}

/* ───────────────────────────── 4. extract ──────────────────────────── */
const ExtractSchema = z.object({
  legalName: z.string().optional(), gstin: z.string().optional(), pan: z.string().optional(), ein: z.string().optional(),
  vat: z.string().optional(), companyNo: z.string().optional(), accountNumber: z.string().optional(),
  ifsc: z.string().optional(), routing: z.string().optional(), sortCode: z.string().optional(), iban: z.string().optional(),
  accountHolder: z.string().optional(), validUntil: z.string().optional(), address: z.string().optional(),
});

export async function extract(s: S): Promise<NodeOut> {
  const docs: DocInfo[] = [];
  const candidates: Candidate[] = [];
  const f = s.form;
  const add = (field: string, value: string | undefined, source: string, method: string, confidence = 1) => {
    if (value && String(value).trim()) candidates.push({ field, value: String(value).trim(), source, method, confidence });
  };
  // form values (lowest trust)
  add('legalName', f.legalName, 'form', 'form'); add('taxId', f.taxId, 'form', 'form'); add('pan', f.pan, 'form', 'form');
  add('companyNo', f.companyNo, 'form', 'form'); add('address', f.address, 'form', 'form');
  add('accountNumber', f.bank?.accountNumber, 'form', 'form'); add('iban', f.bank?.iban, 'form', 'form');
  add('bankCode', f.bank?.code, 'form', 'form'); add('accountHolder', f.bank?.holder, 'form', 'form');

  let llmUsed = 0, cost = 0;
  for (const d of s.docs) {
    let ex: Extracted = extractWithRegex(d.text ?? '');
    let method = 'regex';
    const missing = d.type ? missingRequired(d.type, ex) : [];
    if (missing.length && llmEnabled()) {
      try {
        const r = await llmCall({
          runId: s.runId, role: 'extractor', task: 'extract_fields',
          system: `Extract these fields from the ${d.type} document if present: legalName, gstin, pan, ein, vat, companyNo, accountNumber, ifsc, routing, sortCode, iban, accountHolder, validUntil, address. Copy values exactly as written, including placeholder tokens like <BANK_ACCT_1>. Omit fields that are absent.`,
          input: (d.sanitised ?? '').slice(0, 3500), schema: ExtractSchema,
        });
        const rehydrated: Record<string, string> = {};
        for (const [k, v] of Object.entries(r.value)) if (v) rehydrated[k] = await rehydrate(s.runId, v as string);
        ex = { ...rehydrated, ...ex }; // deterministic regex wins on conflict
        method = 'llm'; llmUsed++; cost += r.costUsd;
      } catch { /* leave as regex result */ }
    }
    docs.push({ ...d, extracted: ex });
    const src = d.type ?? 'unknown';
    const conf = method === 'regex' ? 0.95 : 0.8;
    add('legalName', ex.legalName, src, method, conf);
    add('taxId', ex.gstin ?? ex.ein ?? ex.vat, src, method, conf);
    add('pan', ex.pan, src, method, conf);
    add('companyNo', ex.companyNo ?? ex.cin, src, method, conf);
    add('accountNumber', ex.accountNumber, src, method, conf);
    add('iban', ex.iban, src, method, conf);
    add('bankCode', ex.ifsc ?? ex.routing ?? ex.sortCode, src, method, conf);
    add('accountHolder', ex.accountHolder, src, method, conf);
    add('address', ex.address, src, method, conf);
    add('validUntil', ex.validUntil, src, method, conf);
  }
  return {
    update: { docs, candidates },
    tier: llmUsed ? 'llm' : 'rule',
    cost,
    summary: `Extracted ${candidates.length} field values (${llmUsed ? `${llmUsed} document needed AI` : 'templates only, no AI needed'})`,
    detail: { perDoc: docs.map((d) => ({ file: d.filename, type: d.type, fields: Object.keys(d.extracted ?? {}) })) },
  };
}

/* ─────────────────── 5. normalise + fuse (data fusion) ─────────────── */
// source reliability: registry/certificates beat form beats free text
const PRIORITY: Record<string, number> = { incorporation: 5, tax_registration: 4, bank_proof: 4, msme: 3, insurance: 2, form: 2, invoice: 1, unknown: 0 };

export async function fuse(s: S): Promise<NodeOut> {
  const by: Record<string, Candidate[]> = {};
  for (const c of s.candidates) (by[c.field] ??= []).push(c);
  const canonical: S['canonical'] = {};
  const flags: Flag[] = [];
  const same = (field: string, a: string, b: string) => {
    if (field === 'legalName' || field === 'accountHolder') return nameSimilarity(a, b) >= 0.9;
    if (field === 'address') return jaccard(a, b) >= 0.4;
    return a.replace(/[\s-]/g, '').toUpperCase() === b.replace(/[\s-]/g, '').toUpperCase();
  };
  let conflicts = 0;
  for (const [field, list] of Object.entries(by)) {
    if (field === 'validUntil') continue;
    const sorted = [...list].sort((a, b) => (PRIORITY[b.source] ?? 0) - (PRIORITY[a.source] ?? 0));
    const best = sorted[0];
    canonical[field] = { value: best.value, source: best.source };
    const dis = sorted.filter((c) => !same(field, best.value, c.value));
    if (dis.length) {
      conflicts++;
      const where = `${best.source} says "${best.value}" but ${dis.map((d) => `${d.source} says "${d.value}"`).join(', ')}`;
      if (field === 'legalName')
        flags.push(flag({ code: 'NAME_CONFLICT', severity: 'warn', owner: 'vendor', message: `Legal name differs across sources: ${where}.`, vendorMessage: `The company name on your form and on your documents don't match (${where}). Please confirm the exact registered name.`, evidence: { field, list } , decidedBy: 'match' }));
      else if (field === 'taxId' || field === 'pan' || field === 'companyNo')
        flags.push(flag({ code: 'ID_CONFLICT', severity: 'high', owner: 'reviewer', message: `${field} conflicts across sources: ${where}.`, evidence: { field, list }, decidedBy: 'match' }));
      else if (field === 'accountNumber' || field === 'iban')
        flags.push(flag({ code: 'BANK_CONFLICT', severity: 'high', owner: 'reviewer', confidential: true, message: `Bank account differs between the form and the bank document (${where.replace(/\d{4}(?=\d{4})/g, '••••')}).`, evidence: { field }, decidedBy: 'match' }));
      else if (field === 'address')
        flags.push(flag({ code: 'ADDRESS_CONFLICT', severity: 'info', owner: 'reviewer', message: `Address is written differently across sources.`, evidence: { list }, decidedBy: 'match' }));
    }
  }
  return {
    update: { canonical, flags },
    tier: 'match',
    summary: `Fused ${s.candidates.length} candidate values into one record · ${conflicts} conflict${conflicts === 1 ? '' : 's'}`,
    detail: { canonical: Object.fromEntries(Object.entries(canonical).map(([k, v]) => [k, `${k.includes('account') || k === 'iban' ? '••••' + v.value.slice(-4) : v.value} ← ${v.source}`])) },
  };
}

/* ───────────────────────────── 6. rules ────────────────────────────── */
export async function rules(s: S): Promise<NodeOut> {
  const flags: Flag[] = [];
  const f = s.form;
  const c = s.canonical;
  const policy = (await getPolicy()).data;
  const present = new Set(s.docs.map((d) => d.type));
  let checks = 0;

  // required documents (category driven)
  const need = s.kind === 'bank_change' ? ['bank_proof'] : [...(policy.categories[f.category ?? 'default'] ?? policy.categories.default)];
  if (f.country === 'IN' && f.claimsMsme && policy.india.requireMsmeCertIfClaimed) need.push('msme');
  for (const t of need) {
    checks++;
    const wrongOnly = s.docs.some((d) => d.declaredType === t && d.type !== t);
    if (!present.has(t as DocType)) {
      flags.push(flag({
        code: 'MISSING_DOC', severity: 'warn', owner: 'vendor',
        message: `Missing required document: ${DOC_LABEL[t]}${wrongOnly ? ' (a different document was uploaded in its place)' : ''}.`,
        vendorMessage: `Please upload your ${DOC_LABEL[t]}.`, evidence: { type: t },
      }));
    }
  }

  // expiry on any document that states one
  for (const d of s.docs) {
    const raw = d.extracted?.validUntil;
    if (!raw) continue;
    checks++;
    const iso = V.parseDate(raw);
    if (!iso) continue;
    if (iso < today())
      flags.push(flag({
        code: 'EXPIRED_DOC', severity: 'warn', owner: 'vendor',
        message: `${DOC_LABEL[d.type ?? 'unknown']} expired on ${iso}.`,
        vendorMessage: `Your ${DOC_LABEL[d.type ?? 'unknown']} expired on ${iso}. Please upload a current one.`,
        evidence: { file: d.filename, validUntil: iso },
      }));
  }

  // tax identifiers (country rule packs)
  const taxId = c.taxId?.value ?? f.taxId;
  const bad = (code: string, msg: string, evidence?: any) =>
    flags.push(flag({ code, severity: 'high', owner: 'reviewer', message: msg, evidence }));
  const badVendor = (code: string, msg: string, vmsg: string) =>
    flags.push(flag({ code, severity: 'warn', owner: 'vendor', message: msg, vendorMessage: vmsg }));

  if (f.country === 'IN') {
    if (taxId) { checks++; const r = V.validateGstin(taxId); if (!r.ok) badVendor('GSTIN_INVALID', `GSTIN ${taxId}: ${r.reason}`, `The GSTIN you gave (${taxId}) is not valid: ${r.reason}. Please re-check it.`); }
    else { checks++; badVendor('GSTIN_MISSING', 'No GSTIN provided.', 'Please provide your GSTIN.'); }
    const pan = c.pan?.value ?? f.pan;
    if (pan) {
      checks++; const r = V.validatePan(pan);
      if (!r.ok) badVendor('PAN_INVALID', `PAN ${pan}: ${r.reason}`, `The PAN you gave (${pan}) is not valid: ${r.reason}.`);
      else if (taxId && V.validateGstin(taxId).ok && taxId.slice(2, 12).toUpperCase() !== pan.toUpperCase())
        bad('PAN_GSTIN_MISMATCH', `PAN ${pan} is not the PAN embedded in GSTIN ${taxId}.`, { pan, gstin: taxId });
    }
    if (taxId && V.validateGstin(taxId).ok && f.address) {
      const state = V.GST_STATES[taxId.slice(0, 2)];
      if (state && !f.address.toLowerCase().includes(state.toLowerCase().split(' ')[0]))
        flags.push(flag({ code: 'GST_STATE_MISMATCH', severity: 'warn', owner: 'reviewer', message: `GSTIN state code ${taxId.slice(0, 2)} is ${state}, but the address doesn't mention it.` }));
    }
    const cin = c.companyNo?.value;
    if (cin && cin.length === 21) { checks++; const r = V.validateCin(cin); if (!r.ok) badVendor('CIN_INVALID', `CIN ${cin}: ${r.reason}`, `The CIN you gave is not valid.`); }
    if (f.claimsMsme)
      flags.push(flag({ code: 'MSME_45_DAY', severity: 'info', owner: 'reviewer', message: 'MSME vendor: payment terms must not exceed 45 days (Sec 43B(h)).' }));
  }
  if (f.country === 'US') {
    if (taxId) { checks++; const r = V.validateEin(taxId); if (!r.ok) badVendor('EIN_INVALID', `EIN ${taxId}: ${r.reason}`, `The EIN you gave (${taxId}) is not valid: ${r.reason}.`); }
    else { checks++; badVendor('EIN_MISSING', 'No EIN provided.', 'Please provide your EIN (Form W-9).'); }
    const w9 = s.docs.find((d) => d.type === 'tax_registration');
    if (w9 && /w-?9/i.test(w9.text ?? '') && !w9.extracted?.signed)
      badVendor('W9_UNSIGNED', 'Form W-9 is not signed.', 'Your Form W-9 has no signature. Please sign and re-upload it.');
  }
  if (f.country === 'UK') {
    if (taxId) { checks++; const r = V.validateUkVat(taxId); if (!r.ok) badVendor('VAT_INVALID', `VAT ${taxId}: ${r.reason}`, `The VAT number you gave (${taxId}) is not valid: ${r.reason}.`); }
    const cn = c.companyNo?.value;
    if (cn) { checks++; const r = V.validateUkCompanyNo(cn); if (!r.ok) badVendor('CRN_INVALID', `Company number ${cn}: ${r.reason}`, `The Companies House number you gave is not valid.`); }
  }

  // bank details
  const acct = c.accountNumber?.value, iban = c.iban?.value, code = c.bankCode?.value;
  if (acct || iban) {
    checks++;
    const b = (code: string, m: string) => badVendor(code, m, m);
    if (f.country === 'IN') {
      if (acct) { const r = V.validateIndianAccount(acct); if (!r.ok) b('BANK_ACCT_INVALID', r.reason!); }
      if (code) { const r = V.validateIfsc(code); if (!r.ok) b('IFSC_INVALID', r.reason!); } else b('IFSC_MISSING', 'IFSC code is missing.');
    } else if (f.country === 'US') {
      if (acct) { const r = V.validateUsAccount(acct); if (!r.ok) b('BANK_ACCT_INVALID', r.reason!); }
      if (code) { const r = V.validateAba(code); if (!r.ok) b('ABA_INVALID', `Routing number: ${r.reason}`); } else b('ROUTING_MISSING', 'Routing number is missing.');
    } else {
      if (iban) { const r = V.validateIban(iban); if (!r.ok) b('IBAN_INVALID', `IBAN: ${r.reason}`); }
      else {
        if (acct) { const r = V.validateUkAccount(acct); if (!r.ok) b('BANK_ACCT_INVALID', r.reason!); }
        if (code) { const r = V.validateSortCode(code); if (!r.ok) b('SORTCODE_INVALID', r.reason!); } else b('SORTCODE_MISSING', 'Sort code is missing.');
      }
    }
    // Confirmation-of-Payee-style: does the account holder match the legal entity?
    const holder = c.accountHolder?.value;
    const legal = c.legalName?.value ?? f.legalName;
    if (holder) {
      const sim = nameSimilarity(holder, legal);
      if (sim < 0.75)
        flags.push(flag({ code: 'BANK_HOLDER_MISMATCH', severity: 'high', owner: 'reviewer', confidential: true, message: `Bank account holder "${holder}" does not match the vendor's legal name "${legal}" (similarity ${sim.toFixed(2)}). Possible third-party account.`, evidence: { holder, legal, similarity: sim } }));
      else if (sim < 0.9)
        flags.push(flag({ code: 'BANK_HOLDER_PARTIAL', severity: 'warn', owner: 'reviewer', message: `Bank account holder "${holder}" only partly matches "${legal}" (similarity ${sim.toFixed(2)}).`, evidence: { holder, legal, similarity: sim } }));
    }
  } else if (s.kind === 'bank_change' || need.includes('bank_proof')) {
    // handled by MISSING_DOC if the bank proof is absent
  }
  return { update: { flags }, tier: 'rule', summary: `Applied ${f.country} rule pack (${checks} checks) · ${flags.filter((x) => x.severity !== 'info').length} issue${flags.filter((x) => x.severity !== 'info').length === 1 ? '' : 's'}`, detail: { rulePack: `${f.country}/1.0.0`, requiredDocs: need } };
}

/* ───────────────────────── 7. internal (entity resolution) ─────────── */
const FREE_MAIL = /^(gmail|yahoo|outlook|hotmail|proton|icloud|rediffmail)\./i;

export async function internal(s: S): Promise<NodeOut> {
  const policy = (await getPolicy()).data;
  const c = s.canonical;
  const flags: Flag[] = [];
  const name = c.legalName?.value ?? s.form.legalName;
  const core = coreName(name);
  const taxId = (c.taxId?.value ?? '').replace(/[\s-]/g, '').toUpperCase();
  const pan = (c.pan?.value ?? '').toUpperCase();
  const companyNo = (c.companyNo?.value ?? '').replace(/\s/g, '').toUpperCase();
  const acct = (c.iban?.value ?? c.accountNumber?.value ?? '').replace(/\s/g, '');
  const bankHash = acct ? hmac(acct) : '';
  const emailDomain = s.form.email?.split('@')[1]?.toLowerCase();
  const src = s.scope === 'sandbox' ? ['sandbox'] : ['erp', 'local']; // sandbox runs never see a customer's real vendors, and vice versa

  // --- blocking: union of exact keys + trigram + bi-encoder neighbours + shared bank hash
  const cand = new Map<number, { row: any; via: Set<string> }>();
  const take = (rows: any[], via: string) => rows.forEach((r) => { const e = cand.get(r.id) ?? { row: r, via: new Set<string>() }; e.via.add(via); cand.set(r.id, e); });
  if (taxId) take(await q(`SELECT * FROM vendors_cache WHERE upper(replace(tax_id,' ','')) = $1 AND source = ANY($2)`, [taxId, src]), 'tax-id');
  if (pan) take(await q(`SELECT * FROM vendors_cache WHERE upper(pan) = $1 AND source = ANY($2)`, [pan, src]), 'pan');
  if (companyNo) take(await q(`SELECT * FROM vendors_cache WHERE upper(company_no) = $1 AND source = ANY($2)`, [companyNo, src]), 'company-no');
  take(await q(`SELECT *, similarity(name_norm, $1) AS sim FROM vendors_cache WHERE similarity(name_norm, $1) > 0.3 AND source = ANY($2) ORDER BY sim DESC LIMIT 8`, [core, src]), 'name-trigram');
  const vec = await embed(core);
  if (vec) take(await q(`SELECT * FROM vendors_cache WHERE embedding IS NOT NULL AND source = ANY($2) ORDER BY embedding <=> $1::vector LIMIT 5`, [toPgVector(vec), src]), 'bi-encoder');
  let sharedBank: { vendor_id: number; name: string }[] = [];
  if (bankHash) {
    sharedBank = await q(`SELECT vb.vendor_id, v.name FROM vendor_banks vb JOIN vendors_cache v ON v.id=vb.vendor_id WHERE vb.bank_hash=$1 AND v.source = ANY($2)`, [bankHash, src]);
    for (const b of sharedBank) take(await q(`SELECT * FROM vendors_cache WHERE id=$1`, [b.vendor_id]), 'bank-hash');
  }

  // --- scoring: sure/negative rules then Fellegi–Sunter, cross-encoder as an extra semantic field
  type Scored = { id: number; externalId: string | null; name: string; total: number; decision: string; parts: any[]; negative: boolean; nameSim: number; via: string[] };
  const scored: Scored[] = [];
  for (const { row, via } of cand.values()) {
    const rTax = (row.tax_id ?? '').replace(/[\s-]/g, '').toUpperCase();
    const nameSim = nameSimilarity(name, row.name);
    const comparableIds = !!taxId && !!rTax;
    const negative = comparableIds && taxId !== rTax; // comparable identifiers that differ => non-match
    const cross = nameSim >= 0.6 ? await crossScore(name, row.name) : null;
    const rBanks = await q(`SELECT bank_hash FROM vendor_banks WHERE vendor_id=$1`, [row.id]);
    const { total, parts } = fsWeights({
      taxId: taxId && rTax ? taxId === rTax : null,
      pan: pan && row.pan ? pan === row.pan.toUpperCase() : null,
      companyNo: companyNo && row.company_no ? companyNo === row.company_no.toUpperCase() : null,
      name: nameSim >= policy.nameSureSimilarity ? true : nameSim < 0.75 ? false : null,
      nameSem: cross === null ? null : cross > 0.5 ? true : cross < 0.1 ? false : null,
      country: s.form.country && row.country ? s.form.country === row.country : null,
      address: c.address?.value && row.address ? (jaccard(c.address.value, row.address) >= 0.5 ? true : jaccard(c.address.value, row.address) < 0.15 ? false : null) : null,
      emailDomain: emailDomain && row.email_domain && !FREE_MAIL.test(emailDomain) ? emailDomain === row.email_domain : null,
      bank: bankHash && rBanks.length ? (rBanks.some((b: any) => b.bank_hash === bankHash) ? true : null) : null,
    });
    const decision = negative ? 'non-match' : fsDecide(total, policy.fsLower, policy.fsUpper);
    scored.push({ id: row.id, externalId: row.external_id, name: row.name, total, decision, parts, negative, nameSim, via: [...via] });
  }
  scored.sort((a, b) => b.total - a.total);
  const best = scored[0];
  const match = best && best.decision !== 'non-match' && best.total > policy.fsLower ? best : undefined;

  // --- flags
  if (s.kind === 'new') {
    if (match?.decision === 'match')
      flags.push(flag({ code: 'DUPLICATE_VENDOR', severity: 'high', owner: 'reviewer', decidedBy: 'match', message: `Already in the vendor master as "${match.name}" (match score ${match.total}). Onboarding again would create a duplicate.`, evidence: { vendor: match.name, w: match.total, parts: match.parts } }));
    else if (match?.decision === 'possible')
      flags.push(flag({ code: 'POSSIBLE_DUPLICATE', severity: 'warn', owner: 'reviewer', decidedBy: 'match', message: `Possibly the same as existing vendor "${match.name}" (match score ${match.total}, in the review band).`, evidence: { vendor: match.name, w: match.total, parts: match.parts } }));
  } else {
    if (!match) {
      flags.push(flag({ code: 'UNKNOWN_VENDOR_BANK_CHANGE', severity: 'high', owner: 'reviewer', confidential: true, decidedBy: 'match', message: `Bank-change request for a vendor we can't find in the vendor master.` }));
    } else {
      const known = await q(`SELECT bank_hash FROM vendor_banks WHERE vendor_id=$1`, [match.id]);
      if (bankHash && !known.some((k: any) => k.bank_hash === bankHash))
        flags.push(flag({ code: 'BANK_DETAILS_CHANGED', severity: 'high', owner: 'reviewer', confidential: true, decidedBy: 'match', message: `Bank details differ from those on file for "${match.name}". Verify by calling a number from the vendor master, never one from this request.`, evidence: { vendor: match.name } }));
    }
  }
  // look-alike: very similar name but comparable tax IDs differ (negative rule fired)
  const lookalike = scored.find((x) => x.negative && x.nameSim >= 0.9);
  if (lookalike)
    flags.push(flag({ code: 'LOOKALIKE_VENDOR', severity: 'high', owner: 'reviewer', confidential: true, decidedBy: 'match', message: `Name is almost identical to existing vendor "${lookalike.name}" but the tax identifier is different. Classic impersonation pattern.`, evidence: { vendor: lookalike.name, nameSimilarity: lookalike.nameSim } }));
  // shared bank account with a *different* vendor: strongest fraud signal (relationship discovery)
  const others = sharedBank.filter((b) => !match || b.vendor_id !== match.id);
  if (others.length)
    flags.push(flag({ code: 'BANK_SHARED_WITH_OTHER_VENDOR', severity: 'critical', owner: 'reviewer', confidential: true, decidedBy: 'match', message: `The bank account in this submission already belongs to a different vendor: "${others[0].name}".`, evidence: { vendors: others.map((o) => o.name) } }));

  const matchedVendor = match ? { id: match.id, name: match.name, externalId: match.externalId } : undefined;
  return {
    update: { flags, matchedVendor },
    tier: 'match',
    summary: match
      ? `Compared against ${cand.size} blocked candidates · best: "${match.name}" (score ${match.total}, ${match.decision})`
      : `Compared against ${cand.size} blocked candidates · no existing vendor matches`,
    detail: { candidates: scored.slice(0, 5).map((x) => ({ name: x.name, score: x.total, decision: x.decision, via: x.via, parts: x.parts })), blockedFrom: 'tax-id, pan, company-no, trigram, bi-encoder, bank-hash' },
  };
}

/* ───────────────────── 8. external (bounded research agent) ────────── */
export const ADVERSE = /(fraud|fined|fine of|penalt|sanction|lawsuit|sued|bribery|corruption|investigat|insolven|bankrupt|recall|laundering|indict|evasion|violation|embezzle|scam|arrest)/i;
const PLACES = ['india', 'mumbai', 'delhi', 'bengaluru', 'bangalore', 'chennai', 'pune', 'hyderabad', 'gujarat', 'maharashtra', 'karnataka', 'united states', 'usa', 'texas', 'houston', 'new york', 'california', 'chicago', 'london', 'manchester', 'birmingham', 'leeds', 'england', 'scotland', 'uk', 'united kingdom', 'nigeria', 'lagos', 'dubai', 'uae'];
const LEGAL_FORMS: Record<string, string[]> = { llc: ['llc'], pvt: ['pvt', 'private limited'], ltd: ['ltd', 'limited'], inc: ['inc', 'incorporated'], plc: ['plc'] };

const DisambSchema = z.object({ verdict: z.enum(['same_entity', 'different_entity', 'unsure']) });

export function identityEvidence(article: string, s: S): { conf: number; why: string[] } {
  const t = ' ' + article.toLowerCase().replace(/[^a-z0-9\s]/g, ' ') + ' ';
  const why: string[] = [];
  let conf = 0.4; why.push('name matches');
  const vendorForm = Object.entries(LEGAL_FORMS).find(([, ws]) => ws.some((w) => ` ${normaliseName(s.form.legalName)} `.includes(` ${w} `)))?.[0];
  const artForm = Object.entries(LEGAL_FORMS).find(([, ws]) => ws.some((w) => t.includes(` ${w} `)))?.[0];
  if (vendorForm && artForm) { if (vendorForm === artForm) { conf += 0.15; why.push(`same legal form (${vendorForm})`); } else { conf -= 0.2; why.push(`different legal form (${artForm} vs ${vendorForm})`); } }
  const addr = (s.form.address ?? '').toLowerCase();
  const vendorPlaces = PLACES.filter((p) => addr.includes(p) || (s.form.country === 'US' && ['usa', 'united states'].includes(p)) || (s.form.country === 'IN' && p === 'india') || (s.form.country === 'UK' && ['uk', 'united kingdom', 'england'].includes(p)));
  const artPlaces = PLACES.filter((p) => t.includes(` ${p} `));
  if (artPlaces.length) {
    if (artPlaces.some((p) => vendorPlaces.includes(p))) { conf += 0.3; why.push('same location'); }
    else { conf -= 0.3; why.push(`different location (${artPlaces[0]})`); }
  }
  const ids = [s.form.taxId, s.form.companyNo, ...(s.canonical.companyNo ? [s.canonical.companyNo.value] : [])].filter(Boolean) as string[];
  if (ids.some((i) => article.toUpperCase().includes(i.toUpperCase()))) { conf += 0.3; why.push('registration number appears'); }
  return { conf: Math.max(0, Math.min(1, Math.round(conf * 100) / 100)), why };
}

/* ───────────────────────────── 9. decide ───────────────────────────── */
export async function decideNode(s: S): Promise<NodeOut> {
  const p = await getPolicy();
  const d = decide(s.flags, p.version);
  return { update: { decision: d }, tier: 'rule', summary: d.headline, detail: { policyVersion: p.version, rulePack: d.rulePackVersion, flags: s.flags.length } };
}

/* ───────────────────────────── 10. communicate ─────────────────────── */
export async function communicate(s: S): Promise<NodeOut> {
  const d = s.decision!;
  const vendorFlags = s.flags.filter((f) => f.owner === 'vendor' && f.severity !== 'info' && !f.confidential && f.vendorMessage);
  if (d.status === 'approved')
    return { update: {}, tier: 'rule', summary: 'No vendor message needed' };
  if (!vendorFlags.length || d.status === 'rejected')
    return {
      update: {}, tier: 'rule',
      summary: d.status === 'rejected' ? 'No message sent to the vendor: escalated internally (details are confidential)' : 'Internal review only: nothing for the vendor to fix',
    };
  const to = s.form.email ?? '';
  const hi = s.form.contactName ? `Hello ${s.form.contactName.split(' ')[0]},` : 'Hello,';
  const body = `${hi}\n\nThanks for applying to be a supplier. We couldn't complete your onboarding yet. To move forward we need:\n\n${vendorFlags.map((f, i) => `${i + 1}. ${f.vendorMessage}`).join('\n')}\n\nReply with the items above and we'll pick it up straight away.\n\nThank you,\nSupplier Onboarding`;
  await q(`INSERT INTO messages(run_id, to_vendor, subject, body, drafted_by) VALUES ($1,$2,$3,$4,'template')`, [s.runId, to, `Action needed: ${s.form.legalName} supplier onboarding`, body]);
  return { update: {}, tier: 'rule', summary: `Drafted a message listing ${vendorFlags.length} thing${vendorFlags.length === 1 ? '' : 's'} for the vendor to fix (template, no AI cost)` };
}

