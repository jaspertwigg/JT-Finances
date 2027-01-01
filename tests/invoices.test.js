import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../app/js/ledger.js';
import * as V from '../app/js/invoices.js';
import * as I from '../app/js/importers.js';
import * as X from '../app/js/exporter.js';
import { encode, textWidth, wrap, unprintable } from '../app/js/pdf.js';
import { invoicePdf } from '../app/js/invoice-layout.js';

const ABN = '51 824 753 556'; // the ATO's published example
const form = (o = {}) => ({
  number: 'INV-009', date: '2026-12-01', due: '2026-12-15', biz: 'consulting', reference: '', notes: '', pay: 'BSB 000-000 account 12345678',
  client: { name: 'Example Pty Ltd', contact: '', address: '1 Test St\nPerth', email: '', abn: '' }, from: { name: 'Sam Example', abn: ABN, address: '', email: '', phone: '0400 000 000' },
  items: [{ desc: 'Advice', qty: '7.5', rate: '150' }, { desc: 'Travel', qty: '1', rate: '45.50' }, { desc: '', qty: '1', rate: '' }], ...o,
});
const make = (b, o) => { const r = V.readInvoice(b, form(o)); assert.equal(r.error, undefined); V.saveInvoice(b, r.invoice); return r.invoice; };

