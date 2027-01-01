// Works out an invoice's details from the text in its PDF. Built for Paul's own design (invoice-layout.js and the
// Excel version before it). Other designs may fill in only part of the form, which is why it is always checked by a person.
import { parseDate, parseMoney } from './core.js';
import { abnDigits, abnOk } from './invoices.js';
import { readPdfText } from './pdf-read.js';

const EMAIL = /[^\s@]+@[^\s@]+\.[^\s@]+/, PHONE = /^(ph(one)?|mob(ile)?|tel)?[:.\s]*\+?[\d\s()-]{8,16}$/i;
const abnIn = (s) => { const d = abnDigits(s); return d.length === 11 && /^(abn)?[:\s\d]+$/i.test(s) && abnOk(d) ? d : ''; };
const same = (a, b) => a.page === b.page && Math.abs(a.y - b.y) < 2;

/* Returns { form, pay, total }: form is what readInvoice takes, with '' for anything not found. total is null if not found.
   found is false when the PDF gave nothing useful, such as a scan. */
export async function readInvoicePdf(bytes) {
  let text = [];
  try { text = await readPdfText(bytes); } catch { /* locked or unusual: the form is filled in by hand */ }
  return fromText(text);
}

export function fromText(text) {
  const at = (re, from = 0) => text.findIndex((t, i) => i >= from && re.test(t.text));
  // The value beside a label, or in the same piece of text after it.
  const beside = (re) => {
    const i = at(re); if (i < 0) return '';
    const rest = text[i].text.replace(re, '').replace(/^[:#.\s]+/, '');
    return rest || text.find((t) => same(t, text[i]) && t.x > text[i].x)?.text || '';
  };
  const date = (s) => parseDate(s) ?? '';
  const form = {
    number: beside(/^invoice (number|no\b\.?|#)/i), date: date(beside(/^(invoice date|date of issue|date)\b/i)), due: date(beside(/^(due date|payment due|due)\b/i)),
    reference: beside(/^(your reference|their reference|purchase order|po number)\b/i), notes: '',
    from: { name: '', abn: '', address: '', email: '', phone: '' }, client: { name: '', contact: '', address: '', email: '', abn: '' }, items: [],
  };
  const billTo = at(/^(bill(ed)? to|invoice to|to)\b:?$/i), table = at(/^description$/i);
  const end = (i) => (i < 0 ? text.length : i);
  const left = text.filter((t) => t.x < 300);

  // Your own details: everything on the left above "Bill to".
  const mine = billTo < 0 ? [] : left.filter((t) => text.indexOf(t) < billTo && !/^(tax )?invoice$/i.test(t.text));
  // Your client's: everything on the left between there and the table.
  const theirs = billTo < 0 ? [] : left.filter((t) => text.indexOf(t) > billTo && text.indexOf(t) < end(table));
  const split = (lines, who) => {
    const [name, ...rest] = lines.map((t) => t.text); who.name = name ?? '';
    let plain = [];
    for (const l of rest) {
      if (!who.abn && abnIn(l)) { who.abn = abnIn(l); if ('contact' in who && plain.length) { who.contact = plain.join(', '); plain = []; } }
      else if (!who.email && EMAIL.test(l)) who.email = EMAIL.exec(l)[0];
      else if ('phone' in who && !who.phone && PHONE.test(l)) who.phone = l;
      else plain.push(l);
    }
    who.address = plain.join('\n');
  };
  split(mine, form.from); split(theirs, form.client);

  // The table: a line of work is any row with an amount at the right. Its description can wrap above and below it.
  const totals = at(/^(subtotal|sub-total|total)\b/i, Math.max(0, table));
  if (table >= 0) {
    const body = text.slice(table + 1, end(totals)).filter((t) => !same(t, text[table]) && !/^(description|qty|quantity|unit price|price|amount)$/i.test(t.text));
    const rows = [];
    for (const t of body) {
      if (t.x < 300 || rows.some((r) => same(r.t, t))) continue;
      const nums = body.filter((b) => same(b, t) && b.x >= 300).sort((a, b) => a.x - b.x).map((b) => b.text);
      if (nums.length && parseMoney(nums.at(-1)) !== null) rows.push({ t, nums, desc: [] });
    }
    for (const d of body.filter((t) => t.x < 300)) rows.filter((r) => r.t.page === d.page).sort((a, b) => Math.abs(a.t.y - d.y) - Math.abs(b.t.y - d.y))[0]?.desc.push(d.text);
    form.items = rows.map(({ nums, desc }) => {
      const money = (s) => { const c = parseMoney(s); return c === null ? '' : (c / 100).toFixed(2); };
      return { desc: desc.join(' '), qty: nums.length >= 3 ? nums.at(-3).replace(/,/g, '') : '1', rate: money(nums.length >= 2 ? nums.at(-2) : nums[0]) };
    });
  }
  const due = text.findLast((t) => /^total\b/i.test(t.text));
  const total = due ? parseMoney(text.find((t) => same(t, due) && t.x > due.x)?.text ?? '') : null;

  const payAt = at(/^(payment details|how to pay)\b:?$/i), notesAt = at(/^notes\b:?$/i);
  const pay = payAt < 0 ? '' : text.slice(payAt + 1, notesAt > payAt ? notesAt : text.length).map((t) => t.text).filter((l) => !/^payment reference:/i.test(l)).join('\n');
  if (notesAt >= 0) form.notes = text.slice(notesAt + 1).map((t) => t.text).join('\n').replace(/^Please pay by [^.]*\. No GST has been charged\.\s*/, '').trim();
  return { form, pay, total, found: !!(form.number || form.items.length) };
}
