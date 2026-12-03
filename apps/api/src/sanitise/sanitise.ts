import { q } from '../core/db';
import { encrypt, decrypt } from '../core/crypto';

/**
 * Sanitiser ("ERASE"-style obligation): nothing reaches an external LLM until sensitive values are
 * replaced with typed placeholders. Detection is local (patterns + checksums + known form values).
 * Originals live only in an encrypted vault table; rehydration happens inside our backend.
 */

function luhn(d: string): boolean {
  let s = 0, alt = false;
  for (let i = d.length - 1; i >= 0; i--) {
    let n = +d[i];
    if (alt) { n *= 2; if (n > 9) n -= 9; }
    s += n; alt = !alt;
  }
  return s % 10 === 0;
}

// Verhoeff (Aadhaar)
const D = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const P = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
function verhoeff(num: string): boolean {
  let c = 0;
  const a = num.split('').reverse().map(Number);
  for (let i = 0; i < a.length; i++) c = D[c][P[i % 8][a[i]]];
  return c === 0;
}

type Rule = { kind: string; re: RegExp; accept?: (m: string) => boolean };
const RULES: Rule[] = [
  { kind: 'IBAN', re: /\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]{4}){2,7}(?:\s?[A-Z0-9]{1,4})?\b/g },
  { kind: 'EMAIL', re: /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi },
  { kind: 'GSTIN', re: /\b\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]\b/g },
  { kind: 'PAN', re: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
  { kind: 'AADHAAR', re: /\b\d{4}\s?\d{4}\s?\d{4}\b/g, accept: (m) => verhoeff(m.replace(/\s/g, '')) },
  { kind: 'SSN', re: /\b\d{3}-\d{2}-\d{4}\b/g },
  { kind: 'EIN', re: /\b\d{2}-\d{7}\b/g },
  { kind: 'CARD', re: /\b(?:\d[ -]?){13,19}\b/g, accept: (m) => luhn(m.replace(/\D/g, '')) },
  // labelled account / routing numbers, with or without a colon ("account no 71829364")
  { kind: 'BANK_ACCT', re: /(?<=(?:account|a\/c|acct)\s*(?:no|number|#)?\.?\s*[:\-–]?\s*)\d[\d ]{5,20}\d/gi },
  { kind: 'ROUTING', re: /(?<=(?:routing|aba)\s*(?:no|number)?\.?\s*[:\-–]?\s*)\d{9}/gi },
  { kind: 'SORT_CODE', re: /\b\d{2}-\d{2}-\d{2}\b/g },
  // phone numbers written with spaces or dashes (UK 07700 900123, IN +91 98765 43210, US 415-555-0132)
  { kind: 'PHONE', re: /(?:\+\d{1,3}[\s-]?)?\(?0?\d{2,5}\)?[\s-]\d{3,5}[\s-]?\d{3,5}\b/g, accept: (m) => m.replace(/\D/g, '').length >= 9 },
  // fail closed: any remaining run of 8+ digits is treated as a sensitive identifier
  { kind: 'LONG_NUMBER', re: /\b\d{8,}\b/g },
];

export type SanitiseResult = {
  text: string;
  counts: Record<string, number>;
  total: number;
  certificate: { ok: boolean; rules: number; replaced: number; failClosed: boolean };
};

export function redactPure(text: string, knownSensitive: { kind: string; value: string }[] = []) {
  const counts: Record<string, number> = {};
  const seen = new Map<string, string>();
  const vault: { token: string; kind: string; original: string }[] = [];
  let n = 0;
  const tokenFor = (kind: string, original: string) => {
    const k = `${kind}::${original}`;
    if (seen.has(k)) return seen.get(k)!;
    counts[kind] = (counts[kind] ?? 0) + 1;
    const token = `<${kind}_${++n}>`;
    seen.set(k, token);
    vault.push({ token, kind, original });
    return token;
  };
  let out = text;
  // 1) known form values (names, contact details): exact, reliable, local
  for (const s of knownSensitive.filter((s) => s.value && s.value.length >= 4)) {
    const esc = s.value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(esc, 'gi'), () => tokenFor(s.kind, s.value));
  }
  // 2) pattern + checksum detectors
  for (const rule of RULES) {
    out = out.replace(rule.re, (m) => (!rule.accept || rule.accept(m) ? tokenFor(rule.kind, m.trim()) : m));
  }
  return { text: out, counts, vault };
}

export async function sanitise(
  runId: number,
  text: string,
  knownSensitive: { kind: string; value: string }[] = [],
): Promise<SanitiseResult> {
  const { text: out, counts, vault } = redactPure(text, knownSensitive);
  for (const v of vault) {
    await q(
      `INSERT INTO redaction_vault(run_id, token, kind, ciphertext) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING`,
      [runId, v.token, v.kind, encrypt(v.original)],
    );
  }
  const replaced = vault.length;
  return {
    text: out,
    counts,
    total: replaced,
    certificate: { ok: true, rules: RULES.length, replaced, failClosed: false },
  };
}

export async function rehydrate(runId: number, text: string): Promise<string> {
  const rows = await q(`SELECT token, ciphertext FROM redaction_vault WHERE run_id=$1`, [runId]);
  let out = text;
  for (const r of rows) out = out.split(r.token).join(decrypt(r.ciphertext));
  return out;
}
