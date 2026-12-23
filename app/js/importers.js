// Turns Westpac and Stripe CSV text into transactions, and works out which are new.
import { parseCsv, parseMoney, parseDate, utcToPerthDate, maskNumbers, daysBetween, newId, today } from './core.js';
import { newTransaction, recall, applyRule } from './ledger.js';

const norm = (h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export function readFile(text) {
  const rows = parseCsv(text);
  const at = rows.slice(0, 10).findIndex((r) => {
    const h = r.map(norm);
    return (h.includes('date') && h.includes('narrative')) || h.includes('balance_transaction_id') || (h.includes('id') && h.some((x) => x.startsWith('created') || x.startsWith('arrival_date')));
  });
  if (at < 0) throw new Error("I don't recognise this file. It needs to be a CSV from Westpac's Export page or Stripe's Balance or Payout reconciliation report.");
  const head = rows[at].map(norm);
  const body = rows.slice(at + 1).map((r, i) => {
    const o = { _row: at + i + 2 };
    head.forEach((h, c) => { o[h] = (r[c] ?? '').trim(); });
    return o;
  });
  return head.includes('narrative') ? readWestpac(head, body) : readStripe(head, body);
}

function readWestpac(head, body) {
  if (!head.includes('debit_amount') && !head.includes('credit_amount') && !head.includes('amount')) {
    throw new Error('This Westpac file has no amount columns. Export it again and choose the CSV format.');
  }
  // Australian day/month order, unless the file can only make sense as month/day.
  const dates = body.map((r) => r.date);
  const order = dates.every((d) => parseDate(d)) || !dates.every((d) => parseDate(d, 'mdy')) ? 'dmy' : 'mdy';
  const items = [], problems = [];
  for (const r of body) {
    const date = parseDate(r.date, order);
    const debit = r.debit_amount ? parseMoney(r.debit_amount) : 0;
    const credit = r.credit_amount ? parseMoney(r.credit_amount) : 0;
    const single = r.amount ? parseMoney(r.amount) : 0;
    if (!date || debit === null || credit === null || single === null) {
      problems.push({ row: r._row, why: !date ? `the date "${r.date}" doesn't make sense` : "the amount doesn't make sense" });
      continue;
    }
    const amount = credit - Math.abs(debit) + single;
    if (!amount) { problems.push({ row: r._row, why: 'it has no amount' }); continue; }
    const acct = (r.bank_account || '').replace(/\D/g, '').slice(-3) || '?';
    const desc = maskNumbers((r.narrative || 'No description').replace(/\s+/g, ' '));
    items.push(newTransaction({
      date, desc, amount, kind: amount > 0 ? 'income' : 'expense', source: 'westpac', acct,
      key: ['w', acct, date, amount, desc.toLowerCase()].join('|'),
    }));
  }
  return { type: 'westpac', name: 'Westpac statement', items, problems, accounts: [...new Set(items.map((i) => i.acct))] };
}

const SALE = new Set(['charge', 'payment']);
const SALE_CHANGE = new Set(['refund', 'payment_refund', 'refund_failure', 'payment_refund_failure', 'payment_failure_refund', 'dispute', 'dispute_reversal', 'partial_capture_reversal', 'charge_failure']);
const FEE = new Set(['fee', 'stripe_fee', 'network_cost', 'tax_fee', 'stripe_fx_fee']);
const PAYOUT = new Set(['payout', 'payout_reversal', 'payout_cancel', 'payout_failure']);
const RESERVE = new Set(['risk_reserved_funds', 'reserved_funds', 'connect_reserved_funds', 'reserve_transaction', 'payment_network_reserve_hold', 'payment_network_reserve_release', 'reserve_hold', 'reserve_release']);

function readStripe(head, body) {
  const idCol = head.includes('balance_transaction_id') ? 'balance_transaction_id' : 'id';
  const typeCol = ['reporting_category', 'type'].find((c) => head.includes(c));
  const grossCol = ['gross', 'amount'].find((c) => head.includes(c));
  const sample = body.find((r) => r[idCol])?.[idCol] ?? '';
  if (!typeCol || !grossCol || !head.includes('fee') || (body.length && !/^txn_/.test(sample))) {
    throw new Error("This Stripe file doesn't show each sale and its fee. In Stripe go to Reports, open Balance (or Payout reconciliation), and download the Itemized CSV.");
  }
  const localCol = head.includes('created') ? 'created' : null;
  const utcCol = head.find((h) => /^created.*utc$/.test(h));
  if (!localCol && !utcCol) throw new Error('This Stripe file has no "created" column. Download it again with the default columns.');
  const items = [], problems = [];
  for (const r of body) {
    const id = r[idCol];
    const date = localCol && r[localCol] ? parseDate(r[localCol]) : utcToPerthDate(r[utcCol]);
    const gross = parseMoney(r[grossCol]);
    const fee = r.fee ? parseMoney(r.fee) : 0;
    const cur = (r.currency || 'aud').toLowerCase();
    if (!id || !date || gross === null || fee === null) { problems.push({ row: r._row, why: 'the id, date or amount is missing' }); continue; }
    if (cur !== 'aud') { problems.push({ row: r._row, why: `it is in ${cur.toUpperCase()}, not Australian dollars. Add it by hand` }); continue; }
    const type = norm(r[typeCol]);
    const text = maskNumbers(r.description || '');
    const base = {
      date, source: 'stripe', payoutId: r.automatic_payout_id || undefined,
      payoutDate: parseDate(r.automatic_payout_effective_at) || undefined,
    };
    const add = (more) => items.push(newTransaction({ ...base, ...more }));
    if (gross) {
      const kind = gross > 0 ? 'income' : 'expense';
      if (SALE.has(type)) add({ key: 's|' + id, desc: `Stripe sale${text ? ': ' + text : ''}`, amount: gross, kind: 'income', stripeRole: 'biz' });
      else if (SALE_CHANGE.has(type)) add({ key: 's|' + id, desc: `Stripe ${type.replace(/_/g, ' ')}${text ? ': ' + text : ''}`, amount: gross, kind: 'income', stripeRole: 'biz' });
      else if (FEE.has(type)) add({ key: 's|' + id, desc: `Stripe fee${text ? ': ' + text : ''}`, amount: gross, kind: 'expense', category: 'Bank & payment fees', stripeRole: 'biz' });
      else if (PAYOUT.has(type)) add({ key: 's|' + id, desc: 'Stripe payout to bank', amount: gross, kind, stripeRole: 'payout' });
      else if (RESERVE.has(type)) add({ key: 's|' + id, desc: 'Stripe reserve', amount: gross, kind, stripeRole: 'reserve' });
      else add({ key: 's|' + id, desc: `Stripe ${type.replace(/_/g, ' ')}${text ? ': ' + text : ''}`, amount: gross, kind, stripeRole: 'ask' });
    }
    if (fee) add({ key: 's|' + id + '|fee', desc: `Stripe fee on ${text || type.replace(/_/g, ' ')}`, amount: -fee, kind: 'expense', category: 'Bank & payment fees', stripeRole: 'biz' });
  }
  return { type: 'stripe', name: 'Stripe report', items, problems, accounts: [] };
}

// Give each incoming line a label if we already know what it should be.
function autoLabel(book, t) {
  const role = t.stripeRole;
  delete t.stripeRole;
  if (t.source === 'stripe') {
    if (role === 'biz') { t.label = { shares: [{ biz: book.settings.stripeBusiness, pct: 100 }] }; t.auto = true; }
    else if (role === 'payout' || role === 'reserve') { t.label = { ignore: true, why: role }; t.auto = true; }
    return;
  }
  if (/\bstripe\b/i.test(t.desc) && t.amount > 0) { t.label = { ignore: true, why: 'stripe-deposit' }; t.auto = true; return; }
  const rule = recall(book, t);
  if (rule) applyRule(t, rule);
}

/* Compare a file with the book. Every line gets a status:
   'new'    not seen before
   'dup'    already imported. Two identical coffees on one day are two real purchases, so
            repeats are counted: only as many as the book already holds are skipped.
   'typed'  looks like something typed in by hand; importing joins the two
   'maybe'  same date and amount as an imported line, but worded differently */
export function planImport(book, file) {
  const have = new Map();
  for (const t of book.transactions) if (t.key) have.set(t.key, (have.get(t.key) || 0) + 1);
  const inFile = new Set(file.items.map((i) => i.key));
  const typed = book.transactions.filter((t) => t.source === 'manual' && !t.key);
  const others = book.transactions.filter((t) => t.key && t.source === file.type && !inFile.has(t.key));
  const usedTyped = new Set(), usedOther = new Set();
  const now = today();
  return file.items.map((item) => {
    const t = structuredClone(item);
    const left = have.get(t.key) || 0;
    if (left > 0) { have.set(t.key, left - 1); return { t, status: 'dup', take: false }; }
    autoLabel(book, t);
    const future = daysBetween(now, t.date) > 1;
    if (file.type === 'westpac') {
      const m = typed.filter((x) => !usedTyped.has(x.id) && x.amount === t.amount && Math.abs(daysBetween(x.date, t.date)) <= 5)
        .sort((a, b) => Math.abs(daysBetween(a.date, t.date)) - Math.abs(daysBetween(b.date, t.date)))[0];
      if (m) { usedTyped.add(m.id); return { t, status: 'typed', with: m.id, join: true, take: true, future }; }
      const o = others.find((x) => !usedOther.has(x.id) && x.acct === t.acct && x.date === t.date && x.amount === t.amount);
      if (o) { usedOther.add(o.id); return { t, status: 'maybe', with: o.id, take: true, future }; }
    }
    return { t, status: 'new', take: true, future };
  });
}

export function runImport(book, file, plan, fileName, accounts) {
  const importId = newId();
  let added = 0, joined = 0;
  for (const p of plan) {
    if (!p.take || p.status === 'dup' || (file.type === 'westpac' && !accounts.includes(p.t.acct))) continue;
    if (p.status === 'typed' && p.join) {
      const m = book.transactions.find((x) => x.id === p.with);
      Object.assign(m, { key: p.t.key, acct: p.t.acct, joinedBy: importId, bankDesc: p.t.desc });
      joined++;
    } else { book.transactions.push({ ...p.t, importId }); added++; }
  }
  if (file.type === 'westpac') book.settings.accounts = [...new Set([...book.settings.accounts, ...accounts])];
  if (added || joined) book.imports.push({ id: importId, at: new Date().toISOString(), type: file.type, file: maskNumbers(fileName), added, joined });
  return { importId, added, joined };
}

export function undoImport(book, id) {
  book.transactions = book.transactions.filter((t) => t.importId !== id);
  for (const t of book.transactions) if (t.joinedBy === id) { delete t.key; delete t.acct; delete t.joinedBy; delete t.bankDesc; }
  book.imports = book.imports.filter((i) => i.id !== id);
}
