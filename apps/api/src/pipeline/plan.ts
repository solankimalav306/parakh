import { graph } from './graph';
import { config } from '../core/config';
import { RULE_PACK } from '../compliance/legal';

/**
 * The complete plan, in one place: every stage, how it is settled (cheapest method first), where AI may
 * be used and under what condition, and the guards around it. The edges come from the compiled
 * LangGraph itself, so this view cannot drift from what actually runs.
 */

export type StageInfo = {
  id: string;
  label: string;
  group: 'sequence' | 'parallel';
  purpose: string;
  cascade: { step: string; cost: 'free' | 'local' | 'ai' }[];
  ai: 'never' | 'only-if-unsure';
  aiWhen?: string;
  guards: string[];
  produces: string;
};

export const STAGES: StageInfo[] = [
  {
    id: 'ingest', label: 'Read the documents', group: 'sequence',
    purpose: 'Turn PDFs and scans into text without sending anything anywhere.',
    cascade: [{ step: 'PDF text layer (LiteParse)', cost: 'free' }, { step: 'OCRia-nano OCR for scans and images (8M parameters, CPU)', cost: 'local' }],
    ai: 'never', guards: ['Runs entirely on this machine'], produces: 'Plain text per document',
  },
  {
    id: 'sanitise', label: 'Redact sensitive data', group: 'sequence',
    purpose: 'Make the text safe to show any model, and catch documents that try to instruct one.',
    cascade: [
      { step: 'Known values from the form (names, email, phone, holder)', cost: 'free' },
      { step: 'Patterns with checksums (IBAN, Aadhaar, PAN, GSTIN, SSN, cards, sort codes, phones)', cost: 'free' },
      { step: 'Fail-closed catch-all: any run of 8+ digits', cost: 'free' },
      { step: 'Injection scan: instruction-like text becomes a tampering flag', cost: 'free' },
    ],
    ai: 'never', guards: ['Originals live only in an AES-GCM vault', 'Documents are data, never instructions'], produces: 'Redacted text, redaction certificate, tampering flags',
  },
  {
    id: 'classify', label: 'Identify each document', group: 'sequence',
    purpose: 'Decide what each file is, and whether it is the document that was asked for.',
    cascade: [{ step: 'Keyword scoring with title weighting', cost: 'free' }, { step: 'AI picks one value from a closed list', cost: 'ai' }],
    ai: 'only-if-unsure', aiWhen: 'Keyword evidence is thin or ambiguous', guards: ['Closed output (enum)', 'Sees redacted text only'], produces: 'Document type, wrong-document flags',
  },
  {
    id: 'extract', label: 'Pull out the facts', group: 'sequence',
    purpose: 'Read names, tax IDs, bank details and dates from each document.',
    cascade: [{ step: 'Label templates (regex)', cost: 'free' }, { step: 'AI structured extraction for missing fields', cost: 'ai' }],
    ai: 'only-if-unsure', aiWhen: 'A required field for that document type is missing', guards: ['Schema-constrained output', 'Template result wins on conflict', 'Values rehydrated from the vault locally'], produces: 'Field candidates with source and method',
  },
  {
    id: 'fuse', label: 'Merge into one record', group: 'sequence',
    purpose: 'One verified record, where every value keeps its source.',
    cascade: [{ step: 'Source-priority fusion (certificate > form > free text)', cost: 'free' }, { step: 'Unresolvable conflict becomes a flag', cost: 'free' }],
    ai: 'never', guards: ['Provenance kept per value'], produces: 'Canonical record, conflict flags',
  },
  {
    id: 'rules', label: 'Check the country rules', group: 'parallel',
    purpose: "Apply the law of the vendor's country as versioned code, each rule with its legal basis.",
    cascade: [{ step: 'India: GSTIN checksum, PAN, IFSC, CIN, MSME. US: EIN, ABA, W-9. UK: VAT, IBAN, sort code', cost: 'free' }, { step: 'Required documents, expiry, account-holder vs legal name', cost: 'free' }],
    ai: 'never', guards: ['Law is code, not an AI reading it at run time', `Rule pack ${RULE_PACK.version}; legal basis shown on every flag`, 'Not legal advice: counsel sign-off pending'], produces: 'Vendor-fixable and reviewer flags',
  },
  {
    id: 'internal', label: 'Compare with the vendor master', group: 'parallel',
    purpose: 'Find duplicates, look-alikes and shared bank accounts in the ERP.',
    cascade: [
      { step: 'Blocking: exact IDs, trigram name, bi-encoder + pgvector, bank-account HMAC', cost: 'free' },
      { step: 'Negative rule: comparable IDs that differ mean a different company', cost: 'free' },
      { step: 'Fellegi–Sunter evidence weights (missing is not disagreement)', cost: 'free' },
      { step: 'Cross-encoder reranks the pair as an extra signal', cost: 'local' },
    ],
    ai: 'never', guards: ['Bank accounts compared as keyed hashes, never stored raw'], produces: 'Duplicate, look-alike and shared-account flags',
  },
  {
    id: 'registry', label: 'Verify the registry record', group: 'parallel',
    purpose: 'Is this company real, active, and called what it says it is?',
    cascade: [{ step: 'Official registry lookup by public identifiers (Companies House, MCA, state registries)', cost: 'free' }, { step: 'Name and status comparison', cost: 'free' }],
    ai: 'never', guards: ['Public identifiers only'], produces: 'Registry findings, name or status flags',
  },
  {
    id: 'sanctions', label: 'Screen sanctions lists', group: 'parallel',
    purpose: 'Check the vendor and account holder against OFAC, UN and UK lists, then have an analyst agent review fuzzy hits.',
    cascade: [
      { step: 'Local fuzzy screen of 38,000+ listed names (inverted index, no data leaves the machine)', cost: 'free' },
      { step: 'Sanctions analyst agent reviews each hit: name plus a second identifier, or it is not a match', cost: 'ai' },
    ],
    ai: 'only-if-unsure', aiWhen: 'Name screening returns a possible hit', guards: ['An agent can lower urgency but never clear a hit; a person must', 'Hits are confidential, never shown to the vendor'], produces: 'Sanctions flags with the analyst reasoning',
  },
  {
    id: 'media', label: 'Adverse-media agent', group: 'parallel',
    purpose: 'Investigate news about the company and decide, article by article, whether it is really this company.',
    cascade: [
      { step: 'Rule-based fallback: headline search + evidence scoring (when AI is off)', cost: 'free' },
      { step: 'Agent: search the news, read pages, check legal form, country, city and registration number, cite every source', cost: 'ai' },
      { step: 'Ensemble guard: an agent "yes" is downgraded when plain evidence contradicts it', cost: 'free' },
    ],
    ai: 'only-if-unsure', aiWhen: 'AI is on (the agent is the default when a model is configured)', guards: ['Fixed tool allow-list and step budget', 'Plan is set before any outside text is read', 'Every finding cites a source'], produces: 'Adverse-media findings, same-name articles dismissed with a reason',
  },
  {
    id: 'footprint', label: 'Digital-footprint agent', group: 'parallel',
    purpose: "Does the vendor's email domain and website look like the business it claims to be?",
    cascade: [
      { step: 'DNS, mail records and domain registration age', cost: 'free' },
      { step: 'Agent reads the website and checks it matches the business and place', cost: 'ai' },
    ],
    ai: 'only-if-unsure', aiWhen: 'AI is on', guards: ['Missing data is never treated as a concern', 'Free mail domains are noted, not penalised'], produces: 'New-domain and footprint flags',
  },
  {
    id: 'conflict', label: 'Check conflicts of interest', group: 'parallel',
    purpose: 'Does the vendor, a director or the bank account connect to anyone on your insider register?',
    cascade: [
      { step: 'Person-name matching (initials, order, titles) plus address, phone and bank-account hashes', cost: 'free' },
      { step: 'Fellegi–Sunter evidence weights', cost: 'free' },
      { step: 'AI reviews only the weak band, from an anonymised dossier (no names, no addresses)', cost: 'ai' },
    ],
    ai: 'only-if-unsure', aiWhen: 'The overlap is weak or ambiguous', guards: ['Insider details never leave the machine', 'Compliance is alerted; the vendor is told nothing'], produces: 'Conflict flags and an internal alert',
  },
  {
    id: 'decide', label: 'Decide', group: 'sequence',
    purpose: 'Turn all flags into a verdict.',
    cascade: [{ step: 'Fixed policy: any critical → rejected; high or reviewer warning → review; vendor warning → awaiting vendor; else approved', cost: 'free' }],
    ai: 'never', guards: ['Pure function of flags + policy version', 'AI can never approve a vendor'], produces: 'Approved, Pending or Rejected with reasons',
  },
  {
    id: 'communicate', label: 'Write to the vendor', group: 'sequence',
    purpose: 'Tell the vendor exactly what to fix, and nothing they should not know.',
    cascade: [{ step: 'Template built from vendor-owned flags', cost: 'free' }],
    ai: 'never', guards: ['Fraud, sanctions, conflict and adverse-media findings are never disclosed', 'Rejections send nothing'], produces: 'Draft message',
  },
  {
    id: 'erp_sync', label: 'Update the ERP', group: 'sequence',
    purpose: 'On approval, write one clean record to your ERP through the connected adapter.',
    cascade: [{ step: 'Idempotent write with an intent log (Odoo, Connector API, or CSV export)', cost: 'free' }],
    ai: 'never', guards: ['Idempotency key per run', 'Sandbox runs never write to your ERP', 'Unknown outcome is reported, never assumed'], produces: 'Vendor and bank account in your ERP',
  },
];

