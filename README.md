# Parakh (परख)

> *Parakh: to assay; to test something for genuineness, the way a jeweller tests gold on a touchstone.*
> **Know who you're paying.**

Parakh assays every vendor before you pay them. A vendor (or an analyst on their behalf) submits details and documents;
Parakh reads them, runs seven checks in parallel (agents investigate, fixed rules settle), and returns a verdict with every
reason visible: **Approved**, **Awaiting vendor** (with a precise message), **Under review**, or **Rejected**. Approved vendors
are written back to **your** ERP.

**The principle:** deterministic and local first, AI by exception, and AI never decides.

## What is in it

| | |
|---|---|
| **Case inbox** | Every vendor case with a hallmark verdict, a 0-999 assay purity, flags, cost. Keyboard driven. |
| **Case page** | Laid out like an agent conversation: live tool-use traces, the evidence panel with legal basis per flag, and **Ask Parakh** (questions answered from the case's own data). |
| **Seven parallel checks** | Country rules · vendor-master match · registry · sanctions (OFAC, UN, UK) · adverse-media agent · digital-footprint agent · conflict-of-interest. |
| **Agents** | Adverse-media, sanctions-analyst and digital-footprint agents: bounded tool loops, cited sources, schema-checked reports. Off when AI is off; the rule-based checks still run. |
| **Law of the land** | India, US, UK rule packs as versioned code. Every flag shows its legal basis (e.g. Companies Act 2006 s.175, Income-tax Act s.43B(h), IRC s.3406). Not legal advice; counsel sign-off pending. |
| **Conflict of interest** | Import an insider register; vendors, directors and bank accounts are matched against it. Compliance is alerted (in-app + Slack/Teams webhook); the vendor is never told. |
| **Pluggable ERP** | Odoo, the documented **Connector API** (SAP and anything else sits behind it), or CSV. Credentials encrypted; tested from the UI. |
| **Vendor intake link** | Vendors submit documents themselves, see their status, and are told exactly what to fix. |
| **Access** | Sign-in, first-run workspace setup, roles (admin / reviewer / viewer), audit log. |
| **Analytics** | Throughput, straight-through rate, purity, who settled each step, agent activity, AI cost, reviewer feedback. |
| **Sandbox** | Seven realistic scenarios with their own vendor master and insider register. **Never writes to your ERP.** |

## Run it

Prerequisites: Docker Desktop, Node 22+, Python 3.11+.

```bash
docker compose up -d                                   # Postgres (pgvector) + Odoo 18 (Odoo is optional)
cd services/ocr && python -m venv .venv && .venv/Scripts/pip install liteparse \
  && .venv/Scripts/lit models pull ocria-nano && cd ../..   # local OCR, CPU only
cd apps/web && npm i && npx ng build && cd ../api       # build the UI
npm i --legacy-peer-deps
npm run sanctions:refresh                               # download OFAC + UN + UK lists (38k names)
npm run seed                                            # sandbox data and fixtures
npx nest build && node dist/main                        # http://localhost:3000
```

Open http://localhost:3000. The first visit asks you to **create your workspace** (you become the admin). Then follow the
checklist on the Cases page: connect your ERP, add an AI key, import your insider register, share your vendor link.
Copy `.env.example` to `.env` to put an AI key in the environment instead of the UI.

```bash
npm test                                                # 20 unit tests
EVAL_EMAIL=... EVAL_PASSWORD=... npm run eval           # 7 sandbox scenarios x 2 runs: verdict + determinism
npm run benchmark:gleif                                 # name matching on real GLEIF company names
```

## Verified

- **Scenarios:** 7/7 pass with real Gemini and 7/7 with AI off; every repeat run gives identical verdict and flags.
- **Name matching, on real GLEIF names (1,198 companies, 4,192 realistic variants, 193 hard negatives):**
  precision 99.8%, recall 95.0%, F1 97.3% at the automatic-match threshold; hard false-match rate 4%.
  Remaining misses are Roman-numeral or single-letter differences; the tax-ID rule backstops them.
- **OCR, on 25 real scanned FUNSD forms:** 93.8% word recall, 0.8 s a page on CPU.
- **ERP:** Odoo adapter against a real Odoo; Connector API against the reference server (`tools/mock-erp.mjs`):
  test, sync, write-back of an approved vendor with its bank account, secrets never returned.
- **Security:** unauthenticated requests get 401; role gating; scrypt passwords; signed httpOnly sessions; login throttling;
  SSRF guard on agent web access; uploads limited by type and size; keys and ERP credentials encrypted at rest.

## Honest limits

- **Data not yet benchmarked:** OpenSanctions Pairs (the right sanctions-matching benchmark) is gated on Hugging Face and
  needs your token (`HF_TOKEN`). Adverse-media quality has no public labelled dataset; it is tested on hand-built
  same-name traps.
- **Registry and news run on recorded fixtures by default** (`EXTERNAL_MODE=replay`) so demos repeat exactly. `live` mode
  uses Companies House (needs a free key), Google News and DNS/RDAP, and is untested at scale. India's registries have no
  free API and are simulated.
- **Hosted ERP access:** Parakh reaches an ERP over its API, so the ERP must be reachable from where Parakh runs (VPN, gateway
  or self-hosting). An on-prem connector that polls outbound is not built.
- **Not built:** SSO/SAML, email sending and ingestion, SAP-native adapter (use the Connector API), EU sanctions list
  (needs a token), multi-workspace tenancy (one workspace per deployment), shadow-mode policy rollout.
- **Law:** rule packs are informational and unreviewed by counsel; the UI says so.
- Free-tier Gemini may use submitted content to improve Google products. Only redacted, public-only text is sent; use a
  paid key or a local model for real vendor data.

## Layout

```
apps/api        NestJS + LangGraph.js: pipeline, agents, ERP adapters, auth, seed, tests, eval, benchmarks
apps/web        Angular app (Velvet & Gold design system)
services/ocr    LiteParse + OCRia-nano (local)
data/           sanctions lists, recorded fixtures, generated sandbox documents
tools/          reference ERP server, mock LLM, screenshot scripts
docs/           DESIGN.md, AGENT_PLAN.md, ERP_CONNECTORS.md
```
