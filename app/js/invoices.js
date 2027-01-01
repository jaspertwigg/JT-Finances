// Invoices: numbering, sums and which payment settled which invoice. No screen code in here.
import { parseMoney, maskNumbers, newId, today, daysBetween } from './core.js';
import { newTransaction } from './ledger.js';

/* An invoice:
   { id, number, biz, date, due,
     from:   { name, abn, address, email, phone }     kept as they were on the day
     client: { name, contact, address, email, abn },
     reference, items: [{ desc, qty, rate (cents), amount (cents) }], total (cents), notes,
     pdf: { path, name, type, size }    the copy kept in the data folder, exactly as it was sent
     earlier: true when it was made somewhere else, so its own PDF is always kept and never redrawn
     void: true when cancelled. The number stays used, so there are no unexplained gaps. }
   An invoice never counts as income. Income is the payment: a transaction with this invoice's id as invoiceId.
   Bank details are kept once, in settings.invoice.pay, and printed on every PDF. Paul chose this on purpose:
   it is the only place a full account number may be stored. Everywhere else they are still masked or refused. */

export const FIRST_NUMBER = 'INV-001';
const sameNumber = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

// One more than the newest invoice by date, keeping its style: INV-009 is followed by INV-010.
// By date, so that adding an old invoice later doesn't send the numbers backwards.
export function nextNumber(book) {
  let n = book.invoices.reduce((a, i) => (a && i.date < a.date ? a : i), null)?.number;
  if (!n) return FIRST_NUMBER;
  do {
    const m = /^(.*?)(\d+)(\D*)$/.exec(n);
    n = m ? m[1] + String(BigInt(m[2]) + 1n).padStart(m[2].length, '0') + m[3] : `${n}-2`;
  } while (book.invoices.some((i) => sameNumber(i.number, n)));
  return n;
}

// Hours or quantity, up to three decimal places. Returns null if it isn't a number above zero.
export function parseQty(text) {
  const s = String(text ?? '').trim();
  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const q = Math.round(Number(s) * 1000) / 1000;
  return q > 0 && q < 1e6 ? q : null;
}
export const lineAmount = (qty, rate) => Math.sign(rate) * Math.round((Math.round(qty * 1000) * Math.abs(rate)) / 1000) || 0;
export const invoiceTotal = (items) => items.reduce((a, i) => a + i.amount, 0);

