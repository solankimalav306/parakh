// String matching primitives from the course (Ch. 9): normalisation, Jaro–Winkler, set-based measures.

const SUFFIX: Record<string, string> = {
  limited: 'ltd', ltd: 'ltd', ltda: 'ltd',
  private: 'pvt', pvt: 'pvt',
  incorporated: 'inc', inc: 'inc',
  corporation: 'corp', corp: 'corp',
  company: 'co', co: 'co',
  llc: 'llc', llp: 'llp', plc: 'plc', gmbh: 'gmbh', lp: 'lp',
};
const LEGAL = new Set(['ltd', 'pvt', 'inc', 'corp', 'co', 'llc', 'llp', 'plc', 'gmbh', 'lp']);

export function normaliseName(s: string): string {
  return s
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/\./g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => SUFFIX[t] ?? t)
    .join(' ');
}

/** Name without legal-form suffixes: "acme industries ltd" -> "acme industries". */
export function coreName(s: string): string {
  return normaliseName(s)
    .split(' ')
    .filter((t) => !LEGAL.has(t))
    .join(' ');
}

export function jaro(a: string, b: string): number {
  if (a === b) return 1;
  const la = a.length, lb = b.length;
  if (!la || !lb) return 0;
  const win = Math.max(0, Math.floor(Math.max(la, lb) / 2) - 1);
  const ma = new Array(la).fill(false), mb = new Array(lb).fill(false);
  let m = 0;
  for (let i = 0; i < la; i++) {
    for (let j = Math.max(0, i - win); j < Math.min(lb, i + win + 1); j++) {
      if (!mb[j] && a[i] === b[j]) { ma[i] = mb[j] = true; m++; break; }
    }
  }
  if (!m) return 0;
  let t = 0, k = 0;
  for (let i = 0; i < la; i++) {
    if (ma[i]) {
      while (!mb[k]) k++;
      if (a[i] !== b[k]) t++;
      k++;
    }
  }
  return (m / la + m / lb + (m - t / 2) / m) / 3;
}

export function jaroWinkler(a: string, b: string, p = 0.1): number {
  const j = jaro(a, b);
  let l = 0;
  while (l < Math.min(4, a.length, b.length) && a[l] === b[l]) l++;
  return j + l * p * (1 - j);
}

export function tokenSet(s: string): Set<string> {
  return new Set(normaliseName(s).split(' ').filter(Boolean));
}

export function jaccard(a: string, b: string): number {
  const A = tokenSet(a), B = tokenSet(b);
  if (!A.size || !B.size) return 0;
  let i = 0;
  for (const t of A) if (B.has(t)) i++;
  return i / (A.size + B.size - i);
}

const GENERIC = new Set(['and', 'the', 'of', 'group', 'holdings', 'holding', 'services', 'international', 'global', 'uk', 'india', 'usa']);

/**
 * Order-insensitive name similarity with two guards learned from real company data:
 *  - a differing number ("PROPCO 3" vs "PROPCO 1") means a different entity
 *  - a distinctive word with no counterpart ("BETA" vs "DELTA") means a different entity
 * Both cap the score below the automatic-match threshold, so such pairs go to review instead of merging.
 */
export function nameSimilarity(a: string, b: string): number {
  const ca = coreName(a), cb = coreName(b);
  const sortedA = ca.split(' ').sort().join(' ');
  const sortedB = cb.split(' ').sort().join(' ');
  let sim = Math.max(jaroWinkler(ca, cb), jaroWinkler(sortedA, sortedB), jaccard(ca, cb));

  const ta = ca.split(' ').filter(Boolean), tb = cb.split(' ').filter(Boolean);
  const nums = (t: string[]) => t.filter((x) => /\d/.test(x));
  const na = nums(ta), nb = nums(tb);
  if ((na.length || nb.length) && na.slice().sort().join(',') !== nb.slice().sort().join(',')) sim = Math.min(sim, 0.6);

  const unmatched = (from: string[], to: string[]) => from.filter((t) => !GENERIC.has(t) && !/\d/.test(t) && t.length > 2 && Math.max(0, ...to.map((u) => jaroWinkler(t, u))) < 0.78);
  if (ta.length && tb.length && (unmatched(ta, tb).length || unmatched(tb, ta).length) && Math.min(ta.length, tb.length) >= 2) sim = Math.min(sim, 0.8);
  return sim;
}

/** Person-or-company holder name vs legal name. Returns similarity on core names. */
export function holderSimilarity(holder: string, legal: string): number {
  return nameSimilarity(holder, legal);
}

export function digitsOnly(s: string): string {
  return s.replace(/\D/g, '');
}
