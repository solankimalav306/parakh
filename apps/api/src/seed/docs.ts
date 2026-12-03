import PDFDocument from 'pdfkit';
import * as fs from 'fs';

type Line = [label: string, value: string] | string;

/** Generates a credible-looking one-page business PDF (text layer) with labelled fields, clearly marked as a sample. */
export function makePdf(out: string, title: string, issuer: string, lines: Line[], opts: { hidden?: string; footer?: string; signatory?: string } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 56 });
    const s = fs.createWriteStream(out);
    doc.pipe(s);
    const ref = 'REF ' + require('crypto').createHash('sha1').update(title + issuer + JSON.stringify(lines)).digest('hex').slice(0, 10).toUpperCase();
    // faint diagonal watermark and page frame
    doc.save().rotate(-35, { origin: [300, 420] }).fillColor('#eeeeee').font('Helvetica-Bold').fontSize(64).text('SAMPLE', 150, 380, { lineBreak: false }).restore();
    doc.rect(30, 30, 535, 782).lineWidth(0.6).strokeColor('#b8a06a').stroke();
    // letterhead
    doc.rect(30, 30, 535, 64).fill('#1f3a5f');
    doc.fillColor('#e8d9a8').font('Helvetica-Bold').fontSize(13).text(issuer.split(' · ')[0].toUpperCase(), 56, 52, { width: 480 });
    if (issuer.includes(' · ')) doc.fillColor('#c9d3e3').font('Helvetica').fontSize(8.5).text(issuer.split(' · ').slice(1).join(' · '), 56, 70, { width: 480 });
    doc.fillColor('#1f3a5f').font('Helvetica-Bold').fontSize(19).text(title.toUpperCase(), 56, 122, { width: 480 });
    doc.moveTo(56, 150).lineTo(539, 150).lineWidth(1.2).strokeColor('#b8a06a').stroke();
    doc.fillColor('#666').font('Helvetica').fontSize(8.5).text(`${ref}   ·   Issued ${new Date().toISOString().slice(0, 10)}`, 56, 158);
    doc.fillColor('#111').fontSize(11).text('', 56, 190);
    for (const l of lines) {
      if (typeof l === 'string') { doc.moveDown(0.5).font('Helvetica').fillColor('#222').text(l, { width: 480, lineGap: 2 }); continue; }
      doc.font('Helvetica-Bold').fillColor('#333').text(`${l[0]}: `, { continued: true }).font('Helvetica').fillColor('#111').text(l[1]);
      doc.moveDown(0.25);
    }
    if (opts.signatory !== undefined) {
      doc.moveDown(2.2).font('Helvetica-Oblique').fontSize(16).fillColor('#1f3a5f').text(opts.signatory || 'Authorised signatory', 56);
      doc.moveTo(56, doc.y + 2).lineTo(230, doc.y + 2).lineWidth(0.6).strokeColor('#888').stroke();
      doc.moveDown(0.4).font('Helvetica').fontSize(8.5).fillColor('#666').text('Authorised signatory');
    }
    // round office stamp
    doc.save().translate(450, 640).rotate(-12).circle(0, 0, 46).lineWidth(1.4).strokeColor('#8a1f2f').stroke().circle(0, 0, 40).lineWidth(0.6).stroke()
      .fillColor('#8a1f2f').font('Helvetica-Bold').fontSize(7).text('OFFICIAL RECORD', -38, -10, { width: 76, align: 'center', lineBreak: false }).fontSize(6.5).text('SAMPLE', -38, 6, { width: 76, align: 'center', lineBreak: false }).restore();
    doc.font('Helvetica').fontSize(7.5).fillColor('#999').text(opts.footer ? opts.footer + '  ' : '', 56, 770, { width: 480, continued: true }).text('Sample document generated for software testing. Not issued by any authority.', { width: 480 });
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
      'This confirmation is provided at the request of the account holder and is valid for 90 days.',
    ], { signatory: 'M. Whitfield' }),

  incorporation: (out: string, p: { name: string; no: string; date: string; kind?: string }) =>
    makePdf(out, 'Certificate of Incorporation', 'Companies House · Registrar of Companies for England and Wales', [
      ['Company Name', p.name], ['Company Number', p.no], ['Date of Incorporation', p.date],
      'The Registrar of Companies certifies that the company named above is this day incorporated under the Companies Act 2006 as a ' + (p.kind ?? 'private company, limited by shares') + '.',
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
