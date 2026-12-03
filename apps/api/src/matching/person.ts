import { jaroWinkler } from './similarity';

/**
 * Person-name matching for conflict-of-interest checks. Company-name matching is the wrong tool:
 * people are written as "R. Sharma", "Sharma, Rajesh K", "Mr Rajesh Sharma".
 */
const TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'prof', 'shri', 'smt', 'sri', 'sir', 'mx']);

export function nameTokens(s: string): string[] {
  let t = s.toLowerCase().replace(/[.']/g, ' ').trim();
  if (t.includes(',')) { const [last, rest] = t.split(',', 2); t = `${rest} ${last}`; } // "Sharma, Rajesh" -> "Rajesh Sharma"
  return t.replace(/[^a-z\s-]/g, ' ').split(/\s+/).filter((x) => x && !TITLES.has(x));
}

export type PersonMatch = { level: 'exact' | 'strong' | 'possible' | 'none'; surname: number; given: 'equal' | 'initial' | 'similar' | 'differs' | 'unknown'; detail: string };

export function personMatch(a: string, b: string): PersonMatch {
  const A = nameTokens(a), B = nameTokens(b);
  if (A.length < 2 || B.length < 2) return { level: 'none', surname: 0, given: 'unknown', detail: 'name too short to compare' };
  const sa = A[A.length - 1], sb = B[B.length - 1];
  const surname = jaroWinkler(sa, sb);
  if (surname < 0.9) return { level: 'none', surname, given: 'unknown', detail: 'different surname' };
  const ga = A[0], gb = B[0];
  let given: PersonMatch['given'];
  if (ga === gb) given = 'equal';
  else if (ga.length === 1 || gb.length === 1) given = ga[0] === gb[0] ? 'initial' : 'differs';
  else given = jaroWinkler(ga, gb) >= 0.88 ? 'similar' : 'differs';
  const level = given === 'equal' && surname >= 0.97 ? 'exact' : given === 'equal' || given === 'similar' ? 'strong' : given === 'initial' ? 'possible' : 'none';
  const detail = `surname ${surname >= 0.97 ? 'identical' : 'near-identical'}; given name ${given === 'equal' ? 'identical' : given === 'initial' ? 'matches by initial only' : given === 'similar' ? 'similar spelling' : 'differs'}`;
  return { level, surname, given, detail };
}
