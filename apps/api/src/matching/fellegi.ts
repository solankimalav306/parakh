// Fellegi–Sunter probabilistic linkage (Ch. 12.4): W = sum of per-field log2 likelihood ratios.
// Rare agreements (same bank account) are strong evidence; common ones (same country) are weak.
// Missing != disagreement: a field absent on either side contributes nothing.

export type FieldSpec = { m: number; u: number };

export const FS_FIELDS: Record<string, FieldSpec> = {
  taxId: { m: 0.98, u: 0.0001 },
  pan: { m: 0.97, u: 0.0005 },
  companyNo: { m: 0.98, u: 0.0001 },
  name: { m: 0.9, u: 0.02 },
  nameSem: { m: 0.85, u: 0.03 }, // semantic (bi/cross-encoder) agreement on name
  country: { m: 0.99, u: 0.3 },
  address: { m: 0.8, u: 0.02 },
  emailDomain: { m: 0.7, u: 0.01 },
  phone: { m: 0.6, u: 0.0005 },
  bank: { m: 0.6, u: 0.00005 },
  // conflict of interest (vendor people and details vs the insider register)
  insiderName: { m: 0.85, u: 0.002 },
  insiderAddr: { m: 0.8, u: 0.003 },
  related: { m: 0.9, u: 0.0005 },
};

export type FsPart = { field: string; agree: boolean | null; weight: number };

export function fsWeights(agreements: Record<string, boolean | null | undefined>): { total: number; parts: FsPart[] } {
  const parts: FsPart[] = [];
  let total = 0;
  for (const [field, agree] of Object.entries(agreements)) {
    const spec = FS_FIELDS[field];
    if (!spec || agree === null || agree === undefined) continue;
    const w = agree ? Math.log2(spec.m / spec.u) : Math.log2((1 - spec.m) / (1 - spec.u));
    parts.push({ field, agree, weight: Math.round(w * 100) / 100 });
    total += w;
  }
  return { total: Math.round(total * 100) / 100, parts };
}

export type FsDecision = 'match' | 'possible' | 'non-match';
export function fsDecide(total: number, lower: number, upper: number): FsDecision {
  return total > upper ? 'match' : total < lower ? 'non-match' : 'possible';
}
