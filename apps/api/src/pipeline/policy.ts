import { Decision, Flag } from './types';

import { RULE_PACK } from '../compliance/legal';
export const RULE_PACK_VERSION = RULE_PACK.version;

const SEV_ORDER = { info: 0, warn: 1, high: 2, critical: 3 } as const;

/**
 * Deterministic decision policy: a pure function of (flags, policy version, rule-pack version).
 * The LLM can contribute evidence upstream but never sets the status.
 */
export function decide(flags: Flag[], policyVersion: number): Decision {
  const active = flags.filter((f) => f.severity !== 'info');
  const critical = active.filter((f) => f.severity === 'critical');
  const high = active.filter((f) => f.severity === 'high');
  const reviewerWarn = active.filter((f) => f.severity === 'warn' && f.owner === 'reviewer');
  const vendorWarn = active.filter((f) => f.severity === 'warn' && f.owner === 'vendor');
  const list = (fs: Flag[]) => fs.sort((a, b) => SEV_ORDER[b.severity] - SEV_ORDER[a.severity]).map((f) => f.message);

  if (critical.length)
    return {
      status: 'rejected',
      headline: `Rejected: ${critical[0].message}`,
      reasons: list([...critical, ...high, ...reviewerWarn, ...vendorWarn]),
      policyVersion, rulePackVersion: RULE_PACK_VERSION,
    };
  if (high.length || reviewerWarn.length)
    return {
      status: 'pending_review',
      headline: `Needs review: ${(high[0] ?? reviewerWarn[0]).message}`,
      reasons: list([...high, ...reviewerWarn, ...vendorWarn]),
      policyVersion, rulePackVersion: RULE_PACK_VERSION,
    };
  if (vendorWarn.length)
    return {
      status: 'pending_vendor',
      headline: `Waiting on the vendor: ${vendorWarn.length} item${vendorWarn.length > 1 ? 's' : ''} to fix`,
      reasons: list(vendorWarn),
      policyVersion, rulePackVersion: RULE_PACK_VERSION,
    };
  return {
    status: 'approved',
    headline: 'Approved: every check passed',
    reasons: ['All required documents present, identifiers valid, no sanctions or adverse-media signals, no conflicts with the vendor master.'],
    policyVersion, rulePackVersion: RULE_PACK_VERSION,
  };
}

/**
 * Assay purity, 0-999 like a jeweller's fineness mark: 999 is flawless. Deterministic and explainable:
 * every open flag subtracts a fixed amount by severity. Not a probability.
 */
export function purity(flags: Flag[]): number {
  const cost = { info: 0, warn: 90, high: 250, critical: 700 } as const;
  const total = flags.filter((f) => !(f as any).dismissed).reduce((n, f) => n + cost[f.severity], 0);
  return Math.max(0, 999 - total);
}
