const { jsPDF } = require('jspdf');
const path = require('path');

const doc = new jsPDF({ unit: 'pt', format: 'a4' });
const W = doc.internal.pageSize.getWidth(); // 595.28

// ---------- Letterhead ----------
doc.setFillColor(245, 158, 11); // amber-500
doc.rect(0, 0, W, 10, 'F');

doc.setTextColor(17, 17, 17);
doc.setFont('helvetica', 'bold');
doc.setFontSize(21);
doc.text('PEPPER TRIBE LTD', 48, 52);
doc.setTextColor(217, 119, 6);
doc.setFontSize(11);
doc.text('M A N I P O S', 49, 70);

doc.setFont('helvetica', 'normal');
doc.setFontSize(9.5);
doc.setTextColor(71, 85, 105);
const addrLines = ['Purple Tower, Shimo la Tewa Rd', 'Nairobi, Kenya', 'Tel: 0786 530 713', 'www.manipos.com'];
addrLines.forEach((line, i) => doc.text(line, W - 48, 42 + i * 14, { align: 'right' }));

doc.setDrawColor(245, 158, 11);
doc.setLineWidth(1.4);
doc.line(48, 92, W - 48, 92);

let y = 122;
doc.setTextColor(100, 116, 139);
doc.setFontSize(10);
doc.text(`Date: ${new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}`, W - 48, y, { align: 'right' });
y -= 6;
doc.setTextColor(17, 17, 17);
doc.setFont('helvetica', 'bold');
doc.setFontSize(11);
doc.text('KJ Meat Suppliers', 48, y);
doc.setFont('helvetica', 'normal');
doc.setFontSize(10);
doc.setTextColor(71, 85, 105);
doc.text('Attn: Parsaloi', 48, y + 15);
doc.text('parsaloisekento115@gmail.com', 48, y + 29);

y += 62;
doc.setTextColor(17, 17, 17);
doc.setFont('helvetica', 'bold');
doc.setFontSize(16);
doc.text('Trader Invoices — Packages & Payment Details', W / 2, y, { align: 'center' });
y += 22;
doc.setFont('helvetica', 'normal');
doc.setFontSize(10.5);
doc.setTextColor(51, 65, 85);
const intro = doc.splitTextToSize(
  'Thank you for using ManiPOS Trader Invoices. You have reached your free monthly limit of 10 documents. ' +
  'Choose a paid package below to continue creating invoices and receipts without interruption. ' +
  'Based on your current usage, we recommend the Trader Pro package.',
  W - 120
);
doc.text(intro, 60, y);
y += intro.length * 14 + 18;

// ---------- Packages table ----------
doc.setFillColor(17, 17, 17);
doc.rect(48, y, W - 96, 26, 'F');
doc.setTextColor(251, 191, 36);
doc.setFont('helvetica', 'bold');
doc.setFontSize(10);
doc.text('Package', 60, y + 17);
doc.text('Price (per month)', 190, y + 17);
doc.text('What you get', 330, y + 17);
y += 26;

const rows = [
  ['Free Starter', 'KES 0', 'Up to 10 invoices / receipts per month'],
  ['Trader Pro', 'KES 290', 'Up to 30 invoices + 30 receipts per month'],
  ['Unlimited', 'KES 700', 'Unlimited invoices & receipts per month'],
];
rows.forEach((row, idx) => {
  const h = 34;
  if (idx % 2 === 0) {
    doc.setFillColor(249, 250, 251);
    doc.rect(48, y, W - 96, h, 'F');
  }
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.6);
  doc.line(48, y + h, W - 48, y + h);
  doc.setTextColor(17, 17, 17);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(row[0], 60, y + 21);
  doc.setFont('helvetica', 'normal');
  doc.text(row[1], 190, y + 21);
  doc.text(row[2], 330, y + 21);
  y += h;
});
y += 26;

// ---------- Payment details box ----------
doc.setFillColor(255, 251, 235);
doc.setDrawColor(245, 158, 11);
doc.setLineWidth(1);
doc.roundedRect(48, y, W - 96, 128, 8, 8, 'FD');
doc.setTextColor(17, 17, 17);
doc.setFont('helvetica', 'bold');
doc.setFontSize(12);
doc.text('Payment Details — Pepper Tribe Ltd', 68, y + 24);
doc.setFont('helvetica', 'normal');
doc.setFontSize(11);
doc.setTextColor(51, 65, 85);
const details = [
  ['Bank Name:', 'Kingdom Bank'],
  ['Account Name:', 'Pepper Tribe Ltd'],
  ['Account Number:', '01300007469001'],
  ['Paybill Number:', '529901'],
  ['Account / Reference:', 'Your business name or email (e.g. KJ Meat Suppliers)'],
];
details.forEach((d, i) => {
  doc.setFont('helvetica', 'bold');
  doc.text(d[0], 68, y + 48 + i * 17);
  doc.setFont('helvetica', 'normal');
  doc.text(d[1], 230, y + 48 + i * 17);
});
y += 128 + 26;

// ---------- How to activate ----------
doc.setTextColor(17, 17, 17);
doc.setFont('helvetica', 'bold');
doc.setFontSize(12);
doc.text('How to activate your package', 48, y);
y += 18;
doc.setFont('helvetica', 'normal');
doc.setFontSize(10.5);
doc.setTextColor(51, 65, 85);
const steps = [
  '1.  Pay the package amount (e.g. KES 290 for Trader Pro) via Paybill 529901 or direct bank transfer using the account details above.',
  '2.  Send your payment confirmation screenshot via WhatsApp to 0786 530 713, including your business name and the package you chose.',
  '3.  Your plan is activated the same day (within 1 business hour) — invoices and receipts continue immediately, no new login needed.',
];
steps.forEach((s) => {
  const lines = doc.splitTextToSize(s, W - 120);
  doc.text(lines, 60, y);
  y += lines.length * 14 + 4;
});
y += 14;
const note = doc.splitTextToSize(
  'Prices are per month, payable in advance. Annual plans and multi-branch rates are available on request. ' +
  'Thank you for growing with ManiPOS — we look forward to serving KJ Meat Suppliers.',
  W - 120
);
doc.text(note, 60, y);
y += note.length * 14 + 26;

doc.setTextColor(17, 17, 17);
doc.setFont('helvetica', 'normal');
doc.setFontSize(10.5);
doc.text('Kind regards,', 48, y);
y += 16;
doc.setFont('helvetica', 'bold');
doc.text('Mike', 48, y);
doc.setFont('helvetica', 'normal');
doc.setTextColor(71, 85, 105);
doc.text('ManiPOS · Pepper Tribe Ltd · 0786 530 713', 48, y + 15);

// ---------- Footer ----------
doc.setFillColor(17, 17, 17);
doc.rect(0, 800, W, 42, 'F');
doc.setTextColor(255, 255, 255);
doc.setFontSize(8.5);
doc.text('Pepper Tribe Ltd  ·  Purple Tower, Shimo la Tewa Rd, Nairobi  ·  Tel: 0786 530 713  ·  www.manipos.com', W / 2, 818, { align: 'center' });
doc.setTextColor(251, 191, 36);
doc.text('ManiPOS Trader Invoices', W / 2, 831, { align: 'center' });

const out = path.resolve(__dirname, '..', 'scratch', 'parsaloi-trader-invoices-packages.pdf');
doc.save(out);
console.log('written:', out);
