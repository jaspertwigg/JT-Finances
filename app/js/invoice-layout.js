// How an invoice looks on paper. This is the only file that decides it.
// STAND-IN: a plain layout until Paul's own design is matched. Don't release it as that design.
import { Pdf, A4, wrap } from './pdf.js';
import { fmt, showDate } from './core.js';

const L = 50, R = A4.w - 50, BOTTOM = A4.h - 60;
const COL = { qty: 375, rate: 455 }; // right-hand edges; the amount ends at R
const SOFT = '#555555';

// pay: how to pay, typed in when the PDF is made and not saved. Returns the PDF file's bytes.
export function invoicePdf(inv, { pay = '' } = {}) {
  const pdf = new Pdf({ title: `Invoice ${inv.number}`, author: inv.from.name });
  let y;
  const room = (need) => { if (y + need > BOTTOM) { pdf.page(); y = 60; return true; } return false; };
  const block = (text, x, width, opts = {}) => {
    const size = opts.size ?? 10;
    for (const l of wrap(text, width, size, opts.bold)) { room(size); pdf.text(l, x, y, { size, ...opts }); y += size * 1.4; }
  };

  // Not "Tax invoice": only a business registered for GST may use those words.
  pdf.text('Invoice', L, 72, { size: 24, bold: true });
  if (inv.void) pdf.text('CANCELLED', L, 92, { size: 11, bold: true });
  y = 60;
  for (const [i, line] of [inv.from.name, `ABN ${inv.from.abn}`, inv.from.address, inv.from.phone, inv.from.email].filter(Boolean).entries()) {
    for (const l of wrap(line, 230, 10, i === 0)) { pdf.text(l, R, y, { align: 'right', bold: i === 0 }); y += 14; }
  }
  const top = Math.max(y, 110) + 20;
  y = top;
  pdf.text('To', L, y, { color: SOFT }); y += 15;
  block(inv.client.name, L, 250, { bold: true });
  for (const line of [inv.client.contact, inv.client.address, inv.client.email, inv.client.abn && `ABN ${inv.client.abn}`].filter(Boolean)) block(line, L, 250);
  const left = y;
  y = top;
  for (const [name, value] of [['Invoice number', inv.number], ['Date', showDate(inv.date)], ['Due', showDate(inv.due)], ['Your reference', inv.reference]]) {
    if (!value) continue;
    pdf.text(name, 340, y, { color: SOFT });
    for (const l of wrap(value, 115, 10)) { pdf.text(l, R, y, { align: 'right' }); y += 15; }
  }
  y = Math.max(left, y) + 24;

  const head = () => {
    pdf.text('Description', L, y, { bold: true }); pdf.text('Quantity', COL.qty, y, { bold: true, align: 'right' });
    pdf.text('Price', COL.rate, y, { bold: true, align: 'right' }); pdf.text('Amount', R, y, { bold: true, align: 'right' });
    y += 7; pdf.line(L, y, R, y); y += 16;
  };
  head();
  for (const item of inv.items) {
    for (const [i, l] of wrap(item.desc, 260, 10).entries()) {
      if (room(20)) head();
      pdf.text(l, L, y);
      if (i === 0) { pdf.text(String(item.qty), COL.qty, y, { align: 'right' }); pdf.text(fmt(item.rate), COL.rate, y, { align: 'right' }); pdf.text(fmt(item.amount), R, y, { align: 'right' }); }
      y += 14;
    }
    y += 6;
  }
  room(50);
  pdf.line(L, y - 8, R, y - 8); y += 12;
  pdf.text('Total', COL.rate, y, { size: 13, bold: true, align: 'right' }); pdf.text(fmt(inv.total), R, y, { size: 13, bold: true, align: 'right' });
  y += 16; pdf.text('No GST has been charged.', R, y, { align: 'right', size: 9, color: SOFT });
  y += 30;
  for (const [name, text] of [['How to pay', pay.trim()], ['Notes', inv.notes]]) {
    if (!text) continue;
    room(30); pdf.text(name, L, y, { bold: true }); y += 15; block(text, L, R - L); y += 12;
  }
  return pdf.bytes();
}
