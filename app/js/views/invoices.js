import { h, field, dialog, toast, confirmBox, download, plainError } from '../dom.js';
import { S, book, commit } from '../state.js';
import { fmt, showDate, today, parseMoney, plain, plural, daysBetween } from '../core.js';
import { nextNumber, readInvoice, readInvoiceFile, saveInvoice, clients, parseQty, lineAmount, paymentsFor, invoiceState, owedNow, possiblePayments, linkPayment, addPayment } from '../invoices.js';
import { invoicePdf } from '../invoice-layout.js';
import { unprintable } from '../pdf.js';
import { readInvoicePdf } from '../invoice-read.js';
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
function showPdf(name, bytes) {
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
  dialog(name, h('iframe', { src: url, class: 'viewer', title: name }), { wide: true, onclose: () => URL.revokeObjectURL(url) });
}
async function viewPdf(id) {
  const inv = book().invoices.find((i) => i.id === id);
  if (!inv.pdf) { const copy = structuredClone(inv); await makePdf(copy, book().settings.invoice.pay); commit(() => { inv.pdf = copy.pdf; }); }
  await viewReceipt(inv.pdf);
}

// Invoices made before this app did it. Each PDF is read on this laptop, then shown in the form to check.
let adding = false;
async function addEarlier(files) {
  if (adding || !files.length) return;
  adding = true;
  try { for (const f of files) await addOne(f); } catch (e) { toast(plainError(e)); } finally { adding = false; }
}
async function addOne(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (/\.jtfinvoice$/i.test(file.name)) {
    const { invoice, pay, pdf } = readInvoiceFile(book(), new TextDecoder().decode(bytes));
    invoice.pdf = await S.store.addInvoicePdf(invoice, pdfName(invoice), pdf);
    commit((bk) => saveInvoice(bk, invoice, pay));
    toast(`Invoice ${invoice.number} added. Your next one will be ${nextNumber(book())}.`);
    return;
  }
  if (!new TextDecoder('latin1').decode(bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error(`\u201c${file.name}\u201d isn't a PDF.`);
  const read = await readInvoicePdf(bytes);
  await new Promise((done) => invoiceForm({ earlier: { ...read, bytes, name: file.name }, onclose: done }));
}

// Make a new invoice, change one (old), start from a copy of one (like), or check one read from its PDF (earlier).
function invoiceForm({ old = null, like = null, earlier = null, onclose } = {}) {
  const b = book(), set = b.settings, got = earlier?.form, keepPdf = !!(earlier || old?.earlier), from = old || like || got, known = clients(b);
  const days = from?.date && from.due ? daysBetween(from.date, from.due) : set.invoice.days;
  let dirty = !!earlier, dueTouched = !!(old || got?.due);
  const f = {
    number: input(got ? got.number : old?.number ?? nextNumber(b), { maxlength: '30' }),
    date: h('input', { type: 'date', value: got ? got.date : old?.date ?? today(), max: '2099-12-31' }), due: h('input', { type: 'date', value: got ? got.due || (got.date && plusDays(got.date, days)) : old?.due ?? plusDays(today(), days), max: '2099-12-31' }),
    biz: h('select', { value: from?.biz ?? b.businesses[0].id }, b.businesses.map((x) => h('option', { value: x.id }, x.name))),
    reference: input(from?.reference), notes: area(from?.notes), pay: area(set.invoice.pay, 3, { placeholder: 'Account name:\nBSB:\nAccount number:' }),
    client: { name: input(from?.client.name, { list: 'known-clients', autocomplete: 'off' }), contact: input(from?.client.contact), address: area(from?.client.address), email: input(from?.client.email), abn: input(from?.client.abn, { maxlength: '14', inputmode: 'numeric' }) },
    from: { name: input(old?.from.name ?? (got?.from.name ? got.from.name : set.ownerName)), abn: input(old?.from.abn ?? (got?.from.abn || set.abn), { maxlength: '14', inputmode: 'numeric' }), address: area(old?.from.address ?? (got?.from.name ? got.from.address : set.invoice.address)), email: input(old?.from.email ?? (got?.from.name ? got.from.email : set.invoice.email)), phone: input(old?.from.phone ?? (got?.from.name ? got.from.phone : set.invoice.phone), { maxlength: '30' }) },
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
    const r = { desc: area(i?.desc, 1, { 'aria-label': 'What for', maxlength: '500' }), qty: input(i ? String(i.qty) : '1', { 'aria-label': 'Hours or quantity', inputmode: 'decimal', maxlength: '10' }), rate: input(!i ? '' : typeof i.rate === 'string' ? i.rate : plain(i.rate), { 'aria-label': 'Price each', inputmode: 'decimal', maxlength: '14', placeholder: '0.00' }), amount: h('span', { class: 'num' }) };
    rows.push(r); draw(); return r;
  };
  (from?.items?.length ? from.items : [null]).forEach(addRow);

  const mine = h('details', { class: 'mine' }, h('summary', {}, 'Your details'),
    h('div', { class: 'pair' }, field('Your name', f.from.name), field('Your ABN', f.from.abn), field('Address (optional)', f.from.address), h('div', { class: 'stack' }, field('Email (optional)', f.from.email), field('Phone (optional)', f.from.phone))),
    h('p', { class: 'hint' }, keepPdf ? 'As they were on this invoice.' : 'Remembered for your next invoice.'));
  mine.open = !f.from.name.value || !f.from.abn.value;
  const error = h('p', { class: 'error', role: 'alert' });
  const read = (o) => Object.fromEntries(Object.entries(o).map(([k, el]) => [k, el.value]));

  const button = h('button', { type: 'submit', class: 'btn primary' }, earlier ? 'Add this invoice' : keepPdf ? 'Save' : old ? 'Save and make PDF' : 'Make invoice');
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
    const odd = keepPdf ? [] : unprintable([f.pay.value, inv.number, inv.reference, inv.notes, ...Object.values(inv.from), ...Object.values(inv.client), ...inv.items.map((i) => i.desc)].join(''));
    if (odd.length) return stop(`The PDF can't show ${odd.join(' ')}. Please take ${odd.length === 1 ? 'it' : 'them'} out.`);
    button.disabled = true;
    let bytes;
    try {
      if (earlier) { inv.earlier = true; inv.pdf = await S.store.addInvoicePdf(inv, pdfName(inv), earlier.bytes); } else if (keepPdf) inv.pdf = old.pdf; else bytes = await makePdf(inv, f.pay.value);
    } catch (x) { button.disabled = false; return stop(plainError(x)); }
    commit((bk) => saveInvoice(bk, inv, earlier ? earlier.pay : f.pay.value));
    d.close();
    if (keepPdf) { toast(earlier ? `Invoice ${inv.number} added. Your next one will be ${nextNumber(book())}.` : 'Saved.'); return; }
    download(inv.pdf.name, new Blob([bytes], { type: 'application/pdf' }));
    toast(`Invoice ${inv.number} is in your Downloads folder.`);
  };
  // What was read, what wasn't, and whether the sums agree, with the PDF one click away to compare.
  const checkNote = () => {
    const sum = rows.reduce((a, r) => a + (lineAmount(parseQty(r.qty.value) ?? 0, parseMoney(r.rate.value) ?? 0)), 0);
    const taken = b.invoices.some((i) => i.number.toLowerCase() === got.number.toLowerCase());
    const [level, text] = taken ? ['warn', `You already have invoice ${got.number}. You can close this without adding it.`]
      : !earlier.found ? ['warn', "I couldn't read this PDF, which happens with scans and some designs. Please fill in the details. The PDF will still be kept."]
        : earlier.total !== null && earlier.total !== sum ? ['warn', `The PDF's total is ${fmt(earlier.total)}, but the lines I read add up to ${fmt(sum)}. Please check them.`]
          : ['info', 'I filled this in from your PDF. Please check it before adding.'];
    return notice(level, text, 'View the PDF', () => showPdf(earlier.name, earlier.bytes));
  };
  const form = h('form', { onsubmit: submit, oninput: () => { dirty = true; sums(); }, novalidate: true },
    earlier && checkNote(), old?.earlier && h('p', { class: 'hint' }, "This changes the app's record only. The PDF you sent stays as it is."),
    h('datalist', { id: 'known-clients' }, known.map((c) => h('option', { value: c.name }))),
    h('div', { class: 'four' }, field('Invoice number', f.number), field('Date', f.date), field('Due', f.due), field('Business', f.biz)),
    h('fieldset', {}, h('legend', {}, 'Who is it for?'),
      h('div', { class: 'pair' }, field('Client name', f.client.name, known.length ? 'Start typing to pick someone you\'ve invoiced before.' : null), field('Contact person (optional)', f.client.contact), field('Address (optional)', f.client.address),
        h('div', { class: 'stack' }, field('Email (optional)', f.client.email), field('Client ABN (optional)', f.client.abn)), field('Their reference (optional)', f.reference, 'Such as a purchase order number.'))),
    h('fieldset', {}, h('legend', {}, 'What are you charging for?'), body,
      h('div', { class: 'between inv-total' }, h('button', { type: 'button', class: 'btn small', onclick: () => { dirty = true; addRow().desc.focus(); } }, 'Add a line'), h('span', {}, 'Total ', total))),
    h('div', { class: 'pair' }, !keepPdf && field('How to pay', f.pay, PAY_HINT), field('Extra notes (optional)', f.notes, keepPdf ? null : 'The due date and \u201cNo GST has been charged\u201d are added for you.')),
    mine, error,
    h('div', { class: 'actions' }, button, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel')));
  const d = dialog(earlier ? 'Add an earlier invoice' : old ? `Change invoice ${old.number}` : 'New invoice', form, { wide: true, onclose });
  // Esc is easy to hit by accident, so it only closes a form nobody has typed in.
  d.addEventListener('cancel', (e) => { if (dirty) e.preventDefault(); });
  (earlier ? button : like ? rows[0].desc : f.client.name).focus({ preventScroll: true });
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
  const file = h('input', { type: 'file', accept: '.pdf,application/pdf,.jtfinvoice', multiple: true, hidden: true, onchange: (e) => { const all = [...e.target.files]; e.target.value = ''; addEarlier(all); } });
  const drop = h('div', { class: 'drop small', ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'), ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); addEarlier([...e.dataTransfer.files]); } },
    h('button', { type: 'button', class: 'btn small', onclick: () => file.click() }, 'Add an earlier invoice'), file, h('span', { class: 'hint' }, 'or drag its PDF here. It\'s read on this laptop only.'));
  if (!list.length) return page('Invoices', null, h('section', { class: 'empty' }, h('h2', {}, 'No invoices yet'), h('p', {}, 'Fill in a short form and the app makes the PDF for you to send.'), add, drop));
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
      })))), drop);
}
