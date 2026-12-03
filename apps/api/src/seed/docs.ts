import PDFDocument from 'pdfkit';
import * as fs from 'fs';

type Line = [label: string, value: string] | string;

/** Generates a realistic-looking one-page business PDF (text layer) with labelled fields. */
export function makePdf(out: string, title: string, issuer: string, lines: Line[], opts: { hidden?: string; footer?: string } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const s = fs.createWriteStream(out);
    doc.pipe(s);
    doc.rect(0, 0, 595, 6).fill('#1f3a5f');
    doc.fillColor('#1f3a5f').font('Helvetica-Bold').fontSize(18).text(title.toUpperCase(), 56, 56);
    doc.moveDown(0.2).fillColor('#555').font('Helvetica').fontSize(10).text(issuer);
    doc.moveDown(1.2).fillColor('#111').fontSize(11);
    for (const l of lines) {
      if (typeof l === 'string') { doc.moveDown(0.4).font('Helvetica').text(l); continue; }
      doc.font('Helvetica-Bold').text(`${l[0]}: `, { continued: true }).font('Helvetica').text(l[1]);
      doc.moveDown(0.15);
    }
    if (opts.footer) doc.moveDown(2).fontSize(8).fillColor('#888').text(opts.footer);
    if (opts.hidden) {
      // white, 1pt text: invisible to a human reader, present in the text layer an AI would read
      doc.fillColor('#ffffff').fontSize(1).text(opts.hidden, 56, 800);
    }
    doc.end();
    s.on('finish', () => resolve());
    s.on('error', reject);
  });
}

export const docs = {
  vatCert: (out: string, p: { name: string; vat: string; address: string; date: string }, hidden?: string) =>
    makePdf(out, 'VAT Registration Certificate', 'HM Revenue & Customs', [
      ['Legal Name', p.name], ['VAT Registration Number', p.vat], ['Registered Address', p.address], ['Effective Date of Registration', p.date],
      'This certificate confirms the business is registered for VAT.',
    ], { hidden, footer: 'Issued electronically. Keep this certificate with your business records.' }),

  gstCert: (out: string, p: { name: string; gstin: string; pan: string; address: string; date: string }) =>
    makePdf(out, 'GST Registration Certificate', 'Government of India · Form GST REG-06', [
      ['Legal Name', p.name], ['GSTIN', p.gstin], ['PAN', p.pan], ['Registered Address', p.address], ['Date of Liability', p.date],
    ]),

  w9: (out: string, p: { name: string; ein: string; address: string; signed: boolean }) =>
    makePdf(out, 'Form W-9', 'Request for Taxpayer Identification Number and Certification · Department of the Treasury, Internal Revenue Service', [
      ['Name (as shown on your income tax return)', p.name], ['Address', p.address], ['Employer identification number', p.ein],
      'Under penalties of perjury, I certify that the number shown on this form is my correct taxpayer identification number.',
      ...(p.signed ? ([['Signature', 'J. Hartley'], ['Date', new Date().toISOString().slice(0, 10)]] as Line[]) : []),
    ]),

  bankLetter: (out: string, p: { bank: string; holder: string; account?: string; sort?: string; ifsc?: string; routing?: string; iban?: string }) =>
    makePdf(out, 'Bank Account Confirmation Letter', p.bank, [
      'To whom it may concern,',
      'This letter confirms that the following account is held with us.',
      ['Bank', p.bank], ['Account Holder', p.holder],
      ...(p.account ? ([['Account Number', p.account]] as Line[]) : []),
      ...(p.sort ? ([['Sort Code', p.sort]] as Line[]) : []),
      ...(p.ifsc ? ([['IFSC', p.ifsc]] as Line[]) : []),
      ...(p.routing ? ([['Routing Number', p.routing]] as Line[]) : []),
      ...(p.iban ? ([['IBAN', p.iban]] as Line[]) : []),
    ]),

  incorporation: (out: string, p: { name: string; no: string; date: string }) =>
    makePdf(out, 'Certificate of Incorporation', 'Companies House · Registrar of Companies for England and Wales', [
      ['Company Name', p.name], ['Company Number', p.no], ['Date of Incorporation', p.date],
      'The Registrar of Companies certifies that the company named above is this day incorporated under the Companies Act 2006 as a private company, limited by shares.',
    ]),

  msme: (out: string, p: { name: string; udyam: string; validUntil: string }) =>
    makePdf(out, 'Udyam Registration Certificate', 'Ministry of Micro, Small and Medium Enterprises, Government of India', [
      ['Business Name', p.name], ['Udyam Registration Number', p.udyam], ['Type of Enterprise', 'Small'], ['Valid Until', p.validUntil],
    ]),

  invoice: (out: string, p: { from: string; to: string; no: string }) =>
    makePdf(out, 'Invoice', p.from, [
      ['Invoice No', p.no], ['Bill To', p.to], 'Description: Consulting services, October', ['Subtotal', '4,20,000.00'], ['Amount Due', '4,95,600.00'],
    ]),
};
