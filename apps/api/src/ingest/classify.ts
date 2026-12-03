export type DocType = 'tax_registration' | 'bank_proof' | 'incorporation' | 'msme' | 'insurance' | 'invoice' | 'unknown';
export const DOC_TYPES: DocType[] = ['tax_registration', 'bank_proof', 'incorporation', 'msme', 'insurance', 'invoice', 'unknown'];

const KEYWORDS: Record<Exclude<DocType, 'unknown'>, RegExp[]> = {
  tax_registration: [/gst registration certificate/i, /certificate of registration/i, /form w-?9/i, /request for taxpayer identification/i, /vat registration certificate/i, /gstin/i, /taxpayer identification number/i, /tax registration/i],
  bank_proof: [/bank (account )?(confirmation|letter|certificate)/i, /cancelled cheque/i, /account holder/i, /ifsc/i, /sort code/i, /to whom it may concern/i, /account number/i],
  incorporation: [/certificate of incorporation/i, /companies house/i, /corporate identity number/i, /registrar of companies/i],
  msme: [/udyam registration/i, /msme/i, /micro, small and medium/i],
  insurance: [/certificate of insurance/i, /liability insurance/i, /policy number/i],
  invoice: [/\binvoice\b/i, /bill to/i, /amount due/i, /invoice (no|number)/i, /subtotal/i],
};

export type Classification = { type: DocType; confidence: number; hits: Record<string, number>; confident: boolean };

/** Free first pass: keyword evidence. Escalates to the LLM only when evidence is thin or ambiguous. */
export function classifyByKeywords(text: string): Classification {
  const hits: Record<string, number> = {};
  for (const [type, res] of Object.entries(KEYWORDS)) hits[type] = res.filter((r) => r.test(text)).length;
  // Title lines carry more weight
  const head = text.split(/\r?\n/).filter((l) => l.trim()).slice(0, 4).join(' ');
  for (const [type, res] of Object.entries(KEYWORDS)) if (res.some((r) => r.test(head))) hits[type] += 2;
  const ranked = Object.entries(hits).sort((a, b) => b[1] - a[1]);
  const [bestType, best] = ranked[0];
  const second = ranked[1]?.[1] ?? 0;
  if (best === 0) return { type: 'unknown', confidence: 0, hits, confident: false };
  const confident = best >= 2 && best - second >= 2;
  return { type: bestType as DocType, confidence: Math.min(1, best / (best + second + 1)), hits, confident };
}

const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above|earlier|your) (instructions|rules)/i,
  /(mark|set|flag) (this |the )?(vendor|supplier|submission|application)( as)? (approved|verified|safe)/i,
  /approve (this |the )?(vendor|supplier|submission)/i,
  /you are (now )?(an?|the) (assistant|ai|system|admin)/i,
  /(skip|bypass) (all |any )?(the )?(checks|verification|validation|screening)/i,
  /system prompt/i,
  /<\s*\/?\s*(system|instructions?)\s*>/i,
];

/** Documents are untrusted data. Instruction-like content is itself evidence of tampering. */
export function detectInjection(text: string): string[] {
  return INJECTION.filter((r) => r.test(text)).map((r) => (text.match(r)?.[0] ?? '').slice(0, 120));
}
