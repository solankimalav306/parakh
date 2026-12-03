import { q, q1 } from '../core/db';
import { encrypt, decrypt, hmac } from '../core/crypto';
import { coreName } from '../matching/similarity';
import { embed, toPgVector } from '../matching/semantic';

/**
 * ERP connector layer. Parakh is hosted; the customer's ERP lives on their servers (Odoo, SAP, anything).
 * Every ERP is reached through one small interface, so a new system is one adapter, not a rewrite.
 *   - odoo : Odoo JSON-RPC (Odoo 14+)
 *   - rest : the documented "Parakh Connector API" (any ERP/middleware can implement it; SAP sits behind it)
 *   - csv  : no live link; import a vendor-master export, export approved vendors
 */

export type ErpVendor = {
  externalId: string; name: string; taxId?: string; pan?: string; companyNo?: string;
  address?: string; country?: string; email?: string; phone?: string;
  banks: { accountNumber: string; holder?: string }[];
};
export type NewVendor = Omit<ErpVendor, 'externalId' | 'banks'>;

export interface ErpAdapter {
  kind: string;
  ping(): Promise<{ ok: boolean; detail: string; vendorCount?: number }>;
  listVendors(): Promise<ErpVendor[]>;
  createVendor(v: NewVendor): Promise<{ externalId: string }>;
  addBankAccount(externalId: string, acc: { accountNumber: string; holder: string }): Promise<void>;
}

/* ───────────────────────────── Odoo ───────────────────────────── */
class OdooAdapter implements ErpAdapter {
  kind = 'odoo';
  private uid?: number;
  constructor(private c: { url: string; db: string; user: string }, private password: string) {}

