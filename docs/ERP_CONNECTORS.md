# Connecting your ERP

Parakh is hosted; your ERP lives on your servers (Odoo, SAP, anything). Parakh reads your vendor master to catch
duplicates, look-alikes and shared bank accounts, and writes approved vendors back. It does this through one small
interface, so a new ERP is one adapter, not a rewrite.

## Network: how a hosted Parakh reaches a private ERP

Parakh calls your ERP's API, so the ERP must be reachable from where Parakh runs. Choose one:

1. **API gateway or VPN (recommended).** Expose the ERP API (or the Connector API in front of it) over HTTPS to Parakh's
   egress address, behind your gateway's auth and rate limits.
2. **Self-host Parakh** inside your network so the ERP never leaves it.
3. **CSV files.** No connection at all: import your vendor master, export approved vendors.

An on-prem connector that polls Parakh outbound (no inbound firewall rule) is the natural next step and is not built yet.

Sandbox cases use their own vendor master and never write to your ERP.

## Odoo (14 or newer)

Integrations → Odoo. Give the URL, database, a dedicated service user, and an API key
(Odoo: user → Account Security → New API key). The user needs access to Contacts and Accounting only.
Parakh reads partners with `supplier_rank > 0` and their bank accounts, and creates `res.partner` and `res.partner.bank` records.
PAN is stored in the partner reference as `PAN:AAAAA9999A`.

## The Connector API (any ERP, including SAP)

Implement three endpoints in front of your system. Auth is a bearer token, an API-key header, or basic auth.

```
GET  /vendors
  -> 200 [ { "id": "V1001", "name": "Acme Ltd", "taxId": "GB123456789", "pan": null, "companyNo": "01234567",
             "address": "14 Foundry Lane, Birmingham", "country": "UK", "email": "ap@acme.co.uk", "phone": null,
             "bankAccounts": [ { "accountNumber": "55779911", "holder": "Acme Ltd" } ] } ]

POST /vendors                          body: { name, taxId, pan, companyNo, address, country, email, phone }
  -> 201 { "id": "V1003" }

POST /vendors/{id}/bank-accounts       body: { accountNumber, holder }
  -> 204
```

Country is `IN`, `US` or `UK`. `taxId` is a GSTIN, EIN or VAT number respectively.

**SAP.** Put these endpoints on SAP BTP Integration Suite or API Management in front of S/4HANA's Business Partner
OData API (`API_BUSINESS_PARTNER`): `GET /vendors` maps to `A_BusinessPartner` with `to_BusinessPartnerBank` and tax numbers
expanded, `POST /vendors` creates a business partner with the supplier role, and the bank endpoint adds a
`A_BusinessPartnerBank` entry. A native SAP adapter is not built; this mapping has not been tested against a live SAP system.

A reference implementation is `tools/mock-erp.mjs`. Parakh's REST adapter is tested against it: connection test, wrong-token
error, sync of existing vendors, and write-back of an approved vendor with its bank account.

## CSV files

Import a vendor master with a header row. Columns are matched by name: vendor name (`name`, `vendor`, `supplier`…), tax ID
(`gstin`, `vat`, `ein`, `tax_id`), `pan`, company number (`cin`, `crn`), `address`, `country`, `email`, `phone`, bank account
(`bank_account`, `iban`), `bank_holder`. Several rows with the same vendor `id` are merged into one vendor with several
bank accounts. Export approved vendors from Vendors → Export CSV.

## Conflict-of-interest register

Integrations → Insider register. CSV columns: `name`, `role`, `department`, `email`, `phone`, `address`, `bank_account`,
`related` (separate several with `;`). Phones and bank accounts are stored only as keyed hashes. AI only ever sees an
anonymised comparison, never names or addresses.