test('numbering carries on from the last invoice', () => {
  const b = L.newBook(); assert.equal(V.nextNumber(b), 'INV-001');
  make(b); assert.equal(V.nextNumber(b), 'INV-010');
  make(b, { number: 'INV-010' }); make(b, { number: '2026-099' }); assert.equal(V.nextNumber(b), '2026-100');
  make(b, { number: '2026-101' }); make(b, { number: '2026-100' }); assert.equal(V.nextNumber(b), '2026-102');
  assert.match(V.readInvoice(b, form({ number: 'inv-010' })).error, /already/);
});
test('sums', () => {
  const inv = make(L.newBook());
  assert.deepEqual([inv.items.map((i) => i.amount), inv.total], [[112500, 4550], 117050]);
  assert.equal(V.lineAmount(1.005, 10000), 10050); assert.equal(V.lineAmount(0.333, -1000), -333);
  for (const [q, v] of [['7.5', 7.5], ['0', null], ['-1', null], ['1e3', null], ['.25', 0.25], ['', null]]) assert.equal(V.parseQty(q), v);
});
test('ABN check', () => { assert.ok(V.abnOk(ABN)); assert.ok(!V.abnOk('51 824 753 557')); assert.ok(!V.abnOk('123 456 782')); });
test('mistakes are caught, and bank details are saved in one place only', () => {
  const b = L.newBook(), at = (o) => V.readInvoice(b, form(o)).at;
  assert.equal(at({ due: '2026-11-30' }), 'due'); assert.equal(at({ items: [] }), 'items.0.desc'); assert.equal(at({ items: [{ desc: 'x', qty: '1', rate: 'abc' }] }), 'items.0.rate');
  assert.equal(at({ notes: 'Pay 000-000 12345678' }), 'notes'); assert.equal(at({ from: { ...form().from, abn: '' } }), 'from.abn');
  const pay = form().pay, inv = V.readInvoice(b, form()).invoice; V.saveInvoice(b, inv, pay);
  assert.equal(b.settings.invoice.pay, pay); assert.ok(!JSON.stringify(b.invoices).includes('12345678')); assert.ok(!X.transactionsCsv(b, 2027).includes('12345678'));
  assert.equal(b.settings.abn, ABN); assert.equal(b.settings.invoice.days, 14);
});
test('an invoice made elsewhere can be added from a file', () => {
  const b = L.newBook(), file = (o = {}) => JSON.stringify({ kind: 'jt-finances-invoice', form: form({ number: 'X-0041' }), pay: 'BSB 000-000', total: 117050, pdf: btoa('%PDF-1.4 x'), ...o });
  const r = V.readInvoiceFile(b, file()); V.saveInvoice(b, r.invoice, r.pay);
  assert.deepEqual([V.nextNumber(b), b.settings.invoice.pay, r.pdf.length], ['X-0042', 'BSB 000-000', 10]);
  assert.throws(() => V.readInvoiceFile(b, file()), /already/);
  const e = L.newBook(); assert.throws(() => V.readInvoiceFile(e, file({ total: 1 })), /add up/); assert.throws(() => V.readInvoiceFile(e, 'x'), /not an invoice/); assert.throws(() => V.readInvoiceFile(e, file({ pdf: btoa('no') })), /damaged/);
});
test('an invoice is income only when paid', () => {
  const b = L.newBook(), inv = make(b), income = () => L.fyTotals(b, 'consulting', 2027).income;
  assert.equal(income(), 0); assert.equal(V.invoiceState(b, inv, '2026-12-15').status, 'unpaid'); assert.equal(V.invoiceState(b, inv, '2026-12-16').status, 'overdue');
  const a = L.newTransaction({ date: '2026-12-10', desc: 'EXAMPLE', amount: 100000, kind: 'income' }), c = L.newTransaction({ date: '2026-12-09', desc: 'EXAMPLE', amount: 117050, kind: 'income' });
  b.transactions.push(a, c, L.newTransaction({ date: '2026-12-09', amount: -5, desc: 'cost' }));
  assert.deepEqual(V.possiblePayments(b, inv).map((t) => t.id), [c.id, a.id]);
  V.linkPayment(b, inv, a.id);
  assert.deepEqual(V.invoiceState(b, inv, '2026-12-11'), { paid: 100000, owing: 17050, status: 'part' }); assert.equal(income(), 100000);
  V.addPayment(b, inv, '2026-12-20', 17050); assert.equal(V.invoiceState(b, inv).status, 'paid'); assert.equal(income(), 117050);
  assert.match(X.transactionsCsv(b, 2027), /INV-009/);
});
test('a typed-in payment joins the bank line and stays linked', () => {
  const b = L.newBook(), inv = make(b); V.addPayment(b, inv, '2026-12-10', inv.total);
  const f = I.readFile('Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial\n000000123456,11/12/2026,"DEPOSIT EXAMPLE",,1170.50,1.00,OTHER,\n');
  const r = I.runImport(b, f, I.planImport(b, f), 'x.csv', f.accounts);
  assert.deepEqual([r.added, r.joined, V.invoiceState(b, inv).status, L.fyTotals(b, null, 2027).income], [0, 1, 'paid', 117050]);
});
test('data from before invoices still opens', () => {
  const old = L.newBook(); delete old.invoices; delete old.settings.invoice;
  const b = L.openBook(old); assert.deepEqual([b.invoices, b.settings.invoice.days], [[], 14]);
});
test('PDF text', () => {
  assert.deepEqual(encode('A\u2019\u2212\u0107'), [65, 146, 45, 99]); assert.deepEqual(unprintable('ok? \u4f60\u00e9'), ['\u4f60']);
  assert.equal(textWidth('AB', 1000), 1334);
  assert.deepEqual(wrap('one two\nthree', 1e4, 10), ['one two', 'three']);
  for (const l of wrap('word '.repeat(60) + 'x'.repeat(200), 120, 10)) assert.ok(textWidth(l, 10) <= 120);
});
test('PDF file is well formed, over several pages', () => {
  const b = L.newBook(), inv = make(b, { items: Array.from({ length: 90 }, (_, i) => ({ desc: `Line ${i}`, qty: '1', rate: '1' })) });
  const s = new TextDecoder().decode(invoicePdf(inv, { pay: 'x' }));
  const start = Number(/startxref\n(\d+)/.exec(s)[1]); assert.equal(s.slice(start, start + 4), 'xref');
  s.slice(start).match(/\d{10} 00000 n/g).forEach((l, i) => assert.ok(s.slice(Number(l.slice(0, 10))).startsWith(`${i + 1} 0 obj`)));
  assert.ok(s.match(/\/Type \/Page /g).length > 1);
});