export const abnDigits = (s) => String(s ?? '').replace(/\D/g, '');
export const showAbn = (s) => abnDigits(s).replace(/^(\d\d)(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');
// The ABN's own built-in check, which catches nearly all typing mistakes.
export function abnOk(s) {
  const d = abnDigits(s);
  if (d.length !== 11) return false;
  return [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19].reduce((a, w, i) => a + w * (Number(d[i]) - (i ? 0 : 1)), 0) % 89 === 0;
}

// Turns what was typed into an invoice, or says what needs fixing: { error, at } names the box.
export function readInvoice(book, form, old = null) {
  const bad = (at, error) => ({ at, error });
  const t = (s) => String(s ?? '').trim();
  const number = t(form.number);
  if (!number) return bad('number', 'Give the invoice a number.');
  if (book.invoices.some((i) => i.id !== old?.id && sameNumber(i.number, number))) return bad('number', `You already have an invoice numbered ${number}.`);
  if (!form.date) return bad('date', 'Choose the invoice date.');
  if (!form.due) return bad('due', 'Choose when it is due.');
  if (form.due < form.date) return bad('due', "The due date can't be before the invoice date.");
  if (!t(form.client.name)) return bad('client.name', 'Who is the invoice for?');
  if (t(form.client.abn) && !abnOk(form.client.abn)) return bad('client.abn', "That client ABN isn't right. Check its 11 digits, or leave it empty.");
  if (!t(form.from.name)) return bad('from.name', 'Add your name, as it should appear on the invoice.');
  if (!abnOk(form.from.abn)) return bad('from.abn', t(form.from.abn) ? "Your ABN isn't right. Check its 11 digits, and never use your tax file number." : 'Add your ABN. Without it, a client may have to hold back tax from your payment.');
  const items = [];
  for (const [n, line] of form.items.entries()) {
    if (!t(line.desc) && !t(line.rate)) continue;
    if (!t(line.desc)) return bad(`items.${n}.desc`, 'Say what this line is for.');
    const qty = parseQty(line.qty), rate = parseMoney(line.rate);
    if (qty === null) return bad(`items.${n}.qty`, 'The quantity needs to be a number, like 7.5.');
    if (rate === null || rate === 0) return bad(`items.${n}.rate`, 'Enter the price as a number, like 120 or 45.50.');
    items.push({ desc: t(line.desc), qty, rate, amount: lineAmount(qty, rate) });
  }
  if (!items.length) return bad('items.0.desc', 'Add at least one line of work.');
  const total = invoiceTotal(items);
  if (total <= 0) return bad('items.0.rate', 'The total needs to be more than zero.');
  // Bank details belong in the one How to pay box, not scattered through invoices.
  for (const [at, text] of [['notes', t(form.notes)], ...form.items.map((l, n) => [`items.${n}.desc`, t(l.desc)])]) {
    if (maskNumbers(text) !== text) return bad(at, 'This has a long number that looks like a bank account, card or tax file number. Put bank details under How to pay, or an order number under Their reference.');
  }
  const pick = (o, keys) => Object.fromEntries(keys.map((k) => [k, k === 'abn' ? showAbn(o[k]) : t(o[k])]));
  return { invoice: {
    id: old?.id ?? newId(), number, biz: form.biz, date: form.date, due: form.due,
    from: pick(form.from, ['name', 'abn', 'address', 'email', 'phone']), client: pick(form.client, ['name', 'contact', 'address', 'email', 'abn']),
    reference: t(form.reference), items, total, notes: t(form.notes), ...(old?.earlier ? { earlier: true } : {}),
  } };
}

// An earlier invoice only fills in your details when it is the first one here, since they may have changed since.
export function saveInvoice(book, invoice, pay = '') {
  const i = book.invoices.findIndex((x) => x.id === invoice.id);
  if (i < 0) book.invoices.push(invoice); else book.invoices[i] = invoice;
  const { name, abn, ...rest } = invoice.from;
  const set = book.settings;
  if (invoice.earlier) {
    if (book.invoices.length > 1) return;
    set.ownerName ||= name; set.abn ||= abn;
    for (const k of ['address', 'email', 'phone']) set.invoice[k] ||= rest[k];
    set.invoice.pay ||= pay.trim();
    return;
  }
  Object.assign(set, { ownerName: name, abn, invoice: { ...rest, days: daysBetween(invoice.date, invoice.due), pay: pay.trim() } });
}

/* An invoice made somewhere else, prepared as a file: { kind: 'jt-finances-invoice', form, pay, total (cents), pdf (base64) }.
   form holds what would have been typed in. Returns { invoice, pay, pdf (bytes) }, or throws if anything is wrong. */
export function readInvoiceFile(book, text) {
  let f;
  try { f = JSON.parse(text); } catch { /* handled below */ }
  if (f?.kind !== 'jt-finances-invoice') throw new Error('This is not an invoice file for this app.');
  const r = readInvoice(book, f.form);
  if (r.error) throw new Error(r.error);
  if (r.invoice.total !== f.total) throw new Error("The lines in this invoice file don't add up to its total, so it was not added.");
  const pdf = Uint8Array.from(atob(f.pdf), (c) => c.charCodeAt(0));
  if (new TextDecoder().decode(pdf.subarray(0, 5)) !== '%PDF-') throw new Error('The PDF inside this invoice file is damaged.');
  return { invoice: { ...r.invoice, earlier: true }, pay: f.pay ?? '', pdf };
}

// Everyone invoiced so far, with the details last used for each.
export function clients(book) {
  const m = new Map();
  for (const i of book.invoices) m.set(i.client.name.toLowerCase(), i.client);
  return [...m.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- getting paid ----------
export const paymentsFor = (book, id) => book.transactions.filter((t) => t.invoiceId === id);
export function invoiceState(book, inv, now = today()) {
  const paid = paymentsFor(book, inv.id).reduce((a, t) => a + t.amount, 0);
  const owing = inv.void ? 0 : Math.max(0, inv.total - paid);
  const status = inv.void ? 'void' : owing === 0 ? 'paid' : inv.due < now ? 'overdue' : paid > 0 ? 'part' : 'unpaid';
  return { paid, owing, status };
}
export function owedNow(book, now = today()) {
  const open = book.invoices.map((i) => ({ i, ...invoiceState(book, i, now) })).filter((x) => x.owing > 0);
  const late = open.filter((x) => x.status === 'overdue');
  const sum = (l) => l.reduce((a, x) => a + x.owing, 0);
  return { count: open.length, total: sum(open), lateCount: late.length, late: sum(late) };
}
// Money in that could be this invoice's payment: the exact amount first, then the newest.
export function possiblePayments(book, inv) {
  const { owing } = invoiceState(book, inv);
  const ok = (t) => t.amount > 0 && !t.invoiceId && t.source !== 'stripe' && !t.label?.ignore && (!t.label || t.kind === 'income') && daysBetween(inv.date, t.date) >= -31;
  return book.transactions.filter(ok).sort((a, b) => (b.amount === owing) - (a.amount === owing) || b.date.localeCompare(a.date));
}
export function linkPayment(book, inv, txId) {
  const t = book.transactions.find((x) => x.id === txId);
  t.invoiceId = inv.id;
  if (!t.label) Object.assign(t, { label: { shares: [{ biz: inv.biz, pct: 100 }] }, kind: 'income', auto: false });
}
// A payment typed in by hand. A later bank import offers to join it to the matching bank line.
export function addPayment(book, inv, date, amount) {
  book.transactions.push(newTransaction({ date, amount, kind: 'income', desc: maskNumbers(`Invoice ${inv.number}: ${inv.client.name}`), label: { shares: [{ biz: inv.biz, pct: 100 }] }, invoiceId: inv.id }));
}
