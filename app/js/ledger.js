// The book: what is stored, and every sum the app shows. No screen code in here.
import { fyOf, addMonths, payeeKey, newId, today } from './core.js';

export const FORMAT = 1;
export const GST_LIMIT = 7500000; // $75,000
export const CATEGORIES = [
  'Materials & stock', 'Tools & equipment', 'Postage & packaging', 'Bank & payment fees', 'Software & website',
  'Advertising', 'Phone & internet', 'Travel & vehicle', 'Insurance', 'Accountant & professional', 'Office & workspace', 'Other',
];

/* A transaction:
   { id, date, desc, amount (cents, + in / - out),
     kind: 'income' | 'expense'      a refund keeps its kind and has the opposite sign
     label: null                     still to be labelled
          | { ignore: true, why? }   not business: never counted
          | { shares: [{ biz, pct }] }   under 100% in total means the rest is personal
     auto: true when labelled from memory
     category, note, receipts: [{ path, name, type, size, hash }],
     source: 'manual' | 'westpac' | 'stripe', key (for spotting repeats), acct, importId, payoutId }
     invoiceId: the invoice this payment settles, if any. See invoices.js for what an invoice holds. */

export function newBook() {
  return {
    app: 'jt-finances', format: FORMAT, createdAt: new Date().toISOString(),
    settings: { taxRates: {}, taxBasis: 'profit', stripeBusiness: 'jt-woodward', ownerName: '', abn: '', accounts: [], invoice: { address: '', email: '', phone: '', days: 14, pay: '' } },
    businesses: [
      { id: 'consulting', name: 'Consulting', tone: 1 },
      { id: 'jt-woodward', name: 'J.T. Woodward', tone: 2 },
    ],
    transactions: [], rules: {}, imports: [], setAside: [], usedPhotos: [], invoices: [],
    backup: { last: null, check: null },
  };
}

export function openBook(raw) {
  if (!raw || raw.app !== 'jt-finances' || !Array.isArray(raw.transactions) || !Array.isArray(raw.businesses)) {
    throw new Error('This file is not a JT Finances data file.');
  }
  if (raw.format > FORMAT) throw new Error('This data was saved by a newer version of the app. Close the app, open it again to update, then retry.');
  const fresh = newBook();
  return { ...fresh, ...raw, settings: { ...fresh.settings, ...raw.settings, invoice: { ...fresh.settings.invoice, ...raw.settings?.invoice } }, backup: { ...fresh.backup, ...raw.backup } };
}

export const isLabelled = (t) => !!t.label;
export const isBusiness = (t) => !!t.label?.shares;
export const bizName = (book, id) => book.businesses.find((b) => b.id === id)?.name ?? id;

// Divide an amount by percentages so the parts always add up to the exact cent.
export function allocate(amount, shares) {
  let done = 0, sofar = 0;
  return shares.map(({ biz, pct }) => {
    sofar += pct;
    const upto = Math.round((amount * Math.round(sofar * 100)) / 10000) || 0;
    const part = upto - done;
    done = upto;
    return { biz, amount: part };
  });
}
export function shareOf(t, biz) {
  if (!isBusiness(t)) return 0;
  let sum = 0;
  for (const p of allocate(t.amount, t.label.shares)) if (!biz || p.biz === biz) sum += p.amount;
  return sum;
}

export function checkShares(shares) {
  if (!shares.length) return 'Choose at least one business.';
  if (shares.some((s) => !(s.pct > 0 && s.pct <= 100))) return 'Each share needs to be between 0 and 100%.';
  const total = shares.reduce((a, s) => a + s.pct, 0);
  if (total > 100.001) return `The shares add up to ${Math.round(total * 100) / 100}%. They can't be more than 100%.`;
  return null;
}

export function totals(book, biz, match) {
  const out = { income: 0, costs: 0, profit: 0, count: 0, byCategory: {} };
  for (const t of book.transactions) {
    if (!isBusiness(t) || !match(t)) continue;
    if (biz && !t.label.shares.some((s) => s.biz === biz)) continue;
    const v = shareOf(t, biz);
    out.count++;
    if (t.kind === 'income') out.income += v;
    else {
      out.costs -= v;
      const c = t.category || 'No category';
      out.byCategory[c] = (out.byCategory[c] || 0) - v;
    }
  }
  out.profit = out.income - out.costs;
  return out;
}
export const fyTotals = (book, biz, fy) => totals(book, biz, (t) => fyOf(t.date) === fy);

export function yearsIn(book, now = today()) {
  const set = new Set([fyOf(now), ...book.transactions.map((t) => fyOf(t.date)), ...book.setAside.map((s) => fyOf(s.date))]);
  return [...set].sort((a, b) => b - a);
}

export function unlabelled(book, match = () => true) {
  const list = book.transactions.filter((t) => !t.label && match(t));
  return { list, count: list.length, moneyIn: list.reduce((a, t) => a + Math.max(0, t.amount), 0) };
}

