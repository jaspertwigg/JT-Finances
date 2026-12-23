import test from 'node:test';
import assert from 'node:assert/strict';
import * as c from '../app/js/core.js';
import * as L from '../app/js/ledger.js';
import * as I from '../app/js/importers.js';
import * as X from '../app/js/exporter.js';

const W = 'Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial\n';
const load = (book, text, opts = {}) => {
  const f = I.readFile(text); const plan = I.planImport(book, f);
  opts.tweak?.(plan);
  return { f, plan, res: I.runImport(book, f, plan, 'x.csv', opts.accounts ?? f.accounts) };
};
const add = (book, o) => { const t = L.newTransaction(o); book.transactions.push(t); return t; };
const to = (biz) => ({ shares: [{ biz, pct: 100 }] });

test('money', () => {
  for (const [a, b] of [['1,234.50', 123450], ['-$5', -500], ['(12.30)', -1230], ['.5', 50], ['1.005', 101], ['', null], ['abc', null], ['1,23', null], ['0.07', 7], ['12.', 1200]]) assert.equal(c.parseMoney(a), b, a);
});
test('dates and financial years', () => {
  assert.equal(c.parseDate('05/12/2026'), '2026-12-05');
  assert.equal(c.parseDate('29-11-22'), '2022-11-29');
  assert.equal(c.parseDate('20250101'), '2025-01-01');
  assert.equal(c.parseDate('31/02/2026'), null);
  assert.equal(c.parseDate('5 Jan 2026'), '2026-01-05');
  assert.equal(c.fyOf('2026-06-30'), 2026); assert.equal(c.fyOf('2026-07-01'), 2027);
  assert.equal(c.utcToPerthDate('2026-06-30 16:30'), '2026-07-01');
  assert.equal(c.utcToPerthDate('2026-06-30 15:59:00'), '2026-06-30');
  assert.equal(c.addMonths('2026-02', -11), '2025-03'); assert.equal(c.addMonths('2026-12', 1), '2027-01');
});
test('csv round trip and formula safety', () => {
  assert.deepEqual(c.parseCsv('\uFEFFa,"b ""q"", c"\r\n1,"two\nlines"\r\n'), [['a', 'b "q", c'], ['1', 'two\nlines']]);
  assert.match(c.toCsv([['=1+1', -5, '-3.20', 'a,b']]), /'=1\+1,-5,-3.20,"a,b"/);
});
test('long numbers are masked', () => {
  for (const s of ['to 032-000 123456', '4111 1111 1111 1111', 'acct 032000123456', 'TFN 123 456 782']) assert.doesNotMatch(c.maskNumbers(s), /\d{4}/, s);
  assert.equal(c.maskNumbers('WITHDRAWAL ONLINE 1158768'), 'WITHDRAWAL ONLINE 1158768');
});
test('payee matching ignores receipt numbers', () => {
  assert.equal(c.payeeKey('WITHDRAWAL ONLINE 1158768 BPAY OFFICE CO'), c.payeeKey('WITHDRAWAL ONLINE 2298111 BPAY OFFICE CO'));
});
test('splits always add up', () => {
  for (const amt of [-1001, 999, 1, -7]) {
    const p = L.allocate(amt, [{ biz: 'a', pct: 33.33 }, { biz: 'b', pct: 33.33 }, { biz: 'c', pct: 33.34 }]);
    assert.equal(p.reduce((a, x) => a + x.amount, 0), amt);
  }
  assert.deepEqual(L.allocate(-10000, [{ biz: 'a', pct: 60 }, { biz: 'b', pct: 20 }]).map((x) => x.amount), [-6000, -2000]);
  assert.ok(L.checkShares([{ biz: 'a', pct: 70 }, { biz: 'b', pct: 40 }])); assert.equal(L.checkShares([{ biz: 'a', pct: 70 }]), null);
});
test('totals keep businesses apart, handle refunds, ignore non-business', () => {
  const b = L.newBook();
  add(b, { date: '2026-08-01', amount: 100000, kind: 'income', label: to('consulting') });
  add(b, { date: '2026-08-02', amount: -5000, kind: 'income', label: to('consulting') });
  add(b, { date: '2026-08-03', amount: -10000, label: { shares: [{ biz: 'consulting', pct: 50 }, { biz: 'jt-woodward', pct: 30 }] } });
  add(b, { date: '2026-08-04', amount: 1000, kind: 'expense', label: to('jt-woodward') });
  add(b, { date: '2026-08-05', amount: 999999, kind: 'income', label: { ignore: true } });
  add(b, { date: '2026-06-30', amount: 777, kind: 'income', label: to('consulting') });
  const a = L.fyTotals(b, 'consulting', 2027), j = L.fyTotals(b, 'jt-woodward', 2027), all = L.fyTotals(b, null, 2027);
  assert.deepEqual([a.income, a.costs, a.profit], [95000, 5000, 90000]);
  assert.deepEqual([j.income, j.costs, j.profit], [0, 2000, -2000]);
  assert.equal(all.profit, a.profit + j.profit);
});
test('tax: a loss in one business does not reduce the other', () => {
  const b = L.newBook(); b.settings.taxRates = { 2027: 30 };
  add(b, { date: '2026-08-01', amount: 100000, kind: 'income', label: to('consulting') });
  add(b, { date: '2026-08-03', amount: -50000, label: to('jt-woodward') });
  b.setAside.push({ id: 'x', date: '2026-08-05', amount: 10000 });
  const p = L.taxPosition(b, 2027);
  assert.deepEqual([p.target, p.saved, p.gap], [30000, 10000, 20000]);
  assert.equal(L.taxRate(b, 2028), 30); assert.equal(L.taxRate(L.newBook(), 2027), null);
});
test('GST uses a rolling 12 months across financial years', () => {
  const b = L.newBook();
  add(b, { date: '2025-12-31', amount: 5000000, kind: 'income', label: to('consulting') });
  add(b, { date: '2026-01-01', amount: 4000000, kind: 'income', label: to('consulting') });
  add(b, { date: '2026-12-01', amount: 3500000, kind: 'income', label: to('jt-woodward') });
  add(b, { date: '2026-12-02', amount: -900000, label: to('jt-woodward') });
  const g = L.gstPosition(b, '2026-12-23');
  assert.equal(g.turnover, 7500000); assert.equal(g.level, 'over');
  assert.equal(L.gstPosition(b, '2027-01-05').turnover, 3500000);
});
test('overlapping Westpac statements do not double up; true repeats survive', () => {
  const b = L.newBook();
  const coffee = '032000123456,02/11/2026,CAFE PERTH,4.50,,10.00,PAYMENT,\n';
  load(b, W + coffee + coffee + '032000123456,03/11/2026,"ACME PTY LTD, INV 7",,1100.00,1110.00,DEP,\n');
  assert.equal(b.transactions.length, 3);
  const { res } = load(b, W + '032000123456,04/11/2026,NEW THING,9.00,,1.00,PAYMENT,\n' + coffee.replace('10.00', '99.00') + coffee + coffee + '032000123456,03/11/2026,"ACME PTY LTD, INV 7",,1100.00,1110.00,DEP,\n');
  assert.equal(res.added, 2); assert.equal(b.transactions.length, 5);
  assert.doesNotMatch(JSON.stringify(b), /032000123456/);
  assert.equal(b.transactions[2].amount, 110000);
});
test('bad rows are reported, not dropped silently', () => {
  const f = I.readFile(W + '1,not-a-date,x,1.00,,,,\n1,02/11/2026,y,abc,,,,\n1,02/11/2026,z,1.00,,,,\n');
  assert.equal(f.items.length, 1); assert.deepEqual(f.problems.map((p) => p.row), [2, 3]);
});
test('labels are remembered for repeat payees', () => {
  const b = L.newBook();
  load(b, W + '1,02/11/2026,DEBIT CARD PURCHASE LEATHER CO 123,50.00,,,,\n1,03/11/2026,DEBIT CARD PURCHASE LEATHER CO 456,60.00,,,,\n');
  const also = L.labelTransaction(b, b.transactions[0].id, { label: to('jt-woodward'), category: 'Materials & stock' }, true);
  assert.equal(also.length, 1); assert.equal(b.transactions[1].category, 'Materials & stock');
  load(b, W + '1,04/11/2026,DEBIT CARD PURCHASE LEATHER CO 789,70.00,,,,\n1,05/11/2026,LEATHER CO,,20.00,,,\n');
  assert.equal(b.transactions[2].auto, true); assert.equal(b.transactions[3].label, null);
});
test('a typed-in expense joins its bank line, and undo separates them', () => {
  const b = L.newBook();
  add(b, { date: '2026-11-01', desc: 'Hide', amount: -8000, label: to('jt-woodward') });
  const line = W + '1,03/11/2026,LEATHER CO,80.00,,,,\n';
  const { res } = load(b, line);
  assert.deepEqual([res.added, res.joined, b.transactions.length], [0, 1, 1]);
  assert.equal(load(b, line).plan[0].status, 'dup');
  I.undoImport(b, res.importId);
  assert.equal(b.transactions.length, 1); assert.equal(b.transactions[0].key, undefined);
});
const S = 'balance_transaction_id,created,available_on,currency,gross,fee,net,reporting_category,description,automatic_payout_id,automatic_payout_effective_at\n';
test('Stripe: sales gross, fees as costs, payouts not counted twice', () => {
  const b = L.newBook();
  const csv = S + 'txn_1,2026-11-01 10:00:00,2026-11-03,aud,200.00,3.70,196.30,charge,Belt,po_1,2026-11-05 00:00:00\n' +
    'txn_2,2026-11-02 10:00:00,2026-11-03,aud,-50.00,0.00,-50.00,refund,Refund for belt,po_1,2026-11-05 00:00:00\n' +
    'txn_9,2026-11-02 10:00:00,2026-11-03,usd,50.00,0.00,50.00,charge,x,,\n';
  load(b, W + '1,06/11/2026,DEPOSIT STRIPE PAYMENTS,,146.30,,,\n');
  assert.equal(L.unmatchedStripeDeposits(b).length, 1);
  const { f } = load(b, csv);
  assert.equal(f.problems.length, 1);
  assert.equal(L.unmatchedStripeDeposits(b).length, 0);
  const t = L.fyTotals(b, 'jt-woodward', 2027);
  assert.deepEqual([t.income, t.costs], [15000, 370]);
  assert.equal(load(b, csv).res.added, 0);
});
test('Stripe older layout with UTC times', () => {
  const f = I.readFile('id,Type,Source,Amount,Fee,Net,Currency,Created (UTC),Available On (UTC),Description\ntxn_1,charge,ch_1,100.00,2.00,98.00,aud,2026-06-30 20:00,2026-07-02 00:00,Bag\ntxn_2,payout,po_1,-98.00,0.00,-98.00,aud,2026-07-03 00:00,2026-07-04 00:00,STRIPE PAYOUT\n');
  assert.equal(f.items[0].date, '2026-07-01'); assert.equal(f.items.length, 3);
});
test('wrong files are refused with advice', () => {
  assert.throws(() => I.readFile('a,b\n1,2'), /recognise/);
  assert.throws(() => I.readFile('id,Created date (UTC),Amount,Fee,Status\nch_1,2026-01-01,1,1,Paid'), /Itemized/);
});
test('accounts not chosen are left out', () => {
  const b = L.newBook();
  const { res } = load(b, W + '032000111111,02/11/2026,a,1.00,,,,\n032000222222,02/11/2026,b,1.00,,,,\n', { accounts: ['111'] });
  assert.equal(res.added, 1);
});
test('exports', () => {
  const b = L.newBook();
  add(b, { date: '2026-08-01', desc: '=bad', amount: 10000, kind: 'income', label: to('consulting') });
  add(b, { date: '2026-08-01', desc: 'phone', amount: -10000, label: { shares: [{ biz: 'consulting', pct: 50 }] } });
  add(b, { date: '2026-08-01', desc: 'huh', amount: -100 });
  const rows = c.parseCsv(X.transactionsCsv(b, 2027));
  assert.equal(rows.length, 4); assert.equal(rows[1][1], "'=bad"); assert.deepEqual(rows[2].slice(4, 8), ['-100', '-50', '0', '-50']); assert.equal(rows[3][2], 'NOT LABELLED');
  assert.match(X.summaryCsv(b, 2027), /WARNING: 1/);
});
