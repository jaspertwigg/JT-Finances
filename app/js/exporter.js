// Year-end files for the accountant.
import { toCsv, fyOf, fyLabel, fyStart, fyEnd, showDate } from './core.js';
import { fyTotals, shareOf, isBusiness, unlabelled } from './ledger.js';

const dollars = (c) => c / 100;

export function transactionsCsv(book, fy) {
  const biz = book.businesses;
  const head = ['Date', 'Description', 'Type', 'Category', 'Total amount', ...biz.map((b) => `${b.name} share`), 'Not business share', 'Split', 'Source', 'Receipts', 'Note', 'Invoice', 'Reference'];
  const rows = book.transactions.filter((t) => fyOf(t.date) === fy).sort((a, b) => a.date.localeCompare(b.date)).map((t) => {
    const refund = t.kind === 'income' ? t.amount < 0 : t.amount > 0;
    const type = !t.label ? 'NOT LABELLED' : t.label.ignore ? 'Not business' : (t.kind === 'income' ? 'Income' : 'Expense') + (refund ? ' (refund)' : '');
    return [
      t.date, t.desc, type, t.category || '', dollars(t.amount),
      ...biz.map((b) => dollars(shareOf(t, b.id))),
      t.label ? dollars(t.amount - (isBusiness(t) ? shareOf(t) : 0)) : '',
      isBusiness(t) ? t.label.shares.map((s) => `${biz.find((b) => b.id === s.biz)?.name ?? s.biz} ${s.pct}%`).join(' / ') : '',
      { manual: 'Typed in', westpac: 'Westpac', stripe: 'Stripe' }[t.source], t.receipts.map((r) => r.path).join('; '), t.note || '', book.invoices.find((i) => i.id === t.invoiceId)?.number ?? '', t.id,
    ];
  });
  return toCsv([head, ...rows]);
}

export function summary(book, fy) {
  const parts = book.businesses.map((b) => ({ ...b, ...fyTotals(book, b.id, fy) }));
  const both = fyTotals(book, null, fy);
  const cats = [...new Set(parts.flatMap((p) => Object.keys(p.byCategory)))].sort();
  return { parts, both, cats, waiting: unlabelled(book, (t) => fyOf(t.date) === fy).count };
}

export function summaryCsv(book, fy) {
  const s = summary(book, fy);
  const line = (name, pick) => [name, ...s.parts.map((p) => dollars(pick(p))), dollars(pick(s.both))];
  const rows = [
    [`Business summary for ${fyLabel(fy).replace('\u2013', '-')}`],
    [`${showDate(fyStart(fy))} to ${showDate(fyEnd(fy))}`],
    ...(book.settings.ownerName ? [['Name', book.settings.ownerName]] : []),
    ...(book.settings.abn ? [['ABN', book.settings.abn]] : []),
    ['Income is counted when paid (cash basis). Amounts in Australian dollars.'],
    ...(s.waiting ? [[`WARNING: ${s.waiting} transactions are not labelled and are not in these totals.`]] : []),
    [],
    ['', ...s.parts.map((p) => p.name), 'All businesses'],
    line('Income', (p) => p.income),
    ...s.cats.map((c) => line(`Costs: ${c}`, (p) => p.byCategory[c] || 0)),
    line('Total costs', (p) => p.costs),
    line('Profit or loss', (p) => p.profit),
  ];
  return toCsv(rows);
}
