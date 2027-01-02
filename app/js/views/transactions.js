import { h, toast } from '../dom.js';
import { S, book, commit, refresh, go } from '../state.js';
import { fyOf, showDate, plural, payeeKey } from '../core.js';
import { CATEGORIES, labelTransaction, isBusiness, unlabelled } from '../ledger.js';
import { page, money, yearPicker, labelTags } from './parts.js';
import { editTransaction, snapshotLabels, onFiles, dropOn } from './editor.js';

const FILTERS = [['todo', 'To label'], ['all', 'All'], ['income', 'Income'], ['expense', 'Costs'], ['noreceipt', 'No receipt'], ['ignored', 'Not business']];

function matches(t) {
  const f = S.filter;
  if (f === 'todo') { if (t.label) return false; } else if (fyOf(t.date) !== S.fy) return false;
  if (f === 'income' && !(isBusiness(t) && t.kind === 'income')) return false;
  if (f === 'expense' && !(isBusiness(t) && t.kind === 'expense')) return false;
  if (f === 'noreceipt' && !(isBusiness(t) && t.kind === 'expense' && t.source !== 'stripe' && !t.receipts.length)) return false;
  if (f === 'ignored' && !t.label?.ignore) return false;
  if (S.biz && f !== 'todo' && f !== 'ignored' && !(isBusiness(t) && t.label.shares.some((s) => s.biz === S.biz))) return false;
  const q = S.search.trim().toLowerCase();
  if (q && !`${t.desc} ${t.note} ${t.category} ${(Math.abs(t.amount) / 100).toFixed(2)}`.toLowerCase().includes(q)) return false;
  return true;
}

function quickLabel(t, label, category) {
  const undo = snapshotLabels();
  const canRemember = t.source === 'westpac';
  const also = commit((b) => labelTransaction(b, t.id, { label, kind: t.kind, ...(category !== undefined ? { category } : {}) }, canRemember));
  toast(also.length ? `Labelled, plus ${plural(also.length, 'other')} from \u201c${payeeKey(t.desc)}\u201d.` : 'Labelled.', 'Undo', undo);
}

function todoRow(t) {
  const cat = t.amount < 0 && h('select', { class: 'cat', 'aria-label': 'Category', value: t.category || '' }, h('option', { value: '' }, 'Category (optional)'), CATEGORIES.map((c) => h('option', { value: c }, c)));
  const catNow = () => (cat ? cat.value : undefined);
  return onFiles(h('li', { class: 'todo-row' },
    h('div', { class: 'what' }, h('button', { type: 'button', class: 'link desc', onclick: () => editTransaction(t.id) }, t.desc), h('span', { class: 'hint' }, showDate(t.date))),
    money(t.amount, t.amount > 0 ? 'in' : ''),
    h('div', { class: 'pick' }, cat,
      book().businesses.map((b) => h('button', { type: 'button', class: `btn small pickbiz tone${b.tone}`, onclick: () => quickLabel(t, { shares: [{ biz: b.id, pct: 100 }] }, catNow()) }, b.name)),
      h('button', { type: 'button', class: 'btn small', onclick: () => editTransaction(t.id) }, 'Split or edit'),
      h('button', { type: 'button', class: 'btn small quiet', title: 'Personal spending, tax payments, or moving your own money', onclick: () => quickLabel(t, { ignore: true }, undefined) }, 'Not business'))), (files) => dropOn(t.id, files));
}

export function transactions() {
  const b = book(), waiting = unlabelled(b).count;
  const list = b.transactions.filter(matches).sort((x, y) => y.date.localeCompare(x.date));
  const shown = list.slice(0, S.limit);
  const search = h('input', { type: 'search', id: 'search', placeholder: 'Search', 'aria-label': 'Search transactions', value: S.search, oninput: (e) => { S.search = e.target.value; const at = e.target.selectionStart; refresh(); const n = document.getElementById('search'); n.focus(); n.setSelectionRange(at, at); } });
  const nothing = S.search ? 'Nothing matches that search.' : { todo: 'Everything is labelled. Nice work.', noreceipt: 'Every cost here has a receipt.' }[S.filter] || 'Nothing here for this year yet.';
  return page('Transactions', S.filter === 'todo' ? null : yearPicker(),
    h('div', { class: 'toolbar' },
      h('div', { class: 'tabs', role: 'group', 'aria-label': 'Show' }, FILTERS.map(([id, name]) => h('button', { type: 'button', 'aria-pressed': String(S.filter === id), onclick: () => go('transactions', { filter: id }) }, name, id === 'todo' && waiting > 0 && h('span', { class: 'count' }, String(waiting))))),
      h('div', { class: 'tools' },
        !['todo', 'ignored'].includes(S.filter) && h('select', { 'aria-label': 'Business', value: S.biz, onchange: (e) => { S.biz = e.target.value; refresh(); } }, h('option', { value: '' }, 'All businesses'), b.businesses.map((x) => h('option', { value: x.id }, x.name))),
        search, h('button', { type: 'button', class: 'btn primary', onclick: () => editTransaction(null) }, 'Add'))),
    S.filter === 'todo' && list.length > 0 && h('p', { class: 'hint' }, 'Choose who each line belongs to. I remember your choice for that payee next time.'),
    ['expense', 'noreceipt'].includes(S.filter) && list.length > 0 && h('p', { class: 'hint' }, 'To add a receipt, drag it from File Explorer on to its line.'),
    !list.length ? h('p', { class: 'empty' }, nothing)
      : S.filter === 'todo' ? h('ul', { class: 'panel flush todo-list' }, shown.map(todoRow))
        : h('div', { class: 'panel flush' }, h('table', { class: 'list' },
          h('thead', {}, h('tr', {}, h('th', {}, 'Date'), h('th', {}, 'Description'), h('th', {}, 'Belongs to'), h('th', {}, 'Category'), h('th', {}, 'Receipt'), h('th', { class: 'right' }, 'Amount'))),
          h('tbody', {}, shown.map((t) => onFiles(h('tr', { onclick: (e) => { if (!e.target.closest('button')) editTransaction(t.id); } },
            h('td', { class: 'nowrap' }, showDate(t.date)),
            h('td', {}, h('button', { type: 'button', class: 'link desc', onclick: () => editTransaction(t.id) }, t.desc), t.invoiceId && h('div', { class: 'hint' }, `Invoice ${b.invoices.find((i) => i.id === t.invoiceId)?.number ?? ''}`), t.note && h('div', { class: 'hint' }, t.note)),
            h('td', {}, labelTags(t), t.auto && t.source === 'westpac' && isBusiness(t) && h('div', { class: 'hint' }, 'labelled for you')),
            h('td', {}, t.category || ''), h('td', { class: 'nowrap' }, t.receipts.length ? plural(t.receipts.length, 'receipt') : ''),
            h('td', { class: 'right' }, money(t.amount, t.amount > 0 && isBusiness(t) ? 'in' : ''))), (files) => dropOn(t.id, files)))))),
    list.length > shown.length && h('button', { type: 'button', class: 'btn', onclick: () => { S.limit += 300; refresh(); } }, `Show more (${list.length - shown.length} left)`));
}
