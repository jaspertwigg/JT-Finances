// How an invoice looks on paper: Paul's own invoice design, first made in Excel. This is the only file that decides it.
// Positions are in points from the top left of an A4 page, measured from that design.
import { Pdf, wrap } from './pdf.js';
import { fmt, showDate } from './core.js';

const INK = '#1f2a37', SOFT = '#5f6b7a', RULE = '#d5dae0';
const LEFT = 50.6, RIGHT = 543.8, TEXT = 52.4, EDGE = 541.9, MID = 356.7; // EDGE: where right-aligned text ends
const QTY = 353.3, PRICE = 442.3, DESC_WIDTH = 240;
const BODY = 9.36, STEP = 15.85, ROW = 25.08, LINE = 11.5;
const TABLE_END = 570.1, PAGE_END = 800;

// pay: the bank details, one per line. Returns the PDF file's bytes.
export function invoicePdf(inv, { pay = '' } = {}) {
  const pdf = new Pdf({ title: `Invoice ${inv.number}`, author: inv.from.name });
  const put = (s, x, y, o = {}) => pdf.text(s, x, y, { size: BODY, color: INK, ...o });
  const right = (s, x, y, o = {}) => put(s, x, y, { align: 'right', ...o });
  const heading = (s, y) => put(s, TEXT, y, { size: 8.4, bold: true, color: SOFT });
  const bar = (x, y, color = INK, height = 1.8) => pdf.rect(x, y, RIGHT - x, height, color);

  // Who it's from. The word is never "Tax invoice": only a business registered for GST may use that.
  const name = wrap(inv.from.name, 380, 18.6, true);
  name.forEach((l, i) => put(l, 53.8, 66.4 + i * 21, { size: 18.6, bold: true }));
  right(inv.void ? 'CANCELLED' : 'INVOICE', 540.6, 65.9, { size: 18.6, bold: true });
  let y = 86.4 + (name.length - 1) * 21;
  for (const line of [`ABN ${inv.from.abn}`, inv.from.address, inv.from.email, inv.from.phone].filter(Boolean)) for (const l of wrap(line, 470, BODY)) { put(l, TEXT, y); y += STEP; }
  const rule = Math.max(137.3, y - STEP + 4);
  bar(LEFT, rule);

  const top = rule + 27.6;
  heading('BILL TO', top);
  y = top + STEP;
  for (const l of wrap(inv.client.name, 285, BODY, true)) { put(l, TEXT, y, { bold: true }); y += STEP; }
  for (const line of [inv.client.contact, inv.client.abn && `ABN ${inv.client.abn}`, inv.client.address, inv.client.email].filter(Boolean)) for (const l of wrap(line, 285, BODY)) { put(l, TEXT, y); y += STEP; }
  let side = top;
  for (const [label, value] of [['Invoice number', inv.number], ['Invoice date', showDate(inv.date)], ['Due date', showDate(inv.due)], ['Your reference', inv.reference]]) {
    if (!value) continue;
    put(label, MID, side, { color: SOFT });
    for (const l of wrap(value, 110, BODY)) { right(l, EDGE, side); side += STEP; }
  }

  // The table, with ruled empty rows below the work, as in the original.
  const head = (at) => {
    pdf.rect(LEFT, at, RIGHT - LEFT, 20.5, INK);
    const o = { bold: true, color: '#ffffff' }, base = at + 13.7;
    put('Description', TEXT, base, o); right('Qty', QTY, base, o); right('Unit price', PRICE, base, o); right('Amount', EDGE, base, o);
    y = at + 20.9;
  };
  head(Math.max(248.2, y - STEP + 20, side - STEP + 20));
  const rows = (height) => { y += height; pdf.rect(LEFT, y - 0.85, RIGHT - LEFT, 0.85, RULE); };
  for (const item of inv.items) {
    let lines = wrap(item.desc, DESC_WIDTH, BODY), first = true;
    while (lines.length) {
      const fit = Math.floor((PAGE_END - y - 2) / LINE);
      if (fit < Math.min(2, lines.length) || y + ROW > PAGE_END) { pdf.page(); head(50); continue; }
      const now = lines.slice(0, fit); lines = lines.slice(fit);
      const height = Math.max(ROW, now.length * LINE + 2), base = y + height / 2 + 2.9;
      now.forEach((l, i) => put(l, TEXT, base + (i - (now.length - 1) / 2) * LINE));
      if (first) { right(String(item.qty), QTY, base); right(fmt(item.rate), PRICE, base); right(fmt(item.amount), EDGE, base); }
      first = false; rows(height);
    }
  }
  while (y + ROW <= TABLE_END + 1) rows(ROW);
  if (y > TABLE_END + 1) { pdf.page(); y = 40; } else y = TABLE_END;

  put('Subtotal', MID, y + 26.4, { color: SOFT }); right(fmt(inv.total), EDGE, y + 26.4);
  put('GST (not charged)', MID, y + 42.1, { color: SOFT }); right(fmt(0), EDGE, y + 42.1);
  bar(354.9, y + 45.8);
  put('Total due (AUD)', MID, y + 61.9, { size: 10.2, bold: true }); right(fmt(inv.total), 541.5, y + 62.8, { size: 12.1, bold: true });
  bar(354.9, y + 69);
  y += 96.5;

  const room = () => { if (y > PAGE_END) { pdf.page(); y = 60; } };
  if (pay.trim()) {
    heading('PAYMENT DETAILS', y); y += STEP;
    for (const line of [...pay.trim().split(/\r?\n/), `Payment reference: ${inv.number}`]) for (const l of wrap(line, 485, BODY)) { room(); put(l, TEXT, y); y += STEP; }
    y += 15.4;
  }
  if (y + 14 > PAGE_END) { pdf.page(); y = 60; }
  heading('NOTES', y); y += 13.9;
  for (const l of wrap(`Please pay by ${showDate(inv.due)}. No GST has been charged.${inv.notes ? `\n${inv.notes}` : ''}`, 485, BODY)) { room(); put(l, TEXT, y); y += 13; }
  return pdf.bytes();
}