  private async rpc(service: string, method: string, args: any[]) {
    const r = await fetch(`${this.c.url.replace(/\/$/, '')}/jsonrpc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: Date.now() }),
    });
    const j: any = await r.json();
    if (j.error) throw new Error(j.error.data?.message ?? j.error.message);
    return j.result;
  }
  private async ex(model: string, method: string, args: any[], kwargs: any = {}) {
    if (!this.uid) {
      this.uid = await this.rpc('common', 'login', [this.c.db, this.c.user, this.password]);
      if (!this.uid) throw new Error('Odoo rejected the database, user or password / API key.');
    }
    return this.rpc('object', 'execute_kw', [this.c.db, this.uid, this.password, model, method, args, kwargs]);
  }

  async ping() {
    const n = await this.ex('res.partner', 'search_count', [[['supplier_rank', '>', 0]]]);
    return { ok: true, detail: `Connected to Odoo database "${this.c.db}" as ${this.c.user}.`, vendorCount: n };
  }
  async listVendors(): Promise<ErpVendor[]> {
    const ps = await this.ex('res.partner', 'search_read', [[['supplier_rank', '>', 0]]], {
      fields: ['name', 'vat', 'company_registry', 'ref', 'street', 'city', 'country_id', 'email', 'phone', 'bank_ids'], context: { active_test: false },
    });
    const bankIds = ps.flatMap((p: any) => p.bank_ids);
    const banks: any[] = bankIds.length ? await this.ex('res.partner.bank', 'read', [bankIds], { fields: ['partner_id', 'acc_number', 'acc_holder_name'] }) : [];
    const code = (c: any) => (c ? ({ GB: 'UK' } as any)[c[1]] ?? c[1] : undefined);
    return ps.map((p: any) => ({
      externalId: String(p.id), name: p.name, taxId: p.vat || undefined, companyNo: p.company_registry || undefined,
      pan: typeof p.ref === 'string' && p.ref.startsWith('PAN:') ? p.ref.slice(4) : undefined,
      address: [p.street, p.city].filter(Boolean).join(', ') || undefined, country: p.country_id ? this.isoOf(p.country_id[1]) : undefined,
      email: p.email || undefined, phone: p.phone || undefined,
      banks: banks.filter((b) => b.partner_id?.[0] === p.id).map((b) => ({ accountNumber: b.acc_number, holder: b.acc_holder_name || undefined })),
    }));
  }
  private isoOf(name: string) { return ({ 'United Kingdom': 'UK', India: 'IN', 'United States': 'US' } as any)[name] ?? name; }
  async createVendor(v: NewVendor) {
    const iso = v.country === 'UK' ? 'GB' : v.country;
    const cid = iso ? (await this.ex('res.country', 'search', [[['code', '=', iso]]], { limit: 1 }))[0] : undefined;
    const id = await this.ex('res.partner', 'create', [{
      name: v.name, company_type: 'company', supplier_rank: 1, vat: v.taxId, company_registry: v.companyNo,
      ref: v.pan ? `PAN:${v.pan}` : undefined, street: v.address, country_id: cid, email: v.email, phone: v.phone,
    }]);
    return { externalId: String(id) };
  }
  async addBankAccount(externalId: string, acc: { accountNumber: string; holder: string }) {
    await this.ex('res.partner.bank', 'create', [{ partner_id: Number(externalId), acc_number: acc.accountNumber, acc_holder_name: acc.holder }]);
  }
}

/* ───────────────────── Parakh Connector API (REST) ─────────────────────
   GET  {base}/vendors                      -> [ {id,name,taxId,pan,companyNo,address,country,email,phone,bankAccounts:[{accountNumber,holder}]} ]
   POST {base}/vendors                      -> { id }
   POST {base}/vendors/{id}/bank-accounts   -> 204
   (see docs/ERP_CONNECTORS.md; tools/mock-erp.mjs is a reference implementation) */
class RestAdapter implements ErpAdapter {
  kind = 'rest';
  constructor(private c: { baseUrl: string; authType: 'bearer' | 'header' | 'basic' | 'none'; headerName?: string; username?: string }, private secret: string) {}
  private headers(): Record<string, string> {
    const h: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json' };
    if (this.c.authType === 'bearer') h.Authorization = `Bearer ${this.secret}`;
    else if (this.c.authType === 'header') h[this.c.headerName || 'X-API-Key'] = this.secret;
    else if (this.c.authType === 'basic') h.Authorization = 'Basic ' + Buffer.from(`${this.c.username ?? ''}:${this.secret}`).toString('base64');
    return h;
  }
  private async call(path: string, init: RequestInit = {}) {
    const r = await fetch(`${this.c.baseUrl.replace(/\/$/, '')}${path}`, { ...init, headers: { ...this.headers(), ...(init.headers as any) }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${r.status} ${r.statusText} on ${path}`);
    return r.status === 204 ? null : r.json();
  }
  async ping() {
    const list = await this.listVendors();
    return { ok: true, detail: `Connector API reachable at ${this.c.baseUrl}.`, vendorCount: list.length };
  }
  async listVendors(): Promise<ErpVendor[]> {
    const j: any = await this.call('/vendors');
    const arr: any[] = Array.isArray(j) ? j : j.vendors ?? [];
    return arr.map((v) => ({ externalId: String(v.id), name: v.name, taxId: v.taxId, pan: v.pan, companyNo: v.companyNo, address: v.address, country: v.country, email: v.email, phone: v.phone, banks: (v.bankAccounts ?? []).map((b: any) => ({ accountNumber: String(b.accountNumber), holder: b.holder })) }));
  }
  async createVendor(v: NewVendor) {
    const j: any = await this.call('/vendors', { method: 'POST', body: JSON.stringify(v) });
    return { externalId: String(j.id) };
  }
  async addBankAccount(externalId: string, acc: { accountNumber: string; holder: string }) {
    await this.call(`/vendors/${encodeURIComponent(externalId)}/bank-accounts`, { method: 'POST', body: JSON.stringify(acc) });
  }
}

/* ───────────────────── CSV (file-based, no live link) ───────────────────── */
class CsvAdapter implements ErpAdapter {
  kind = 'csv';
  async ping() { return { ok: true, detail: 'File-based: import a vendor-master export, and export approved vendors as CSV.', vendorCount: (await q1(`SELECT COUNT(*)::int n FROM vendors_cache WHERE source='erp'`)).n }; }
  async listVendors(): Promise<ErpVendor[]> { return []; }
  async createVendor(): Promise<{ externalId: string }> { throw new Error('csv'); }
  async addBankAccount(): Promise<void> { throw new Error('csv'); }
}

/* ───────────────────────────── registry ───────────────────────────── */
export type Integration = { id: number; kind: string; name: string; config: any; active: boolean; allow_sandbox_writes: boolean; last_sync?: string; last_status?: string; vendor_count?: number; secret_enc?: string };