// ---------- tax set-aside ----------
export function taxRate(book, fy) {
  const r = book.settings.taxRates;
  if (r[fy] !== undefined) return r[fy];
  const years = Object.keys(r).map(Number).sort((a, b) => a - b);
  const earlier = years.filter((y) => y < fy).pop();
  const pick = earlier ?? years[0];
  return pick === undefined ? null : r[pick];
}
// A loss in one business does not shrink the other's amount: the loss rules may not let it.
export function taxPosition(book, fy) {
  const rate = taxRate(book, fy);
  const lines = book.businesses.map((b) => {
    const t = fyTotals(book, b.id, fy);
    const base = Math.max(0, book.settings.taxBasis === 'income' ? t.income : t.profit);
    return { biz: b.id, name: b.name, base, loss: t.profit < 0, target: Math.round((base * (rate ?? 0)) / 100) };
  });
  const target = lines.reduce((a, l) => a + l.target, 0);
  const saved = book.setAside.filter((s) => fyOf(s.date) === fy).reduce((a, s) => a + s.amount, 0);
  return { rate, lines, target, saved, gap: target - saved };
}

// ---------- GST turnover ----------
// The ATO test is this month plus the 11 before it, not the financial year. Income only, all businesses.
export function gstPosition(book, now = today()) {
  const thisMonth = now.slice(0, 7);
  const first = addMonths(thisMonth, -11);
  const inMonths = (from, to) => totals(book, null, (t) => t.kind === 'income' && t.date.slice(0, 7) >= from && t.date.slice(0, 7) <= to).income;
  const turnover = inMonths(first, thisMonth);
  const recent = inMonths(addMonths(thisMonth, -3), addMonths(thisMonth, -1));
  const months = book.transactions.filter((t) => isBusiness(t) && t.kind === 'income').map((t) => t.date.slice(0, 7)).sort();
  const enough = months.length > 0 && months[0] <= addMonths(thisMonth, -3);
  const pace = enough ? recent * 4 : null;
  const waiting = unlabelled(book, (t) => t.amount > 0 && t.date.slice(0, 7) >= first && t.date.slice(0, 7) <= thisMonth).moneyIn;
  const pct = turnover / GST_LIMIT;
  const level = pct >= 1 ? 'over' : pct >= 0.9 ? 'near' : pct >= 0.75 || (pace !== null && pace >= GST_LIMIT) ? 'watch' : 'ok';
  return { turnover, limit: GST_LIMIT, pct, level, pace, waiting, from: first + '-01' };
}

// ---------- remembered labels ----------
export function ruleKey(t) {
  const who = payeeKey(t.desc);
  return who ? `${t.amount >= 0 ? 'in' : 'out'}|${who}` : null;
}
export function recall(book, t) {
  const k = ruleKey(t);
  return k && Object.hasOwn(book.rules, k) ? book.rules[k] : null;
}
export function applyRule(t, rule) {
  t.label = structuredClone(rule.label);
  t.kind = rule.kind ?? t.kind;
  if (rule.category && !t.category) t.category = rule.category;
  t.auto = true;
}
// Label one line. With remember on, also label waiting lines from the same payee.
export function labelTransaction(book, id, { label, kind, category }, remember) {
  const t = book.transactions.find((x) => x.id === id);
  t.label = label; t.auto = false;
  if (kind) t.kind = kind;
  if (category !== undefined) t.category = category;
  const also = [];
  const k = ruleKey(t);
  if (remember && k) {
    book.rules[k] = { label: structuredClone(label), kind: t.kind, category: t.category || '', name: payeeKey(t.desc) };
    for (const o of book.transactions) {
      if (o.id !== id && !o.label && ruleKey(o) === k) { applyRule(o, book.rules[k]); also.push(o.id); }
    }
  }
  return also;
}

// ---------- Stripe deposits with no matching Stripe file ----------
// Bank deposits from Stripe are never counted (the Stripe file holds the real sales),
// so a deposit whose sales were never imported means income is missing.
export function unmatchedStripeDeposits(book) {
  const payouts = [];
  const batches = new Map();
  for (const t of book.transactions) {
    if (t.source !== 'stripe') continue;
    if (t.label?.why === 'payout') payouts.push({ amount: -t.amount, date: t.date });
    else if (t.payoutId && t.label?.why !== 'reserve') {
      const b = batches.get(t.payoutId) || { amount: 0, date: t.payoutDate || t.date };
      b.amount += t.amount; batches.set(t.payoutId, b);
    }
  }
  const spare = [...payouts, ...batches.values()].map((p) => ({ ...p, used: false }));
  const day = (d) => Date.parse(d) / 86400000;
  return book.transactions.filter((t) => t.source === 'westpac' && t.label?.why === 'stripe-deposit' && t.amount > 0).filter((t) => {
    const hit = spare.find((p) => !p.used && p.amount === t.amount && day(t.date) - day(p.date) >= -2 && day(t.date) - day(p.date) <= 10);
    if (hit) hit.used = true;
    return !hit;
  });
}

export function backupDue(book, now = Date.now()) {
  if (!book.transactions.length && !book.invoices.length) return null;
  const last = book.backup.last ? Date.parse(book.backup.last.at) : null;
  if (last === null) return { never: true };
  const days = Math.floor((now - last) / 86400000);
  return days >= 7 ? { days } : null;
}

export function newTransaction(fields) {
  return { id: newId(), date: today(), desc: '', amount: 0, kind: 'expense', label: null, auto: false, category: '', note: '', receipts: [], source: 'manual', ...fields };
}
