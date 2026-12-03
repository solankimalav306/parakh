// Deterministic country rule primitives ("law of the land" as code). No LLM involved.

const GST_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab', '04': 'Chandigarh',
  '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi', '08': 'Rajasthan', '09': 'Uttar Pradesh',
  '10': 'Bihar', '19': 'West Bengal', '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh', '24': 'Gujarat', '27': 'Maharashtra', '29': 'Karnataka', '32': 'Kerala',
  '33': 'Tamil Nadu', '36': 'Telangana', '37': 'Andhra Pradesh',
};

export function gstinCheckChar(first14: string): string {
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const v = GST_CHARS.indexOf(first14[i]);
    const prod = v * (i % 2 === 0 ? 1 : 2);
    sum += Math.floor(prod / 36) + (prod % 36);
  }
  return GST_CHARS[(36 - (sum % 36)) % 36];
}

export function makeGstin(statePan12: string): string {
  return statePan12 + gstinCheckChar(statePan12);
}

export type Check = { ok: boolean; reason?: string };

export function validateGstin(g: string): Check {
  const s = g.toUpperCase().replace(/\s/g, '');
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(s)) return { ok: false, reason: 'GSTIN format is invalid (expected 15 characters like 27ABCDE1234F1Z5)' };
  if (gstinCheckChar(s.slice(0, 14)) !== s[14]) return { ok: false, reason: 'GSTIN checksum fails: the number was mistyped or is not a real GSTIN' };
  return { ok: true };
}

export function validatePan(p: string): Check {
  const s = p.toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(s)) return { ok: false, reason: 'PAN format is invalid (expected AAAAA9999A)' };
  if (!'ABCFGHLJPT'.includes(s[3])) return { ok: false, reason: 'PAN 4th character is not a valid holder type' };
  return { ok: true };
}

export function validateIfsc(i: string): Check {
  return /^[A-Z]{4}0[A-Z0-9]{6}$/.test(i.toUpperCase().replace(/\s/g, ''))
    ? { ok: true }
    : { ok: false, reason: 'IFSC format is invalid (expected 4 letters, 0, 6 characters)' };
}

export function validateCin(c: string): Check {
  return /^[LU]\d{5}[A-Z]{2}\d{4}[A-Z]{3}\d{6}$/.test(c.toUpperCase())
    ? { ok: true }
    : { ok: false, reason: 'CIN format is invalid' };
}

const EIN_PREFIXES = new Set(
  [...range(1, 6), ...range(10, 16), ...range(20, 27), ...range(30, 48), ...range(50, 68), ...range(71, 77), ...range(80, 88), ...range(90, 95), 98, 99].map((n) => String(n).padStart(2, '0')),
);
function range(a: number, b: number) {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

export function validateEin(e: string): Check {
  const s = e.replace(/\s/g, '');
  if (!/^\d{2}-?\d{7}$/.test(s)) return { ok: false, reason: 'EIN format is invalid (expected 12-3456789)' };
  if (!EIN_PREFIXES.has(s.slice(0, 2))) return { ok: false, reason: 'EIN prefix is not one the IRS issues' };
  return { ok: true };
}

export function validateAba(r: string): Check {
  const s = r.replace(/\s/g, '');
  if (!/^\d{9}$/.test(s)) return { ok: false, reason: 'ABA routing number must be 9 digits' };
  const d = s.split('').map(Number);
  const sum = 3 * (d[0] + d[3] + d[6]) + 7 * (d[1] + d[4] + d[7]) + (d[2] + d[5] + d[8]);
  return sum % 10 === 0 ? { ok: true } : { ok: false, reason: 'ABA routing number checksum fails' };
}

export function ukVatCheck(nine: string): number {
  const w = [8, 7, 6, 5, 4, 3, 2];
  let s = 0;
  for (let i = 0; i < 7; i++) s += Number(nine[i]) * w[i];
  return (97 - (s % 97)) % 97;
}

export function validateUkVat(v: string): Check {
  const s = v.toUpperCase().replace(/\s/g, '').replace(/^GB/, '');
  if (!/^\d{9}$/.test(s)) return { ok: false, reason: 'UK VAT number must be GB followed by 9 digits' };
  const check = Number(s.slice(7, 9));
  const w = [8, 7, 6, 5, 4, 3, 2];
  let sum = 0;
  for (let i = 0; i < 7; i++) sum += Number(s[i]) * w[i];
  if ((sum + check) % 97 === 0 || (sum + check + 55) % 97 === 0) return { ok: true };
  return { ok: false, reason: 'UK VAT number check digits fail: mistyped or not a real VAT number' };
}

export function validateUkCompanyNo(c: string): Check {
  return /^(\d{8}|[A-Z]{2}\d{6})$/.test(c.toUpperCase().replace(/\s/g, ''))
    ? { ok: true }
    : { ok: false, reason: 'Companies House number format is invalid (8 digits or 2 letters + 6 digits)' };
}

export function validateIban(i: string): Check {
  const s = i.toUpperCase().replace(/\s/g, '');
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return { ok: false, reason: 'IBAN format is invalid' };
  const re = s.slice(4) + s.slice(0, 4);
  let rem = 0;
  for (const ch of re) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1 ? { ok: true } : { ok: false, reason: 'IBAN checksum fails' };
}

export function makeIban(country: string, bban: string): string {
  const re = bban + country + '00';
  let rem = 0;
  for (const ch of re) {
    const v = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return country + String(98 - rem).padStart(2, '0') + bban;
}

export function validateSortCode(s: string): Check {
  return /^\d{6}$/.test(s.replace(/[-\s]/g, '')) ? { ok: true } : { ok: false, reason: 'Sort code must be 6 digits' };
}

export function validateUkAccount(a: string): Check {
  return /^\d{8}$/.test(a.replace(/\s/g, '')) ? { ok: true } : { ok: false, reason: 'UK account number must be 8 digits' };
}

export function validateIndianAccount(a: string): Check {
  return /^\d{9,18}$/.test(a.replace(/\s/g, '')) ? { ok: true } : { ok: false, reason: 'Indian bank account number must be 9–18 digits' };
}

export function validateUsAccount(a: string): Check {
  return /^\d{4,17}$/.test(a.replace(/\s/g, '')) ? { ok: true } : { ok: false, reason: 'US bank account number must be 4–17 digits' };
}

/** Parse many date formats into ISO yyyy-mm-dd; returns undefined if unparseable. */
export function parseDate(s: string): string | undefined {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; // dd/mm/yyyy (IN/UK)
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  m = t.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/);
  if (m) {
    const mi = months.indexOf(m[2].toLowerCase());
    if (mi >= 0) return `${m[3]}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  return undefined;
}
