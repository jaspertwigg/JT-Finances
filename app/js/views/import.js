import { h, toast, confirmBox, plainError } from '../dom.js';
import { S, book, commit, refresh, go } from '../state.js';
import { showDate, plural, fmt } from '../core.js';
import { readFile, planImport, runImport, undoImport } from '../importers.js';
import { page, money, labelTags, notice } from './parts.js';

async function take(file) {
  if (!file) return;
  try { startImport(await file.text(), file.name); } catch (e) { S.importing = { error: `${file.name}: ${plainError(e)}` }; refresh(); }
}
export function startImport(text, name) {
  const file = readFile(text);
  const known = book().settings.accounts;
  const accounts = file.accounts.length > 1 ? file.accounts.filter((a) => known.includes(a)) : [...file.accounts];
  S.importing = { file, name, plan: planImport(book(), file), accounts, strange: file.type === 'westpac' && known.length > 0 && file.accounts.some((a) => !known.includes(a)) };
  refresh();
}

const NOTE = {
  dup: 'Already imported', new: 'New',
  typed: 'Matches one you typed in', maybe: 'Same date and amount as one already here',
};

function preview() {
  const im = S.importing, b = book();
  const use = (p) => im.file.type !== 'westpac' || im.accounts.includes(p.t.acct);
  const plan = im.plan.filter(use);
  const dup = plan.filter((p) => p.status === 'dup').length, fresh = plan.filter((p) => p.status !== 'dup');
  const taking = fresh.filter((p) => p.take).length, future = fresh.filter((p) => p.future).length;
  const dates = im.file.items.map((i) => i.date).sort();
  const finish = () => {
    const r = commit((bk) => { const out = runImport(bk, im.file, im.plan, im.name, im.accounts); S.importing = null; return out; });
    const left = book().transactions.filter((t) => t.importId === r.importId && !t.label).length;
    toast(`${plural(r.added, 'transaction')} added${r.joined ? `, ${r.joined} matched to ones you typed in` : ''}.`);
    if (left) go('transactions', { filter: 'todo', search: '', biz: '' }); else go('overview');
  };
  return page('Check before importing', `${im.file.name}: ${im.name}`,
    im.file.accounts.length > 1 && h('fieldset', { class: 'panel' }, h('legend', {}, 'This file covers more than one account. Tick your business account only.'), im.file.accounts.map((a) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: im.accounts.includes(a), onchange: (e) => { im.accounts = e.target.checked ? [...im.accounts, a] : im.accounts.filter((x) => x !== a); refresh(); } }), h('span', {}, `Account ending ${a}`)))),
    im.strange && im.file.accounts.length === 1 && notice('warn', `This is from an account ending ${im.file.accounts[0]}, which you haven't imported before. Only continue if it's a business account, not your personal one.`),
    future > 0 && notice('warn', `${plural(future, 'line')} dated in the future. Check the file was exported with day/month/year dates.`),
    im.file.problems.length > 0 && h('div', { class: 'notice warn' }, h('div', {}, `${plural(im.file.problems.length, 'line')} can't be imported. Add ${im.file.problems.length === 1 ? 'it' : 'them'} by hand if needed:`, h('ul', {}, im.file.problems.slice(0, 10).map((p) => h('li', {}, `Line ${p.row}: ${p.why}`)), im.file.problems.length > 10 && h('li', {}, `and ${im.file.problems.length - 10} more`)))),
    h('p', { class: 'summary' }, im.file.items.length === 0 ? 'There are no transactions in this file.' : `${showDate(dates[0])} to ${showDate(dates.at(-1))}. ${plural(fresh.length, 'new line')}${dup ? `, and ${dup} already imported (skipped)` : ''}.`),
    fresh.length > 0 && h('div', { class: 'panel flush scroll' }, h('table', { class: 'list' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Import'), h('th', {}, 'Date'), h('th', {}, 'Description'), h('th', {}, 'Label'), h('th', {}, ''), h('th', { class: 'right' }, 'Amount'))),
      h('tbody', {}, fresh.map((p) => {
        const twin = p.with && b.transactions.find((x) => x.id === p.with);
        return h('tr', { class: p.take ? '' : 'off' },
          h('td', {}, h('input', { type: 'checkbox', checked: p.take, 'aria-label': `Import ${p.t.desc}`, onchange: (e) => { p.take = e.target.checked; refresh(); } })),
          h('td', { class: 'nowrap' }, showDate(p.t.date)), h('td', {}, p.t.desc),
          h('td', {}, p.status === 'typed' && p.join ? labelTags(twin) : labelTags(p.t)),
          h('td', {}, p.status !== 'new' && h('span', { class: 'hint' }, `${NOTE[p.status]}: ${twin.desc}, ${fmt(twin.amount)}`),
            p.status === 'typed' && h('label', { class: 'check tight' }, h('input', { type: 'checkbox', checked: p.join, onchange: (e) => { p.join = e.target.checked; refresh(); } }), h('span', {}, 'Same one, join them'))),
          h('td', { class: 'right' }, money(p.t.amount, p.t.amount > 0 ? 'in' : '')));
      })))),
    h('div', { class: 'actions' },
      taking > 0 && h('button', { type: 'button', class: 'btn primary', onclick: finish }, `Import ${plural(taking, 'line')}`),
      h('button', { type: 'button', class: 'btn', onclick: () => { S.importing = null; refresh(); } }, taking ? 'Cancel' : 'Back')));
}

