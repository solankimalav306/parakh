/**
 * Legal basis for each rule: what provision a flag traces back to, so a reviewer (and an auditor) can see
 * WHY a check exists. The law is encoded as versioned code, not interpreted by an AI at run time.
 *
 * IMPORTANT: this is Parakh's informational mapping, not legal advice. `reviewedBy` is null until your own
 * counsel signs the pack off; the UI says so. Update the version and date whenever a provision changes.
 */

export const RULE_PACK = {
  version: 'IN-US-UK/1.1.0',
  effective: '2026-12-03',
  reviewedBy: null as string | null,
  jurisdictions: ['IN', 'US', 'UK'],
  disclaimer: 'Informational mapping maintained by Parakh. Not legal advice. Confirm with your counsel before relying on it.',
};

type Basis = { provisions: string[]; why: string };

const IN_TAX: Basis = {
  provisions: ['CGST Act 2017, s.16 and s.25 (registration; input tax credit needs a valid supplier GSTIN)'],
  why: 'An invalid or missing GSTIN can make the invoice ineligible for input tax credit.',
};
const IN_PAN: Basis = {
  provisions: ['Income-tax Act 1961, s.139A (PAN)', 'Income-tax Act 1961, s.206AA (TDS at a higher rate where PAN is not furnished)'],
  why: 'Payments to a vendor without a valid PAN attract higher tax deduction at source.',
};
const IN_MSME: Basis = {
  provisions: ['MSMED Act 2006, s.15 (payment within 45 days)', 'Income-tax Act 1961, s.43B(h) (deduction allowed only when paid within that limit)'],
  why: 'Late payment to a registered micro or small supplier can cost you the tax deduction.',
};
const US_TIN: Basis = {
  provisions: ['Internal Revenue Code s.3406 (backup withholding)', 'Form W-9 certification', 'Internal Revenue Code s.6041A (Form 1099-NEC reporting)'],
  why: 'A missing or incorrect TIN requires backup withholding and breaks year-end reporting.',
};
const SANCTIONS: Record<string, Basis> = {
  IN: { provisions: ['Unlawful Activities (Prevention) Act 1967, s.51A (UN sanctions lists)'], why: 'Dealing with a listed person can be an offence and the funds can be frozen.' },
  US: { provisions: ['OFAC sanctions regulations, 31 CFR Chapter V (strict liability)'], why: 'US sanctions liability does not depend on knowing the counterparty was listed.' },
  UK: { provisions: ['Sanctions and Anti-Money Laundering Act 2018', 'OFSI consolidated list (asset-freeze and making-funds-available offences)'], why: 'Making funds available to a designated person is a criminal offence.' },
};
const COI: Record<string, Basis> = {
  IN: { provisions: ['Companies Act 2013, s.184 (disclosure of director interest)', 'Companies Act 2013, s.188 (related-party transactions)'], why: 'Related-party dealings must be disclosed and approved, not paid through routine procurement.' },
  US: { provisions: ['Sarbanes-Oxley Act s.404 (internal control over financial reporting)', 'Your code of conduct and related-party policy'], why: 'Undisclosed insider relationships are a classic internal-control failure and fraud indicator.' },
  UK: { provisions: ['Companies Act 2006, s.175 (duty to avoid conflicts of interest) and s.177 (declare interest in a proposed transaction)', 'Bribery Act 2010, s.7 (failure to prevent bribery)'], why: 'A conflict has to be declared and managed, and ignoring it weakens your "adequate procedures" defence.' },
};
const UK_VAT: Basis = { provisions: ['Value Added Tax Act 1994 (input VAT needs a valid VAT invoice and number)'], why: 'You cannot reclaim input VAT against an invalid VAT registration.' };
const UK_FRAUD: Basis = { provisions: ['Economic Crime and Corporate Transparency Act 2023, s.199 (failure to prevent fraud, large organisations)', 'Bribery Act 2010, s.7'], why: 'Reasonable procedures to stop fraud and bribery by associated persons are a statutory defence.' };

const BY_CODE: Record<string, (c: string) => Basis | undefined> = {
  GSTIN_INVALID: () => IN_TAX, GSTIN_MISSING: () => IN_TAX, GST_STATE_MISMATCH: () => IN_TAX,
  PAN_INVALID: () => IN_PAN, PAN_GSTIN_MISMATCH: () => IN_PAN,
  MSME_45_DAY: () => IN_MSME,
  EIN_INVALID: () => US_TIN, EIN_MISSING: () => US_TIN, W9_UNSIGNED: () => US_TIN,
  VAT_INVALID: () => UK_VAT,
  SANCTIONS_MATCH: (c) => SANCTIONS[c], SANCTIONS_POTENTIAL: (c) => SANCTIONS[c],
  CONFLICT_OF_INTEREST: (c) => COI[c], POSSIBLE_CONFLICT: (c) => COI[c], BANK_SHARED_WITH_INSIDER: (c) => COI[c],
  ADVERSE_MEDIA: (c) => (c === 'UK' ? UK_FRAUD : undefined),
  BANK_SHARED_WITH_OTHER_VENDOR: (c) => (c === 'UK' ? UK_FRAUD : undefined),
  DOCUMENT_TAMPERING: (c) => (c === 'UK' ? UK_FRAUD : undefined),
};

export function legalBasis(code: string, country: string): (Basis & { pack: string; reviewed: boolean }) | undefined {
  const b = BY_CODE[code]?.(country);
  return b && { ...b, pack: RULE_PACK.version, reviewed: !!RULE_PACK.reviewedBy };
}
