import { DocType } from './classify';

export type Extracted = Partial<Record<
  | 'legalName' | 'gstin' | 'pan' | 'ein' | 'vat' | 'companyNo' | 'cin' | 'udyam'
  | 'accountNumber' | 'ifsc' | 'routing' | 'sortCode' | 'iban' | 'accountHolder' | 'bankName'
  | 'validUntil' | 'address' | 'signed',
  string
>>;

const L = (label: string, value: string) => new RegExp(`(?:${label})\\s*[:\\-–]\\s*${value}`, 'i');

const PATTERNS: Record<keyof Extracted, RegExp> = {
  legalName: L('legal name(?: of (?:the )?(?:business|entity|firm|company))?|trade name|company name|name of (?:the )?(?:company|business|firm)|registered name|name \\(as shown on your income tax return\\)|business name', '(.+)'),
  gstin: L('gstin(?:/uin)?|gst (?:no|number|registration number)', '([0-9A-Z]{15})'),
  pan: L('\\bpan(?: no\\.?| number)?', '([A-Z]{5}\\d{4}[A-Z])'),
  ein: L('\\bein\\b|employer identification number|\\btin\\b', '(\\d{2}-?\\d{7})'),
  vat: L('vat (?:registration )?(?:no|number)\\.?', '((?:GB)?\\s?\\d[\\d\\s]{7,10}\\d)'),
  companyNo: L('company (?:registration )?(?:no|number)\\.?|registered number|crn', '([A-Z]{0,2}\\d{6,8})'),
  cin: L('\\bcin\\b|corporate identity number', '([A-Z0-9]{21})'),
  udyam: L('udyam (?:registration )?(?:no|number)\\.?', '(UDYAM-[A-Z]{2}-\\d{2}-\\d{7})'),
  accountNumber: L('account (?:no|number)\\.?|a/c (?:no|number)\\.?', '([0-9][0-9 ]{5,20}[0-9])'),
  ifsc: L('ifsc(?: code)?', '([A-Z]{4}0[A-Z0-9]{6})'),
  routing: L('routing(?: number)?|aba(?: number)?', '(\\d{9})'),
  sortCode: L('sort code', '(\\d{2}-?\\d{2}-?\\d{2})'),
  iban: L('\\biban\\b', '([A-Z]{2}\\d{2}[A-Z0-9 ]{11,30})'),
  accountHolder: L('account (?:holder|name)|name of (?:the )?account holder|beneficiary(?: name)?', '(.+)'),
  bankName: L('bank(?: name)?', '(.+)'),
  validUntil: L('valid (?:until|till|upto|up to)|expiry(?: date)?|expires(?: on)?|date of expiry', '(.+)'),
  address: L('registered address|address', '(.+)'),
  signed: L('signature', '(.+)'),
};

export function extractWithRegex(text: string): Extracted {
  const out: Extracted = {};
  for (const [field, re] of Object.entries(PATTERNS) as [keyof Extracted, RegExp][]) {
    const m = text.match(re);
    if (m) out[field] = m[1].trim().replace(/\s{2,}/g, ' ');
  }
  return out;
}

/** Which fields we need before a document of this type counts as "read". Gaps trigger the LLM fallback. */
export function requiredFields(type: DocType): (keyof Extracted)[][] {
  switch (type) {
    case 'tax_registration': return [['legalName'], ['gstin', 'ein', 'vat']];
    case 'bank_proof': return [['accountNumber', 'iban'], ['accountHolder']];
    case 'incorporation': return [['legalName'], ['companyNo', 'cin']];
    case 'msme': return [['udyam'], ['validUntil']];
    case 'insurance': return [['validUntil']];
    default: return [];
  }
}

export function missingRequired(type: DocType, ex: Extracted): string[] {
  return requiredFields(type)
    .filter((anyOf) => !anyOf.some((f) => ex[f]))
    .map((anyOf) => anyOf.join('|'));
}
