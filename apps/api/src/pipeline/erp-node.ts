import { q, q1 } from '../core/db';
import { S, NodeOut } from './nodes';
import { activeAdapter, upsertMirror, ErpVendor } from '../connectors/erp';
import { hmac } from '../core/crypto';
import { coreName } from '../matching/similarity';

/**
 * Write an approved vendor back to the customer's ERP through whichever adapter is connected.
 * Sandbox runs never write to a real ERP (unless the connection explicitly allows it), but they do update the
 * sandbox mirror so duplicate detection keeps working inside the sandbox.
 */
export async function erpSync(s: S): Promise<NodeOut> {
  if (s.decision?.status !== 'approved') return { update: {}, tier: 'rule', summary: 'Not approved: nothing written to the ERP' };

  const c = s.canonical, f = s.form;
  const acct = c.iban?.value ?? c.accountNumber?.value;
  const holder = c.accountHolder?.value ?? f.legalName;
  const vendor: Omit<ErpVendor, 'externalId'> = {
    name: c.legalName?.value ?? f.legalName, taxId: c.taxId?.value, pan: c.pan?.value, companyNo: c.companyNo?.value,
    address: f.address, country: f.country, email: f.email, phone: f.phone, banks: acct ? [{ accountNumber: acct, holder }] : [],
  };
  const key = `run${s.runId}:${s.kind}:${f.taxId ?? f.legalName}`;
  const done = await q1(`SELECT status, result FROM intents WHERE idem_key=$1`, [key]);
  if (done?.status === 'done') return { update: {}, tier: 'rule', summary: `Already written earlier (idempotent): ${done.result?.where ?? 'ERP'}` };
  await q(`INSERT INTO intents(run_id, idem_key, action, status) VALUES ($1,$2,$3,'pending') ON CONFLICT DO NOTHING`, [s.runId, key, `erp.${s.kind}`]);

  const a = await activeAdapter();
  const sandbox = s.scope === 'sandbox';
  try {
    let externalId = s.matchedVendor?.externalId ?? `local-${s.runId}`;
    let where: string, source: 'erp' | 'sandbox' | 'local';

    if (sandbox && !a?.integ.allow_sandbox_writes) { where = 'sandbox mirror only (sandbox runs never touch your ERP)'; source = 'sandbox'; }
    else if (!a || a.integ.kind === 'csv') { where = a ? "Parakh's vendor master (CSV mode: export approved vendors from Vendors)" : "Parakh's vendor master (no ERP connected yet)"; source = 'local'; }
    else {
      if (s.kind === 'bank_change' && s.matchedVendor?.externalId) {
        if (acct) await a.adapter.addBankAccount(s.matchedVendor.externalId, { accountNumber: acct, holder });
        externalId = s.matchedVendor.externalId;
      } else externalId = (await a.adapter.createVendor({ name: vendor.name, taxId: vendor.taxId, pan: vendor.pan, companyNo: vendor.companyNo, address: vendor.address, country: vendor.country, email: vendor.email, phone: vendor.phone })).externalId
        .toString();
      if (s.kind !== 'bank_change' && acct) await a.adapter.addBankAccount(externalId, { accountNumber: acct, holder });
      where = `${a.integ.name} (${externalId})`; source = sandbox ? 'sandbox' : 'erp';
    }
    if (s.kind === 'bank_change' && s.matchedVendor) {
      // add the new account to the existing mirror entry
      if (acct) await q(`INSERT INTO vendor_banks(vendor_id, bank_hash, last4, holder_norm) VALUES ($1,$2,$3,$4)`, [s.matchedVendor.id, hmac(acct.replace(/\s/g, '')), acct.slice(-4), coreName(holder)]);
    } else await upsertMirror(source, { externalId, ...vendor });
    await q(`UPDATE intents SET status='done', result=$2 WHERE idem_key=$1`, [key, { where, externalId }]);
    return { update: {}, tier: 'rule', summary: `Written to ${where}`, detail: { externalId, where } };
  } catch (e: any) {
    await q(`UPDATE intents SET status='unknown', result=$2 WHERE idem_key=$1`, [key, { error: String(e.message) }]);
    return { update: {}, tier: 'rule', summary: `ERP write outcome unknown: ${String(e.message).slice(0, 140)}. Check the ERP before retrying.` };
  }
}
