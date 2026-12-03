import { DocType } from '../ingest/classify';
import { Extracted } from '../ingest/extract';

export type Country = 'IN' | 'US' | 'UK';
export type Severity = 'info' | 'warn' | 'high' | 'critical';
export type Tier = 'rule' | 'match' | 'local-ai' | 'llm' | 'agent' | 'human';

export type VendorForm = {
  legalName: string;
  country: Country;
  taxId?: string;          // GSTIN (IN) | EIN (US) | VAT (UK)
  pan?: string;
  companyNo?: string;      // CIN (IN) | Companies House no (UK)
  address?: string;
  email?: string;
  phone?: string;
  contactName?: string;
  category?: string;
  claimsMsme?: boolean;
  bank?: { accountNumber?: string; iban?: string; code?: string; holder?: string };
  existingVendorRef?: string;
};

export type DocInfo = {
  id: number;
  filename: string;
  path: string;
  declaredType?: string;
  text?: string;
  readMethod?: string;
  type?: DocType;
  classifiedBy?: Tier;
  extracted?: Extracted;
  sanitised?: string;
};

export type Flag = {
  code: string;
  severity: Severity;
  owner: 'vendor' | 'reviewer';
  message: string;                 // reviewer-facing, plain English
  vendorMessage?: string;          // what we can safely tell the vendor
  confidential?: boolean;          // fraud/sanctions: never disclosed to the vendor
  evidence?: any;
  decidedBy: Tier;
};

export type Candidate = { field: string; value: string; source: string; method: string; confidence: number };

export type Finding = { kind: string; severity: Severity; summary: string; url?: string; entityConfidence?: number; dismissedReason?: string };

export type Decision = {
  status: 'approved' | 'pending_vendor' | 'pending_review' | 'rejected';
  headline: string;
  reasons: string[];
  policyVersion: number;
  rulePackVersion: string;
};
