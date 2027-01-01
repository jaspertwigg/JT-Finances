import { h } from '../dom.js';
import { S, book, go } from '../state.js';
import { fmt, fmtWhole, fyLabel, plural, showDate } from '../core.js';
import { fyTotals, unlabelled, taxPosition, gstPosition, backupDue, unmatchedStripeDeposits } from '../ledger.js';
import { owedNow } from '../invoices.js';
import { page, money, yearPicker, notice, meter } from './parts.js';
import { editTransaction } from './editor.js';

export function gstText(g) {
  if (g.level === 'over') return "You've passed the threshold. You generally have 21 days to register for GST. Talk to your accountant now.";
  if (g.level === 'near') return `Very close: only ${fmtWhole(g.limit - g.turnover)} to go. Talk to your accountant about registering for GST.`;
  if (g.level === 'watch') return g.pct >= 0.75 ? `Getting close: ${fmtWhole(g.limit - g.turnover)} to go. Plan ahead with your accountant.` : 'At your recent pace you could pass the threshold in the next year. Ask your accountant whether to register early.';
  return `${fmtWhole(g.limit - g.turnover)} below the threshold.`;
}

function todo() {
  const b = book(), out = [];
  const u = unlabelled(b), due = backupDue(b), g = gstPosition(b), lost = unmatchedStripeDeposits(b);
  if (g.level !== 'ok') out.push(notice(g.level === 'watch' ? 'warn' : 'bad', `GST threshold: ${gstText(g)}`, 'See GST', () => go('tax')));
  if (u.count) out.push(notice('info', `${plural(u.count, 'transaction')} to label. ${u.count === 1 ? "It isn't" : "They aren't"} in the figures below yet.`, 'Label them', () => go('transactions', { filter: 'todo', search: '', biz: '' })));
  if (lost.length) out.push(notice('warn', `${plural(lost.length, 'Stripe deposit')} in your bank (latest ${showDate(lost.map((t) => t.date).sort().pop())}) ${lost.length === 1 ? 'has' : 'have'} no matching Stripe file, so those sales aren't counted yet.`, 'Import Stripe file', () => go('import')));
  const late = owedNow(b);
  if (late.lateCount) out.push(notice('warn', `${plural(late.lateCount, 'invoice')} overdue, ${fmt(late.late)} in total.`, 'See invoices', () => go('invoices')));
  if (due && !S.store.sample) out.push(notice('warn', due.never ? "You haven't made a backup yet." : `Your last backup was ${due.days} days ago.`, 'Back up', () => go('backup')));
  return out.length ? h('section', { class: 'notices', 'aria-label': 'Things to do' }, out) : null;
}

export function statement(b, fy) {
  const parts = b.businesses.map((x) => ({ biz: x, t: fyTotals(b, x.id, fy) }));
  const both = fyTotals(b, null, fy);
  const row = (name, pick, cls) => h('tr', { class: cls }, h('th', { scope: 'row' }, name), parts.map((p) => h('td', {}, money(pick(p.t), cls === 'result' && pick(p.t) < 0 ? 'neg' : ''))), h('td', { class: 'both' }, money(pick(both), cls === 'result' && pick(both) < 0 ? 'neg' : '')));
  return h('table', { class: 'statement' },
    h('thead', {}, h('tr', {}, h('td'), parts.map((p) => h('th', { scope: 'col' }, h('span', { class: `biz tone${p.biz.tone}` }, p.biz.name))), h('th', { scope: 'col', class: 'both' }, 'Together'))),
    h('tbody', {}, row('Income', (t) => t.income), row('Costs', (t) => t.costs), row('Profit or loss', (t) => t.profit, 'result')));
}

export function overview() {
  const b = book(), tax = taxPosition(b, S.fy), g = gstPosition(b);
  const losses = b.businesses.filter((x) => fyTotals(b, x.id, S.fy).profit < 0);
  const empty = !b.transactions.length;
  return page('Overview', yearPicker(),
    todo(),
    empty && h('section', { class: 'empty' }, h('h2', {}, 'Nothing here yet'), h('p', {}, 'Start by importing a statement from Westpac, or type in a cost you paid.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => go('import') }, 'Import a statement'), h('button', { type: 'button', class: 'btn', onclick: () => editTransaction(null) }, 'Add a transaction'))),
    h('section', { class: 'panel flush' }, statement(b, S.fy),
      losses.length > 0 && h('p', { class: 'foot' }, `${losses.map((x) => x.name).join(' and ')} ${losses.length === 1 ? 'is' : 'are'} running at a loss for ${fyLabel(S.fy)}. Whether you can claim it against your other income this year depends on the ATO's non-commercial loss rules, such as at least $20,000 of income from that business. Ask your accountant.`)),
    h('div', { class: 'two' },
      h('section', { class: 'panel' }, h('h2', {}, 'Tax to set aside'),
        tax.rate === null
          ? [h('p', {}, 'Choose the percentage you want to put away for tax. Your accountant can suggest one.'), h('button', { type: 'button', class: 'btn', onclick: () => go('tax') }, 'Set my percentage')]
          : [h('p', { class: 'big' }, money(tax.target)), h('p', {}, `should be put aside so far for ${fyLabel(S.fy)}, at ${tax.rate}%.`),
            meter(tax.target ? tax.saved / tax.target : 0, 'ok', `${fmt(tax.saved)} of ${fmt(tax.target)} put aside`),
            h('p', { class: 'between' }, h('span', {}, `${fmt(tax.saved)} put aside`), h('strong', {}, tax.gap > 0 ? `${fmt(tax.gap)} to go` : 'All covered')),
            h('button', { type: 'button', class: 'btn small', onclick: () => go('tax') }, 'Record money put aside')]),
      h('section', { class: 'panel' }, h('h2', {}, 'GST threshold'),
        h('p', { class: 'big' }, money(g.turnover)), h('p', {}, 'business income in the last 12 months, from all businesses.'),
        meter(g.pct, g.level, `${Math.round(g.pct * 100)}% of $75,000`),
        h('p', { class: 'between' }, h('span', {}, `${Math.round(g.pct * 100)}% of $75,000`), h('strong', {}, g.level === 'over' ? 'Over' : `${fmtWhole(g.limit - g.turnover)} to go`)),
        h('button', { type: 'button', class: 'btn small', onclick: () => go('tax') }, 'How this works'))));
}