export function importPage() {
  if (S.importing?.file) return preview();
  const b = book();
  const input = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: (e) => take(e.target.files[0]) });
  const drop = h('div', { class: 'drop', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); take(e.dataTransfer.files[0]); } },
    h('p', {}, h('strong', {}, 'Drag a Westpac or Stripe CSV file here')), h('button', { type: 'button', class: 'btn primary', onclick: () => input.click() }, 'Choose a file'), input,
    h('p', { class: 'hint' }, "I'll show you what's in it before anything is added. Overlapping dates are fine."));
  return page('Import', 'Bring in your bank statement and Stripe sales. The files are read on this laptop only.',
    S.importing?.error && notice('bad', S.importing.error), drop,
    S.store.sample && h('div', { class: 'actions' }, h('span', { class: 'hint' }, 'No file handy? Try a made-up one:'),
      ['westpac', 'stripe'].map((k) => h('button', { type: 'button', class: 'btn small', onclick: async () => { const m = await import('../sample.js'); startImport(m.sampleFile(k), `made-up-${k}.csv`); } }, k === 'westpac' ? 'Westpac file' : 'Stripe file'))),
    h('div', { class: 'two' },
      h('section', { class: 'panel' }, h('h2', {}, 'Getting the Westpac file'), h('ol', {}, h('li', {}, 'Sign in to Westpac Online Banking.'), h('li', {}, 'Go to Overview, then Exports and reports.'), h('li', {}, 'Under Transactions, choose Export.'), h('li', {}, 'Pick your dates and your business account only.'), h('li', {}, 'Choose CSV, with day/month/year dates, then Export.'))),
      h('section', { class: 'panel' }, h('h2', {}, 'Getting the Stripe file'), h('ol', {}, h('li', {}, 'Sign in to Stripe and open Reports.'), h('li', {}, 'Open Balance (or Payout reconciliation).'), h('li', {}, 'Pick your dates.'), h('li', {}, 'In the activity section choose Download, then Itemized, then CSV.')), h('p', { class: 'hint' }, "Import both files. Stripe's shows each full sale and its fee. The lump sums Stripe pays into your bank are then skipped, so nothing counts twice."))),
    b.imports.length > 0 && h('section', { class: 'panel flush' }, h('h2', { class: 'pad' }, 'Past imports'), h('table', { class: 'list still' }, h('tbody', {}, [...b.imports].reverse().slice(0, 30).map((i) => h('tr', {},
      h('td', { class: 'nowrap' }, new Date(i.at).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' })), h('td', {}, i.file), h('td', {}, `${i.added} added${i.joined ? `, ${i.joined} matched` : ''}`),
      h('td', { class: 'right' }, h('button', { type: 'button', class: 'link quiet', onclick: async () => {
        const mine = b.transactions.filter((t) => t.importId === i.id), r = mine.filter((t) => t.receipts.length).length;
        if (await confirmBox('Undo this import?', `This removes the ${plural(mine.length, 'transaction')} it added, including labels${r ? ` and ${plural(r, 'link')} to receipts` : ''}. You can import the file again later.`, 'Undo import', true)) { commit((bk) => undoImport(bk, i.id)); toast('Import undone.'); }
      } }, 'Undo'))))))));
}
