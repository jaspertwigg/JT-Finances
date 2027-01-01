import { h, field, dialog, toast, confirmBox, download, plainError } from '../dom.js';
import { S, book, commit } from '../state.js';
import { fmt, showDate, today, parseMoney, plain, plural, daysBetween } from '../core.js';
import { nextNumber, readInvoice, readInvoiceFile, saveInvoice, clients, parseQty, lineAmount, paymentsFor, invoiceState, owedNow, possiblePayments, linkPayment, addPayment } from '../invoices.js';
import { invoicePdf } from '../invoice-layout.js';
import { unprintable } from '../pdf.js';
import { viewReceipt } from './editor.js';
import { page, money, bizTag, notice } from './parts.js';

const STATUS = { unpaid: ['Unpaid', ''], part: ['Part paid', 'todo'], overdue: ['Overdue', 'late'], paid: ['Paid', 'good'], void: ['Cancelled', ''] };
const tag = (s) => h('span', { class: `tag ${STATUS[s][1]}` }, STATUS[s][0]);
const plusDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const area = (value, rows = 2, extra = {}) => { const el = h('textarea', { rows: String(rows), maxlength: '600', ...extra }); el.value = value || ''; return el; };
const input = (value, extra = {}) => h('input', { type: 'text', value: value || '', maxlength: '120', ...extra });
const PAY_HINT = 'Printed on every invoice, and remembered. The invoice number is added as the payment reference.';

const pdfName = (inv) => `${`Invoice ${inv.number} ${inv.client.name}`.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').slice(0, 120).replace(/[. ]+$/, '')}.pdf`;
// Makes the PDF and keeps a copy in the data folder, before the invoice itself is saved.
async function makePdf(inv, pay) {
  const bytes = invoicePdf(inv, { pay });
  inv.pdf = await S.store.addInvoicePdf(inv, pdfName(inv), bytes);
  return bytes;
}
async function viewPdf(id) {
  const inv = book().invoices.find((i) => i.id === id);
  if (!inv.pdf) { const copy = structuredClone(inv); await makePdf(copy, book().settings.invoice.pay); commit(() => { inv.pdf = copy.pdf; }); }
  await viewReceipt(inv.pdf);
}

// Adds an invoice that was made before this app did it.
async function addFromFile(file) {
  if (!file) return;
  try {
    const { invoice, pay, pdf } = readInvoiceFile(book(), await file.text());
    invoice.pdf = await S.store.addInvoicePdf(invoice, pdfName(invoice), pdf);
    commit((bk) => saveInvoice(bk, invoice, pay));
    toast(`Invoice ${invoice.number} added. Your next one will be ${nextNumber(book())}.`);
  } catch (e) { toast(plainError(e)); }
}