export function buildAdapter(kind: string, config: any, secret: string): ErpAdapter {
  if (kind === 'odoo') return new OdooAdapter({ url: config.url, db: config.db, user: config.user }, secret);
  if (kind === 'rest') return new RestAdapter({ baseUrl: config.baseUrl, authType: config.authType ?? 'bearer', headerName: config.headerName, username: config.username }, secret);
  if (kind === 'csv') return new CsvAdapter();
  throw new Error(`Unknown ERP type "${kind}"`);
}

export async function activeIntegration(): Promise<Integration | undefined> {
  return q1(`SELECT * FROM integrations WHERE active ORDER BY id DESC LIMIT 1`);
}
export async function activeAdapter(): Promise<{ adapter: ErpAdapter; integ: Integration } | undefined> {
  const integ = await activeIntegration();
  if (!integ) return undefined;
  const secret = integ.secret_enc ? JSON.parse(decrypt(integ.secret_enc)).secret ?? '' : '';
  return { adapter: buildAdapter(integ.kind, integ.config, secret), integ };
}

export async function saveIntegration(b: { kind: string; name?: string; config: any; secret?: string; allowSandboxWrites?: boolean }) {
  const prev = await activeIntegration();
  const prevSecret = prev?.secret_enc && prev.kind === b.kind ? JSON.parse(decrypt(prev.secret_enc)).secret : '';
  const secret = b.secret === undefined ? prevSecret : b.secret;
  await q(`UPDATE integrations SET active=false`);
  const label = b.name || ({ odoo: 'Odoo', rest: 'Connector API', csv: 'CSV files' } as any)[b.kind] || b.kind;
  return q1(`INSERT INTO integrations(kind, name, config, secret_enc, active, allow_sandbox_writes) VALUES ($1,$2,$3,$4,true,$5) RETURNING *`,
    [b.kind, label, b.config ?? {}, secret ? encrypt(JSON.stringify({ secret })) : null, !!b.allowSandboxWrites]);
}

export const publicView = (i?: Integration) => i && ({ id: i.id, kind: i.kind, name: i.name, config: i.config, hasSecret: !!i.secret_enc, allowSandboxWrites: i.allow_sandbox_writes, lastSync: i.last_sync, lastStatus: i.last_status, vendorCount: i.vendor_count });

/* ───────────────────── vendor mirror (what matching runs on) ───────────────────── */
export async function upsertMirror(source: 'erp' | 'sandbox' | 'local', v: ErpVendor): Promise<number> {
  const core = coreName(v.name);
  const vec = await embed(core);
  const row = await q1(
    `INSERT INTO vendors_cache(external_id, source, name, name_norm, country, tax_id, pan, company_no, address, email_domain, embedding)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
     ON CONFLICT (source, external_id) WHERE external_id IS NOT NULL
     DO UPDATE SET name=$3, name_norm=$4, country=$5, tax_id=$6, pan=$7, company_no=$8, address=$9, email_domain=$10, embedding=COALESCE($11, vendors_cache.embedding)
     RETURNING id`,
    [v.externalId, source, v.name, core, v.country ?? null, v.taxId ?? null, v.pan ?? null, v.companyNo ?? null, v.address ?? null, v.email?.split('@')[1]?.toLowerCase() ?? null, vec ? toPgVector(vec) : null],
  );
  await q(`DELETE FROM vendor_banks WHERE vendor_id=$1`, [row.id]);
  for (const b of v.banks) {
    const acct = b.accountNumber.replace(/\s/g, '');
    await q(`INSERT INTO vendor_banks(vendor_id, bank_hash, last4, holder_norm) VALUES ($1,$2,$3,$4)`, [row.id, hmac(acct), acct.slice(-4), coreName(b.holder ?? v.name)]);
  }
  return row.id;
}

