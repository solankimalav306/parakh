import { config } from '../core/config';

let uid: number | undefined;

async function rpc(service: string, method: string, args: any[]) {
  const r = await fetch(`${config.odoo.url}/jsonrpc`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'call', params: { service, method, args }, id: Date.now() }),
  });
  const j: any = await r.json();
  if (j.error) throw new Error(`Odoo: ${j.error.data?.message ?? j.error.message}`);
  return j.result;
}

async function login() {
  if (uid) return uid;
  uid = await rpc('common', 'login', [config.odoo.db, config.odoo.user, config.odoo.password]);
  if (!uid) throw new Error('Odoo login failed');
  return uid;
}

export async function ex<T = any>(model: string, method: string, args: any[], kwargs: any = {}): Promise<T> {
  const u = await login();
  return rpc('object', 'execute_kw', [config.odoo.db, u, config.odoo.password, model, method, args, kwargs]);
}

export async function odooAvailable(): Promise<boolean> {
  try { await login(); return true; } catch { return false; }
}

export type OdooPartner = {
  id: number; name: string; vat: string | false; company_registry: string | false; ref: string | false;
  street: string | false; city: string | false; country_id: [number, string] | false; email: string | false;
  phone: string | false; bank_ids: number[];
};

export const listVendors = () =>
  ex<OdooPartner[]>('res.partner', 'search_read', [[['supplier_rank', '>', 0]]], {
    fields: ['name', 'vat', 'company_registry', 'ref', 'street', 'city', 'country_id', 'email', 'phone', 'bank_ids'],
    context: { active_test: false },
  });

export const listBanks = (ids: number[]) =>
  ex<{ id: number; partner_id: [number, string]; acc_number: string; acc_holder_name: string | false }[]>(
    'res.partner.bank', 'read', [ids], { fields: ['partner_id', 'acc_number', 'acc_holder_name'] },
  );

export async function countryId(code: string): Promise<number | undefined> {
  const iso = code === 'UK' ? 'GB' : code;
  const r = await ex<number[]>('res.country', 'search', [[['code', '=', iso]]], { limit: 1 });
  return r[0];
}

export async function createVendor(v: {
  name: string; vat?: string; company_registry?: string; ref?: string; street?: string; city?: string;
  country?: string; email?: string; phone?: string;
}): Promise<number> {
  const country_id = v.country ? await countryId(v.country) : undefined;
  return ex<number>('res.partner', 'create', [{
    name: v.name, company_type: 'company', supplier_rank: 1,
    vat: v.vat, company_registry: v.company_registry, ref: v.ref, street: v.street, city: v.city,
    country_id, email: v.email, phone: v.phone,
  }]);
}

export const addBank = (partnerId: number, accNumber: string, holder: string) =>
  ex<number>('res.partner.bank', 'create', [{ partner_id: partnerId, acc_number: accNumber, acc_holder_name: holder }]);

export const clearVendors = async () => {
  const ids = await ex<number[]>('res.partner', 'search', [[['supplier_rank', '>', 0]]], { context: { active_test: false } });
  if (ids.length) {
    const banks = await ex<number[]>('res.partner.bank', 'search', [[['partner_id', 'in', ids]]]);
    if (banks.length) await ex('res.partner.bank', 'unlink', [banks]);
    await ex('res.partner', 'unlink', [ids]).catch(() => ex('res.partner', 'write', [ids, { active: false, supplier_rank: 0 }]));
  }
};