// Make a new invoice, change one (old), or start from a copy of one (like).
function invoiceForm({ old = null, like = null } = {}) {
  const b = book(), set = b.settings, from = old || like, known = clients(b);
  const days = from ? daysBetween(from.date, from.due) : set.invoice.days;
  let dirty = false, dueTouched = !!old;
  const f = {
    number: input(old?.number ?? nextNumber(b), { maxlength: '30' }),
    date: h('input', { type: 'date', value: old?.date ?? today(), max: '2099-12-31' }), due: h('input', { type: 'date', value: old?.due ?? plusDays(today(), days), max: '2099-12-31' }),
    biz: h('select', { value: from?.biz ?? b.businesses[0].id }, b.businesses.map((x) => h('option', { value: x.id }, x.name))),
    reference: input(from?.reference), notes: area(from?.notes), pay: area(set.invoice.pay, 3, { placeholder: 'Account name:\nBSB:\nAccount number:' }),
    client: { name: input(from?.client.name, { list: 'known-clients', autocomplete: 'off' }), contact: input(from?.client.contact), address: area(from?.client.address), email: input(from?.client.email), abn: input(from?.client.abn, { maxlength: '14', inputmode: 'numeric' }) },
    from: { name: input(old?.from.name ?? set.ownerName), abn: input(old?.from.abn ?? set.abn, { maxlength: '14', inputmode: 'numeric' }), address: area(old?.from.address ?? set.invoice.address), email: input(old?.from.email ?? set.invoice.email), phone: input(old?.from.phone ?? set.invoice.phone, { maxlength: '30' }) },
  };
  f.date.addEventListener('change', () => { if (!dueTouched && f.date.value) f.due.value = plusDays(f.date.value, days); });
  f.due.addEventListener('change', () => { dueTouched = true; });
  // Picking a client you've invoiced before fills in the rest of their details.
  f.client.name.addEventListener('input', () => {
    const c = known.find((x) => x.name === f.client.name.value);
    if (c) for (const k of ['contact', 'address', 'email', 'abn']) f.client[k].value = c[k];
  });

  let rows = [];
  const body = h('div', { class: 'inv-lines' }), total = h('strong', { class: 'num' });
  const sums = () => {
    let sum = 0;
    for (const r of rows) {
      const q = parseQty(r.qty.value), p = parseMoney(r.rate.value), a = q && p !== null ? lineAmount(q, p) : null;
      r.amount.textContent = a === null ? '' : fmt(a); sum += a || 0;
    }
    total.textContent = fmt(sum);
  };
  const draw = () => {
    body.replaceChildren(h('div', { class: 'inv-line head', 'aria-hidden': 'true' }, ['What for', 'Hours or quantity', 'Price each ($)', 'Amount', ''].map((x) => h('span', {}, x))),
      ...rows.map((r) => h('div', { class: 'inv-line' }, r.desc, r.qty, r.rate, r.amount, h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Remove this line', disabled: rows.length === 1, onclick: () => { rows = rows.filter((x) => x !== r); dirty = true; draw(); } }, '\u00d7'))));
    sums();
  };
  const addRow = (i) => {
    const r = { desc: area(i?.desc, 1, { 'aria-label': 'What for', maxlength: '500' }), qty: input(i ? String(i.qty) : '1', { 'aria-label': 'Hours or quantity', inputmode: 'decimal', maxlength: '10' }), rate: input(i ? plain(i.rate) : '', { 'aria-label': 'Price each', inputmode: 'decimal', maxlength: '14', placeholder: '0.00' }), amount: h('span', { class: 'num' }) };
    rows.push(r); draw(); return r;
  };
  (from?.items ?? [null]).forEach(addRow);

  const mine = h('details', { class: 'mine' }, h('summary', {}, 'Your details'),
    h('div', { class: 'pair' }, field('Your name', f.from.name), field('Your ABN', f.from.abn), field('Address (optional)', f.from.address), h('div', { class: 'stack' }, field('Email (optional)', f.from.email), field('Phone (optional)', f.from.phone))),
    h('p', { class: 'hint' }, 'Remembered for your next invoice.'));
  mine.open = !f.from.name.value || !f.from.abn.value;
  const error = h('p', { class: 'error', role: 'alert' });
  const read = (o) => Object.fromEntries(Object.entries(o).map(([k, el]) => [k, el.value]));

  const button = h('button', { type: 'submit', class: 'btn primary' }, old ? 'Save and make PDF' : 'Make invoice');
  const submit = async (e) => {
    e.preventDefault(); error.textContent = '';
    const { client, from: me, ...top } = f;
    const res = readInvoice(b, { ...read(top), client: read(client), from: read(me), items: rows.map((r) => ({ desc: r.desc.value, qty: r.qty.value, rate: r.rate.value })) }, old);
    const stop = (text, at) => {
      error.textContent = text;
      const el = at?.split('.').reduce((o, k) => o?.[k], { ...f, items: rows });
      if (at?.startsWith('from.')) mine.open = true;
      el?.focus();
    };
    if (res.error) return stop(res.error, res.at);
    const inv = res.invoice;
    const odd = unprintable([f.pay.value, inv.number, inv.reference, inv.notes, ...Object.values(inv.from), ...Object.values(inv.client), ...inv.items.map((i) => i.desc)].join(''));
    if (odd.length) return stop(`The PDF can't show ${odd.join(' ')}. Please take ${odd.length === 1 ? 'it' : 'them'} out.`);
    button.disabled = true;
    let bytes;
    try { bytes = await makePdf(inv, f.pay.value); } catch (x) { button.disabled = false; return stop(plainError(x)); }
    commit((bk) => saveInvoice(bk, inv, f.pay.value));
    d.close(); download(inv.pdf.name, new Blob([bytes], { type: 'application/pdf' }));
    toast(`Invoice ${inv.number} is in your Downloads folder.`);
  };
  const form = h('form', { onsubmit: submit, oninput: () => { dirty = true; sums(); }, novalidate: true },
    h('datalist', { id: 'known-clients' }, known.map((c) => h('option', { value: c.name }))),
    h('div', { class: 'four' }, field('Invoice number', f.number), field('Date', f.date), field('Due', f.due), field('Business', f.biz)),
    h('fieldset', {}, h('legend', {}, 'Who is it for?'),
      h('div', { class: 'pair' }, field('Client name', f.client.name, known.length ? 'Start typing to pick someone you\'ve invoiced before.' : null), field('Contact person (optional)', f.client.contact), field('Address (optional)', f.client.address),
        h('div', { class: 'stack' }, field('Email (optional)', f.client.email), field('Client ABN (optional)', f.client.abn)), field('Their reference (optional)', f.reference, 'Such as a purchase order number.'))),
    h('fieldset', {}, h('legend', {}, 'What are you charging for?'), body,
      h('div', { class: 'between inv-total' }, h('button', { type: 'button', class: 'btn small', onclick: () => { dirty = true; addRow().desc.focus(); } }, 'Add a line'), h('span', {}, 'Total ', total))),
    h('div', { class: 'pair' }, field('How to pay', f.pay, PAY_HINT), field('Extra notes (optional)', f.notes, 'The due date and \u201cNo GST has been charged\u201d are added for you.')),
    mine, error,
    h('div', { class: 'actions' }, button, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel')));
  const d = dialog(old ? `Change invoice ${old.number}` : 'New invoice', form, { wide: true });
  // Esc is easy to hit by accident, so it only closes a form nobody has typed in.
  d.addEventListener('cancel', (e) => { if (dirty) e.preventDefault(); });
  (like ? rows[0].desc : f.client.name).focus();
}

function paidDialog(inv) {
  const b = book(), { owing } = invoiceState(b, inv), list = possiblePayments(b, inv).slice(0, 30);
  const done = (change) => { commit(change); d.close(); toast(invoiceState(book(), inv).owing ? 'Payment recorded. Some is still owing.' : `Invoice ${inv.number} is paid.`); };
  const date = h('input', { type: 'date', value: today(), max: '2099-12-31' }), amount = input(plain(owing), { inputmode: 'decimal' }), error = h('p', { class: 'error', role: 'alert' });
  const add = (e) => {
    e.preventDefault(); const cents = parseMoney(amount.value);
    if (!date.value) { error.textContent = 'Choose the date it was paid.'; return; }
    if (!cents || cents < 0) { error.textContent = 'Enter the amount as a number, like 45.50.'; return; }
    done((bk) => addPayment(bk, inv, date.value, cents));
  };
  const d = dialog(`Payment for invoice ${inv.number}`, [
    h('p', {}, h('strong', { class: 'num' }, fmt(owing)), ` owing from ${inv.client.name}.`),
    list.length ? [h('p', {}, 'Choose the payment from money you\'ve received:'), h('ul', { class: 'candidates' }, list.map((t) => h('li', {}, h('button', { type: 'button', onclick: () => done((bk) => linkPayment(bk, inv, t.id)) },
      h('span', {}, h('span', {}, t.desc), h('span', { class: 'hint' }, showDate(t.date) + (t.amount === owing ? ', same amount' : ''))), money(t.amount)))))]
      : h('p', {}, "No matching money in yet. It's simplest to import your Westpac file first, then come back."),
    h('details', { open: false }, h('summary', {}, "It isn't in the list"), h('form', { onsubmit: add, novalidate: true },
      h('p', { class: 'hint' }, 'This adds the income now. When you import your bank file later, the app offers to join the two so it only counts once.'),
      h('div', { class: 'pair' }, field('Date paid', date), field('Amount ($)', amount)), error, h('div', { class: 'actions' }, h('button', { type: 'submit', class: 'btn' }, 'Add this payment')))),
  ]);
}

function openInvoice(id) {
  const b = book(), inv = b.invoices.find((i) => i.id === id), st = invoiceState(b, inv), got = paymentsFor(b, id);
  const then = (run) => () => { d.close(); run(); };
  const btn = (text, run, cls = '') => h('button', { type: 'button', class: `btn ${cls}`, onclick: run }, text);
  const cancel = async () => {
    if (!(await confirmBox(`Cancel invoice ${inv.number}?`, 'It stays in the list marked as cancelled, so your numbering has no unexplained gaps. Tell your client if you already sent it.', 'Cancel the invoice', true))) return;
    commit((bk) => { bk.invoices.find((i) => i.id === id).void = true; }); d.close();
  };
  const d = dialog(`Invoice ${inv.number}`, [
    h('div', { class: 'facts' }, h('p', { class: 'big' }, money(inv.total), ' ', tag(st.status)), h('p', {}, inv.client.name),
      h('p', { class: 'hint' }, `Dated ${showDate(inv.date)}, due ${showDate(inv.due)}${st.paid && st.owing ? `. ${fmt(st.owing)} still owing` : ''}`)),
    h('ul', { class: 'rows' }, inv.items.map((i) => h('li', {}, h('span', {}, i.desc, i.qty !== 1 && h('span', { class: 'hint' }, ` ${i.qty} x ${fmt(i.rate)}`)), money(i.amount)))),
    got.length > 0 && h('div', {}, h('h2', {}, 'Payments'), h('ul', { class: 'rows' }, got.map((t) => h('li', {}, h('span', {}, `${showDate(t.date)}: ${t.desc}`), h('span', { class: 'tags' }, money(t.amount),
      h('button', { type: 'button', class: 'link quiet', onclick: () => { commit((bk) => { delete bk.transactions.find((x) => x.id === t.id).invoiceId; }); d.close(); toast('Unlinked. The transaction itself is still there.'); } }, 'Unlink')))))),
    h('div', { class: 'actions' }, st.owing > 0 && btn('Record payment', then(() => paidDialog(inv)), 'primary'), btn('View PDF', () => viewPdf(id).catch((e) => toast(plainError(e)))),
      btn('Use again', then(() => invoiceForm({ like: inv }))), !inv.void && !got.length && btn('Change', then(() => invoiceForm({ old: inv }))),
      !inv.void && !got.length && btn('Cancel invoice', cancel, 'quiet push')),
  ]);
}

export function invoices() {
  const b = book(), owed = owedNow(b);
  const list = [...b.invoices].reverse().sort((x, y) => y.date.localeCompare(x.date));
  const add = h('button', { type: 'button', class: 'btn primary', onclick: () => invoiceForm() }, 'New invoice');
  const file = h('input', { type: 'file', accept: '.jtfinvoice', hidden: true, onchange: (e) => addFromFile(e.target.files[0]) });
  const earlier = [h('button', { type: 'button', class: 'link', onclick: () => file.click() }, 'Add an earlier invoice from a file'), file];
  if (!list.length) return page('Invoices', null, h('section', { class: 'empty' }, h('h2', {}, 'No invoices yet'), h('p', {}, 'Fill in a short form and the app makes the PDF for you to send.'), add, earlier));
  return page('Invoices', add,
    owed.lateCount > 0 && notice('warn', `${plural(owed.lateCount, 'invoice')} overdue, ${fmt(owed.late)} in total.`),
    h('p', { class: 'hint' }, owed.count ? `${fmt(owed.total)} owing on ${plural(owed.count, 'invoice')}. It counts as income once it's paid.` : 'Everything is paid.'),
    h('div', { class: 'panel flush' }, h('table', { class: 'list' },
      h('thead', {}, h('tr', {}, ['Number', 'Client', 'Business', 'Date', 'Due', 'Status'].map((x) => h('th', {}, x)), h('th', { class: 'right' }, 'Total'), h('th', {}, ''))),
      h('tbody', {}, list.map((i) => {
        const st = invoiceState(b, i);
        return h('tr', { class: i.void ? 'off' : '', onclick: (e) => { if (!e.target.closest('button')) openInvoice(i.id); } },
          h('td', { class: 'nowrap' }, h('button', { type: 'button', class: 'link desc', onclick: () => openInvoice(i.id) }, i.number)), h('td', {}, i.client.name), h('td', {}, bizTag(b.businesses.find((x) => x.id === i.biz) || { name: i.biz, tone: 1 })),
          h('td', { class: 'nowrap' }, showDate(i.date)), h('td', { class: 'nowrap' }, showDate(i.due)), h('td', {}, tag(st.status), st.status === 'part' && h('div', { class: 'hint' }, `${fmt(st.owing)} owing`)),
          h('td', { class: 'right' }, money(i.total)), h('td', { class: 'right' }, st.owing > 0 && h('button', { type: 'button', class: 'btn small', onclick: () => paidDialog(i) }, 'Record payment')));
      })))), h('p', {}, earlier));
}