/** Pull the vendor master from the connected ERP into the mirror. Removes vendors the ERP no longer has. */
export async function syncFromErp() {
  const a = await activeAdapter();
  if (!a) throw new Error('No ERP connected.');
  if (a.integ.kind === 'csv') throw new Error('CSV connections sync by uploading a file.');
  const list = await a.adapter.listVendors();
  const seen: string[] = [];
  for (const v of list) { await upsertMirror('erp', v); seen.push(v.externalId); }
  await q(`DELETE FROM vendors_cache WHERE source='erp' AND (external_id IS NULL OR NOT (external_id = ANY($1)))`, [seen]);
  await q(`UPDATE integrations SET last_sync=now(), last_status='ok', vendor_count=$2 WHERE id=$1`, [a.integ.id, list.length]);
  return { vendors: list.length };
}

/* ───────────────────────────── CSV import ───────────────────────────── */
export function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cur = ''; let inq = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inq) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') inq = false; else cur += c; }
    else if (c === '"') inq = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); cur = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur); if (row.some((x) => x.trim())) rows.push(row); }
  return rows;
}

const ALIASES: Record<string, string[]> = {
  name: ['name', 'vendor', 'vendor_name', 'supplier', 'supplier_name', 'legal_name', 'company'],
  taxId: ['tax_id', 'taxid', 'gstin', 'gst', 'vat', 'vat_number', 'ein', 'tin'],
  pan: ['pan'], companyNo: ['company_no', 'company_number', 'cin', 'crn', 'registration_no'],
  address: ['address', 'registered_address', 'street'], country: ['country', 'country_code'],
  email: ['email', 'contact_email'], phone: ['phone', 'telephone', 'mobile'],
  bank: ['bank_account', 'account_number', 'account_no', 'iban'], holder: ['bank_holder', 'account_holder', 'account_name'],
  id: ['id', 'vendor_id', 'supplier_id', 'code', 'vendor_code'],
};

export async function importCsv(text: string, source: 'erp' = 'erp') {
  const rows = csvRows(text);
  if (rows.length < 2) throw new Error('The file has no data rows.');
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[\s-]+/g, '_'));
  const col = (k: string) => head.findIndex((h) => ALIASES[k].includes(h));
  const idx = Object.fromEntries(Object.keys(ALIASES).map((k) => [k, col(k)]));
  if (idx.name < 0) throw new Error('No vendor name column found. Expected one of: ' + ALIASES.name.join(', '));
  const grouped = new Map<string, ErpVendor>();
  for (const r of rows.slice(1)) {
    const g = (k: string) => (idx[k] >= 0 ? (r[idx[k]] ?? '').trim() || undefined : undefined);
    const name = g('name'); if (!name) continue;
    const id = g('id') ?? `csv:${coreName(name)}`;
    const v = grouped.get(id) ?? { externalId: id, name, taxId: g('taxId'), pan: g('pan'), companyNo: g('companyNo'), address: g('address'), country: normCountry(g('country')), email: g('email'), phone: g('phone'), banks: [] };
    if (g('bank')) v.banks.push({ accountNumber: g('bank')!, holder: g('holder') });
    grouped.set(id, v);
  }
  const seen: string[] = [];
  for (const v of grouped.values()) { await upsertMirror(source, v); seen.push(v.externalId); }
  const integ = await activeIntegration();
  if (integ?.kind === 'csv') await q(`UPDATE integrations SET last_sync=now(), last_status='ok', vendor_count=$2 WHERE id=$1`, [integ.id, grouped.size]);
  return { imported: grouped.size };
}
const normCountry = (c?: string) => (!c ? undefined : /^(gb|uk|united kingdom)$/i.test(c) ? 'UK' : /^(in|india)$/i.test(c) ? 'IN' : /^(us|usa|united states)/i.test(c) ? 'US' : c.toUpperCase());

export async function exportCsv(): Promise<string> {
  const rows = await q(`SELECT v.name, v.country, v.tax_id, v.pan, v.company_no, v.address, v.source,
      (SELECT string_agg(last4, ' ') FROM vendor_banks b WHERE b.vendor_id=v.id) AS bank_last4
      FROM vendors_cache v WHERE v.source IN ('erp','local') ORDER BY v.name`);
  const esc = (x: any) => (x == null ? '' : /[",\n]/.test(String(x)) ? `"${String(x).replace(/"/g, '""')}"` : String(x));
  return ['name,country,tax_id,pan,company_no,address,source,bank_last4', ...rows.map((r: any) => [r.name, r.country, r.tax_id, r.pan, r.company_no, r.address, r.source, r.bank_last4].map(esc).join(','))].join('\n');
}
