import { h, toast, field, confirmBox } from '../dom.js';
import { S, book, commit } from '../state.js';
import { fmt, fmtWhole, fyLabel, fyOf, parseMoney, today, newId, showDate, maskNumbers, fyStart, fyEnd } from '../core.js';
import { taxPosition, gstPosition } from '../ledger.js';
import { page, money, yearPicker, meter } from './parts.js';
import { gstText } from './overview.js';

export function tax() {
  const b = book(), p = taxPosition(b, S.fy), g = gstPosition(b);
  const rate = h('input', { type: 'number', min: '0', max: '100', step: 'any', value: p.rate === null ? '' : String(p.rate), id: 'rate' });
  const basis = h('select', { value: b.settings.taxBasis, id: 'basis' }, h('option', { value: 'profit' }, 'profit (income less costs)'), h('option', { value: 'income' }, 'all income'));
  const now = today();
  const date = h('input', { type: 'date', value: fyOf(now) === S.fy ? now : now > fyEnd(S.fy) ? fyEnd(S.fy) : fyStart(S.fy), required: true });
  const amount = h('input', { type: 'text', inputmode: 'decimal', placeholder: '0.00' });
  const note = h('input', { type: 'text', maxlength: '120', placeholder: 'For example: moved to savings' });
  const err = h('p', { class: 'error', role: 'alert' });
  const saveRate = (e) => {
    e.preventDefault(); const v = Number(rate.value);
    if (rate.value === '' || !(v >= 0 && v <= 100)) { toast('Enter a percentage from 0 to 100.'); return; }
    commit((bk) => { bk.settings.taxRates[S.fy] = v; bk.settings.taxBasis = basis.value; }); toast('Saved.');
  };
  const addMoney = (e) => {
    e.preventDefault(); const c = parseMoney(amount.value);
    if (!c) { err.textContent = 'Enter the amount as a number, like 500.'; return; }
    if (!date.value) { err.textContent = 'Choose a date.'; return; }
    const d = date.value;
    commit((bk) => bk.setAside.push({ id: newId(), date: d, amount: c, note: maskNumbers(note.value.trim()) }));
    toast(fyOf(d) === S.fy ? 'Recorded.' : `Recorded in ${fyLabel(fyOf(d))}.`);
  };
  const log = b.setAside.filter((s) => fyOf(s.date) === S.fy).sort((x, y) => y.date.localeCompare(x.date));
  return page('Tax & GST', yearPicker(),
    h('section', { class: 'panel' }, h('h2', {}, `Tax to set aside for ${fyLabel(S.fy)}`),
      h('form', { class: 'sentence', onsubmit: saveRate }, h('label', { for: 'rate' }, 'Put aside'), rate, h('label', { for: 'basis' }, '% of my'), basis, h('button', { class: 'btn', type: 'submit' }, 'Save')),
      p.rate !== null && [
        h('table', { class: 'list still' }, h('thead', {}, h('tr', {}, h('th', {}, 'Business'), h('th', { class: 'right' }, b.settings.taxBasis === 'income' ? 'Income' : 'Profit'), h('th', { class: 'right' }, `${p.rate}%`))),
          h('tbody', {}, p.lines.map((l) => h('tr', {}, h('td', {}, l.name, l.loss && b.settings.taxBasis === 'profit' && h('span', { class: 'hint' }, ' at a loss, so nothing to put aside')), h('td', { class: 'right' }, money(l.base)), h('td', { class: 'right' }, money(l.target))))),
          h('tfoot', {}, h('tr', {}, h('th', {}, 'Should be put aside'), h('td'), h('td', { class: 'right' }, money(p.target))), h('tr', {}, h('th', {}, 'Put aside so far'), h('td'), h('td', { class: 'right' }, money(p.saved))), h('tr', { class: 'result' }, h('th', {}, p.gap > 0 ? 'Still to put aside' : 'Extra put aside'), h('td'), h('td', { class: 'right' }, money(Math.abs(p.gap)))))),
        h('p', { class: 'hint' }, 'This is a savings guide, not your tax bill. Your salary changes the rate that applies, so check the percentage with your accountant. A loss in one business is not taken off the other, because the ATO may not allow it.')]),
    h('section', { class: 'panel' }, h('h2', {}, 'Money put aside'),
      h('form', { class: 'grid3 withbtn', onsubmit: addMoney }, field('Amount ($)', amount), field('Date', date), field('Note', note), h('button', { class: 'btn', type: 'submit' }, 'Record it')), err,
      h('p', { class: 'hint' }, 'To record money taken back out, put a minus in front of the amount.'),
      log.length > 0 && h('table', { class: 'list still' }, h('tbody', {}, log.map((s) => h('tr', {}, h('td', { class: 'nowrap' }, showDate(s.date)), h('td', {}, s.note), h('td', { class: 'right' }, money(s.amount)), h('td', { class: 'right' }, h('button', { type: 'button', class: 'link quiet', onclick: async () => { if (await confirmBox('Remove this record?', `${fmt(s.amount)} on ${showDate(s.date)}.`, 'Remove', true)) commit((bk) => { bk.setAside = bk.setAside.filter((x) => x.id !== s.id); }); } }, 'Remove'))))))),
    h('section', { class: 'panel' }, h('h2', {}, 'GST registration threshold'),
      h('p', { class: 'big' }, money(g.turnover)), h('p', {}, `Business income from ${showDate(g.from)} to today, all businesses together. ${gstText(g)}`),
      meter(g.pct, g.level, `${Math.round(g.pct * 100)}% of $75,000`), h('p', { class: 'between' }, h('span', {}, `${Math.round(g.pct * 100)}%`), h('span', {}, '$75,000')),
      g.waiting > 0 && h('p', {}, `Up to ${fmtWhole(g.waiting)} more is waiting to be labelled.`),
      g.pace !== null && h('p', {}, `Your last three full months, continued for a year, would come to about ${fmtWhole(g.pace)}.`),
      h('p', { class: 'hint' }, "The ATO looks at this month plus the 11 before it, not the financial year, so this number doesn't reset on 1 July. It counts sales before costs, and Stripe sales before fees. You must also register if you expect the next 12 months to reach $75,000. Your salary isn't included. This version doesn't handle GST on your sales, so if you register, the app will need updating first.")));
}
