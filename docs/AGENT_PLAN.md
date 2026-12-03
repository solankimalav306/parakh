# Parakh: the agent plan and graph

The same plan is drawn live in the app under **Agents & plan**, generated from the compiled LangGraph via
`GET /api/graph`, so it cannot drift from what runs. This page is the written version.

## Principles

1. **Cheapest method first.** AI is the exception, not the engine.
2. **AI never makes the decision.** A fixed policy over the flags does.
3. **Nothing reaches a model until it is redacted.** Documents are data, never instructions.
4. **Same input, same versions, same output.** Every call is recorded and cached.

## The graph

```mermaid
flowchart TD
    S([submission + documents]) --> A[Read the documents<br/>text layer, else local OCR]
    A --> B[Redact sensitive data<br/>vault + injection scan]
    B --> C[Identify each document<br/>keywords, AI only if unsure]
    C --> D[Pull out the facts<br/>templates, AI only if a field is missing]
    D --> E[Merge into one record<br/>source priority, provenance]
    E --> R1[Country rules<br/>IN, US, UK + legal basis]
    E --> R2[Vendor-master match<br/>blocking, Fellegi-Sunter, cross-encoder]
    E --> R3[Registry verification]
    E --> R4[Sanctions screen<br/>OFAC, UN, UK + analyst agent]
    E --> R5[Adverse-media agent]
    E --> R6[Digital-footprint agent]
    E --> R7[Conflict-of-interest check]
    R1 & R2 & R3 & R4 & R5 & R6 & R7 --> P[Decide<br/>fixed policy, never AI]
    P --> M[Write to the vendor<br/>template, no confidential findings]
    M --> Z[Update the ERP<br/>idempotent, never from sandbox]
    Z --> V([Approved / Pending / Rejected + purity])

    classDef ai stroke:#ff9a3c,stroke-width:3px;
    class C,D,R4,R5,R6,R7 ai;
```

Orange-outlined stages are the only places AI can be called, and only when the cheaper method is not sure
(the agents run whenever a model is configured). The seven checks run in parallel and join at the decision.

## The agents

Each agent is a **bounded tool loop**: goal, tool allow-list and step budget are fixed in code before any outside text
is read, outside text arrives only as tool results (data, never instructions), and the agent must finish by submitting a
schema-checked report. Deterministic code turns the report into flags; the agent never sets a verdict.

| Agent | Tools | Reports | Deterministic guard |
|---|---|---|---|
| Adverse-media | `search_news`, `fetch_page` | per article: category, same-company verdict, confidence, reason, source | an agent "yes" is downgraded when legal form or location evidence contradicts it |
| Sanctions analyst | `sanctions_candidates`, `registry_lookup` | per fuzzy hit: same / different / unsure with evidence | can lower urgency, never clears a hit; a person must |
| Digital-footprint | `check_domain`, `fetch_website` | verdict, domain age, concerns | missing data is never a concern; no recorded data means the agent is skipped |

Without a model, the same checks run on rules and local models. Identical inputs return the saved investigation, so reruns
are identical. The whole trace (plan, thoughts, tool calls, observations) is stored and shown on the case page.

Only public identifiers are sent to a model: legal name, country, registered address, registration and tax numbers.
Contact people, bank details and insiders never are.

## Every place AI can run

| Where | Asked to | Only when |
|---|---|---|
| classify | pick one of 7 document types | keywords not confident |
| extract | read missing fields | a required field is missing |
| media, sanctions, footprint | investigate and report (agents) | a model is configured (sanctions: a hit exists) |
| conflict review | judge a weak overlap from an anonymised dossier | overlap is in the weak band |
| Ask Parakh | answer a reviewer's question about one case | a reviewer asks |

Always: redacted input, temperature 0, schema-checked answers, content-addressed cache, per-run call budget, and the exact
payload logged on each case's Privacy tab.

## Decision policy (the only thing that sets a status)

| Condition | Status |
|---|---|
| any `critical` flag (sanctions match, bank account shared with another vendor or an insider, document tampering) | Rejected, no message to the sender |
| any `high` flag, or a `warn` owned by the reviewer | Pending: internal review |
| only `warn` flags owned by the vendor | Pending: awaiting vendor, message drafted |
| otherwise | Approved, written to the ERP |

**Assay purity** (0-999, like a fineness mark): 999 minus 700 per critical, 250 per high, 90 per warning. Deterministic
and explainable; it is not a probability.
