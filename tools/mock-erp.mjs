// Reference implementation of the "Parakh Connector API" (see docs/ERP_CONNECTORS.md).
// Any ERP team or middleware (SAP BTP / CPI / API Management, NetSuite, Dynamics, in-house) can implement these three
// endpoints in front of their system. This in-memory version is also what we test the REST adapter against.
//   GET  /vendors                      -> [{ id, name, taxId, pan, companyNo, address, country, email, phone, bankAccounts:[{accountNumber, holder}] }]
//   POST /vendors                      -> { id }
//   POST /vendors/{id}/bank-accounts   -> 204
import http from 'http';

const TOKEN = process.env.ERP_TOKEN ?? 'test-token';
const vendors = [
  { id: 'V1001', name: 'Tidewater Marine Supplies Ltd', taxId: 'GB123456789', country: 'UK', address: '4 Quay Road, Bristol', email: 'ap@tidewatermarine.co.uk', bankAccounts: [{ accountNumber: '10203040', holder: 'Tidewater Marine Supplies Ltd' }] },
  { id: 'V1002', name: 'Ganesh Auto Components Pvt Ltd', taxId: '27AAACG1234F1ZV', pan: 'AAACG1234F', country: 'IN', address: 'Pune, Maharashtra', email: 'accounts@ganeshauto.in', bankAccounts: [{ accountNumber: '920020012345678', holder: 'Ganesh Auto Components Pvt Ltd' }] },
];
let next = 1003;

http.createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  if (req.headers.authorization !== `Bearer ${TOKEN}`) return send(401, { error: 'unauthorized' });
  let raw = '';
  req.on('data', (c) => (raw += c));
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : {};
    const url = new URL(req.url, 'http://x');
    const m = url.pathname.match(/^\/vendors\/([^/]+)\/bank-accounts$/);
    console.log(`[mock-erp] ${req.method} ${url.pathname}`);
    if (req.method === 'GET' && url.pathname === '/vendors') return send(200, vendors);
    if (req.method === 'POST' && url.pathname === '/vendors') { const v = { id: `V${next++}`, ...body, bankAccounts: [] }; vendors.push(v); return send(201, { id: v.id }); }
    if (req.method === 'POST' && m) { const v = vendors.find((x) => x.id === m[1]); if (!v) return send(404, { error: 'no such vendor' }); v.bankAccounts.push(body); return send(204); }
    send(404, { error: 'not found' });
  });
}).listen(Number(process.env.PORT ?? 8077), () => console.log('mock ERP (Parakh Connector API) on :' + (process.env.PORT ?? 8077)));