export const AGENTS = [
  { id: 'media', name: 'Adverse-media agent', tools: ['search_news', 'fetch_page'], goal: 'Find credible adverse news and decide, per article, whether it is about this vendor.', output: 'Findings: headline, URL, category, same-company verdict, confidence, reason' },
  { id: 'sanctions', name: 'Sanctions analyst agent', tools: ['sanctions_candidates', 'registry_lookup'], goal: 'Level-1 review of fuzzy sanctions hits: same party, different party, or unsure.', output: 'Verdict per candidate with the evidence used' },
  { id: 'footprint', name: 'Digital-footprint agent', tools: ['check_domain', 'fetch_website'], goal: 'Check the email domain and website are consistent with the business.', output: 'Verdict, domain age, concerns' },
];

export const AGENT_GUARDS = [
  'Goal, tool allow-list and step budget are fixed in code before any outside text is read',
  'Outside text arrives only as tool results: data, never instructions',
  'Each agent must finish by submitting a schema-checked report; free text decides nothing',
  'Reports become flags through deterministic rules; an agent never sets a verdict',
  'Identical inputs return the saved investigation, so reruns are identical',
  'Only public identifiers are sent; contact people, bank details and insiders never are',
];

export const AI_TOUCHPOINTS = [
  { id: 'classify_document', stage: 'classify', role: 'classifier', output: 'one of 7 document types', trigger: 'Keywords not confident' },
  { id: 'extract_fields', stage: 'extract', role: 'extractor', output: 'JSON with known fields only', trigger: 'A required field is missing' },
  { id: 'media', stage: 'media', role: 'agent', output: 'schema-checked findings report', trigger: 'AI is on' },
  { id: 'sanctions', stage: 'sanctions', role: 'agent', output: 'verdict per sanctions hit', trigger: 'Name screening finds a possible hit' },
  { id: 'footprint', stage: 'footprint', role: 'agent', output: 'footprint verdict', trigger: 'AI is on and a company email domain exists' },
  { id: 'conflict_of_interest_review', stage: 'conflict', role: 'judge', output: 'likely_same_person | likely_different | unsure', trigger: 'Overlap is in the weak band' },
  { id: 'case_assistant', stage: 'Ask Parakh', role: 'assistant', output: 'a plain-English answer about one case', trigger: 'A reviewer asks a question' },
];

export function fullPlan() {
  const g: any = graph.getGraph();
  let mermaid = '';
  try { mermaid = g.drawMermaid(); } catch { /* optional */ }
  const edges = (g.edges ?? []).map((e: any) => ({ source: e.source === '__start__' ? 'start' : e.source, target: e.target === '__end__' ? 'end' : e.target }));
  return {
    edges, mermaid,
    stages: STAGES, agents: AGENTS, agentGuards: AGENT_GUARDS, aiTouchpoints: AI_TOUCHPOINTS,
    ai: { provider: config.llm.provider, enabled: config.llm.provider !== 'none' },
    principles: [
      'Cheapest method first. AI is the exception, not the engine.',
      'AI never makes the decision. A fixed policy does.',
      'Nothing reaches a model until it is redacted. Documents are data, never instructions.',
      'Same input, same versions, same output. Every call is recorded and cached.',
    ],
  };
}
