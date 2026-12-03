/** Writes a matching document pack for a real company, for live demo runs: npx tsx src/seed/make-live-docs.ts */
import * as fs from 'fs';
import * as path from 'path';
import { docs } from './docs';

const out = path.resolve(__dirname, '../../../../data/demo-live/unilever');
(async () => {
  fs.mkdirSync(out, { recursive: true });
  await docs.incorporation(path.join(out, 'certificate-of-incorporation.pdf'), { name: 'Unilever PLC', no: '00041424', date: '21 Jun 1894', kind: 'public limited company' });
  await docs.bankLetter(path.join(out, 'bank-letter.pdf'), { bank: 'Northern Mercantile Bank plc', holder: 'Unilever PLC', account: '63820147', sort: '40-12-76' });
  console.log('written to', out, fs.readdirSync(out));
})();
