import { h, download, toast } from '../dom.js';
import { S, book, go } from '../state.js';
import { fyLabel, fyFileLabel, fyOf, showDate, fyStart, fyEnd, today, plural } from '../core.js';
import { unlabelled, isBusiness, unmatchedStripeDeposits } from '../ledger.js';
import { summary, summaryCsv, transactionsCsv } from '../exporter.js';
import { page, money, yearPicker, notice } from './parts.js';

export function year() {
  const b = book(), fy = S.fy, s = summary(b, fy), name = fyFileLabel(fy);
  const inYear = (t) => fyOf(t.date) === fy;
  const u = unlabelled(b, inYear).count;
  const noReceipt = b.transactions.filter((t) => inYear(t) && isBusiness(t) && t.kind === 'expense' && t.source !== 'stripe' && !t.receipts.length).length;
  const stripe = unmatchedStripeDeposits(b).filter(inYear).length;
  const row = (label, pick, cls) => h('tr', { class: cls }, h('th', { scope: 'row' }, label), s.parts.map((p) => h('td', {}, money(pick(p)))), h('td', { class: 'both' }, money(pick(s.both))));
  const save = (kind, text) => { download(`JT-Finances-${name}-${kind}.csv`, text); toast('Saved to your Downloads folder.'); };
  return page('For my accountant', yearPicker(),
    h('div', { class: 'no-print' },
      today() <= fyEnd(fy) && notice('info', `${fyLabel(fy)} isn't finished yet, so these are figures so far.`),
      u > 0 && notice('warn', `${plural(u, 'transaction')} this year ${u === 1 ? 'is' : 'are'} not labelled and not in the summary.`, 'Label them', () => go('transactions', { filter: 'todo', search: '', biz: '' })),
      stripe > 0 && notice('warn', `${plural(stripe, 'Stripe deposit')} ${stripe === 1 ? 'has' : 'have'} no matching Stripe file, so some sales may be missing.`, 'Import', () => go('import')),
      noReceipt > 0 && notice('info', `${plural(noReceipt, 'cost')} without a receipt.`, 'See them', () => go('transactions', { filter: 'noreceipt', search: '', biz: '' })),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => window.print() }, 'Print or save summary as PDF'),
        h('button', { type: 'button', class: 'btn', onclick: () => save('summary', summaryCsv(b, fy)) }, 'Summary spreadsheet'),
        h('button', { type: 'button', class: 'btn', onclick: () => save('transactions', transactionsCsv(b, fy)) }, 'Every transaction spreadsheet'))),
    h('section', { class: 'panel flush sheet' }, h('header', {}, h('h2', {}, `Business summary ${fyLabel(fy)}`),
      h('p', {}, `${showDate(fyStart(fy))} to ${showDate(fyEnd(fy))}. Income counted when paid (cash basis).`),
      (b.settings.ownerName || b.settings.abn) && h('p', {}, [b.settings.ownerName, b.settings.abn && `ABN ${b.settings.abn}`].filter(Boolean).join(', ')),
      u > 0 && h('p', { class: 'print-only' }, `Not final: ${plural(u, 'transaction')} not labelled and not included.`)),
    h('table', { class: 'statement' }, h('thead', {}, h('tr', {}, h('td'), s.parts.map((p) => h('th', { scope: 'col' }, h('span', { class: `biz tone${p.tone}` }, p.name))), h('th', { scope: 'col', class: 'both' }, 'Together'))),
      h('tbody', {}, row('Income', (p) => p.income), s.cats.map((c) => row(c, (p) => p.byCategory[c] || 0, 'sub')), row('Total costs', (p) => p.costs), row('Profit or loss', (p) => p.profit, 'result')))),
    h('section', { class: 'panel no-print' }, h('h2', {}, 'Ask your accountant about'), h('ul', { class: 'plain' },
      h('li', {}, 'Whether counting income when paid is right for you, including Stripe sales dated when the customer paid.'),
      h('li', {}, 'A loss in either business, and whether the non-commercial loss rules let you claim it this year.'),
      h('li', {}, 'Expensive tools or equipment, which may be claimed differently from everyday costs.'),
      h('li', {}, 'Leather and stock still on hand at 30 June.'),
      h('li', {}, 'The percentages you use for shared and part-personal costs. Keep a note of how you worked them out.'))));
}
