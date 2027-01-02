import { h, field, dialog, toast, confirmBox, download, plainError, cancelled } from '../dom.js';
import { S, book, commit, refresh } from '../state.js';
import { parseMoney, plain, fmt, maskNumbers, payeeKey, today, showDate, plural } from '../core.js';
import { CATEGORIES, checkShares, labelTransaction, newTransaction, allocate } from '../ledger.js';

export function splitInputs(start, onchange) {
  const shares = new Map(book().businesses.map((b) => [b.id, start?.find((s) => s.biz === b.id)?.pct ?? '']));
  const left = h('p', { class: 'hint' });
  const read = () => [...shares].filter(([, v]) => Number(v) > 0).map(([biz, v]) => ({ biz, pct: Math.round(Number(v) * 100) / 100 }));
  const describe = () => {
    const total = read().reduce((a, s) => a + s.pct, 0);
    left.textContent = total > 100.001 ? `That adds up to ${Math.round(total * 100) / 100}%. It can't be more than 100%.` : total < 99.995 ? `The other ${Math.round((100 - total) * 100) / 100}% is personal and won't be counted.` : 'All of it is business.';
  };
  const update = () => { describe(); onchange?.(); };
  const el = h('div', { class: 'split' }, book().businesses.map((b) => h('label', {}, h('span', { class: `biz tone${b.tone}` }, b.name),
    h('span', { class: 'pct' }, h('input', { type: 'number', min: '0', max: '100', step: 'any', value: String(shares.get(b.id)), 'aria-label': `${b.name} percentage`, oninput: (e) => { shares.set(b.id, e.target.value); update(); } }), '%'))), left);
  describe();
  return { el, read };
}

export const receiptOk = (f) => /^image\/|pdf$/.test(f.type) || /\.(jpe?g|png|heic|heif|webp|pdf)$/i.test(f.name);

export const NOT_RECEIPT = 'Receipts need to be photos or PDFs.';

// Lets files be dragged from File Explorer on to el. mark is the part that lights up.
export function onFiles(el, take, mark = el) {
  const files = (e) => e.dataTransfer?.types.includes('Files');
  el.addEventListener('dragover', (e) => { if (files(e)) { e.preventDefault(); mark.classList.add('over'); } });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) mark.classList.remove('over'); });
  el.addEventListener('drop', (e) => { mark.classList.remove('over'); if (files(e)) { e.preventDefault(); take([...e.dataTransfer.files]); } });
  return el;
}

export async function viewReceipt(r) {
  let file;
  try { file = await S.store.receiptFile(r); } catch (e) { toast(e.name === 'NotFoundError' ? 'That receipt file is missing from your data folder. A backup may still have it.' : plainError(e)); return; }
  const type = r.type || (/\.pdf$/i.test(r.path) ? 'application/pdf' : '');
  const url = URL.createObjectURL(new Blob([file], { type }));
  const fallback = () => h('p', {}, "Edge can't show this kind of photo (iPhone HEIC). It's stored safely. Use \u201cSave a copy\u201d, then open it with the Windows Photos app.");
  const view = type === 'application/pdf' ? h('iframe', { src: url, class: 'viewer', title: r.name }) : h('img', { src: url, class: 'viewer', alt: r.name, onerror: (e) => e.target.replaceWith(fallback()) });
  dialog(r.name, [view, h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => download(r.name, file) }, 'Save a copy'))], { wide: true, onclose: () => URL.revokeObjectURL(url) });
}

// Adds files to a transaction, then saves. Returns how many could not be added.
export async function attach(t, files, say = toast) {
  let failed = 0;
  for (const f of files) {
    try {
      const { same, other } = await S.store.addReceipt(t, f);
      if (same) say('That receipt is already on this transaction.');
      else if (other) say(`Added. The same receipt is also on \u201c${other.desc}\u201d (${showDate(other.date)}).`);
    } catch (e) { failed++; say(`${f.name} was not added. ${plainError(e)}`); }
  }
  return failed;
}

// Adds files to a transaction that's already saved. text says what happened, in a sentence or two.
export async function addReceipts(id, files) {
  const store = S.store, find = () => store.book.transactions.find((t) => t.id === id);
  const draft = structuredClone(find()), had = draft.receipts.length, said = [];
  const failed = await attach(draft, files, (m) => said.push(m));
  const fresh = draft.receipts.slice(had), t = find();
  if (S.store !== store || !t) return { failed: files.length, fresh: [], text: 'The receipt was not added.' };
  if (fresh.length) commit(() => { t.receipts.push(...fresh); });
  const added = fresh.length && `${fresh.length === 1 ? 'Receipt' : `${fresh.length} receipts`} added to \u201c${t.desc}\u201d.`;
  return { failed, fresh, said, text: files.length === 1 && said.length ? said[0] : [added, ...said].filter(Boolean).join(' ') };
}

// For a receipt dropped straight on to a line in the list.
export async function dropOn(id, files) {
  const good = files.filter(receiptOk);
  if (!good.length) { toast(NOT_RECEIPT); return; }
  const { fresh, text } = await addReceipts(id, good);
  const message = good.length < files.length ? `${text} ${NOT_RECEIPT}` : text;
  if (!fresh.length) { toast(message); return; }
  toast(message, 'Undo', () => commit((b) => { const t = b.transactions.find((x) => x.id === id); if (t) t.receipts = t.receipts.filter((r) => !fresh.some((f) => f.path === r.path)); }));
}

// Add a new transaction (id null) or change an existing one.
export function editTransaction(id, { files = [], onsaved, onclose, ...preset } = {}) {
  const old = id && book().transactions.find((t) => t.id === id);
  const t = old || newTransaction({ date: today(), ...preset });
  const locked = !!t.key;
  const shares = t.label?.shares;
  const simple = shares?.length === 1 && shares[0].pct === 100;
  let who = !t.label ? '' : t.label.ignore ? 'ignore' : simple ? shares[0].biz : 'split';
  let kind = t.kind, refund = t.amount !== 0 && (kind === 'income' ? t.amount < 0 : t.amount > 0);
  let gone = [], pending = [...files];

  const date = h('input', { type: 'date', value: t.date, required: true, max: '2099-12-31' });
  const desc = h('input', { type: 'text', value: t.desc, required: true, maxlength: '200', placeholder: 'Who was it, and what for?' });
  const amount = h('input', { type: 'text', inputmode: 'decimal', value: t.amount ? plain(Math.abs(t.amount)) : '', required: true, placeholder: '0.00' });
  const category = h('select', { value: t.category || '' }, h('option', { value: '' }, 'No category'), CATEGORIES.map((c) => h('option', { value: c }, c)));
  const note = h('input', { type: 'text', value: t.note || '', maxlength: '300' });
  const error = h('p', { class: 'error', role: 'alert' });
  const split = splitInputs(who === 'split' ? shares : null, () => updateCalc());
  const calc = h('p', { class: 'hint' });
  function updateCalc() {
    const cents = locked ? t.amount : parseMoney(amount.value);
    const s = split?.read() || [];
    calc.textContent = cents && s.length && !checkShares(s) ? allocate(Math.abs(cents), s).map((p) => `${book().businesses.find((b) => b.id === p.biz).name} ${fmt(p.amount)}`).join(', ') : '';
  }
  amount.addEventListener('input', updateCalc);
  const splitBox = h('div', { class: 'split-box' }, split.el, calc);
  const radio = (group, value, text, on, pick, cls = '') => h('label', { class: `choice ${cls}` }, h('input', { type: 'radio', name: group, value, checked: on, onchange: () => { pick(value); sync(); } }), h('span', {}, text));
  const refundBox = h('input', { type: 'checkbox', checked: refund, onchange: (e) => { refund = e.target.checked; } });
  const refundText = h('span');
  const catField = field('Category (optional, helps your accountant)', category);

  const signs = locked
    ? h('div', { class: 'choices' }, t.amount > 0
      ? [radio('kind', 'income', 'Income', kind === 'income', (v) => { kind = v; }), radio('kind', 'expense', 'Refund of a cost', kind === 'expense', (v) => { kind = v; })]
      : [radio('kind', 'expense', 'Cost', kind === 'expense', (v) => { kind = v; }), radio('kind', 'income', 'Refund to a customer', kind === 'income', (v) => { kind = v; })])
    : h('div', {}, h('div', { class: 'choices' }, radio('kind', 'expense', 'Cost', kind === 'expense', (v) => { kind = v; }), radio('kind', 'income', 'Income', kind === 'income', (v) => { kind = v; })),
      h('label', { class: 'check' }, refundBox, refundText));
  function sync() {
    splitBox.hidden = who !== 'split';
    catField.hidden = kind !== 'expense' || who === 'ignore';
    refundText.textContent = kind === 'income' ? 'This is a refund I gave a customer' : 'This is a refund I got back';
    updateCalc();
  }

  const canRemember = t.source === 'westpac' && payeeKey(t.desc);
  const remember = h('input', { type: 'checkbox', checked: true });

  const list = h('ul', { class: 'receipts' });
  function drawReceipts() {
    list.replaceChildren(...t.receipts.filter((r) => !gone.includes(r)).map((r) => h('li', {}, h('button', { type: 'button', class: 'link', onclick: () => viewReceipt(r) }, r.name), h('button', { type: 'button', class: 'link quiet', onclick: () => { gone.push(r); drawReceipts(); } }, 'Remove'))),
      ...pending.map((f) => h('li', {}, h('span', {}, f.name), h('span', { class: 'hint' }, 'added when you save'), h('button', { type: 'button', class: 'link quiet', onclick: () => { pending = pending.filter((x) => x !== f); drawReceipts(); } }, 'Remove'))));
  }
  const take = (files) => {
    const good = [...files].filter(receiptOk);
    if (good.length < files.length) error.textContent = NOT_RECEIPT;
    pending.push(...good); drawReceipts();
  };
  const choose = async () => {
    try {
      const picked = await window.showOpenFilePicker({ id: 'receipts', multiple: true, types: [{ description: 'Photos and PDFs', accept: { 'image/*': ['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp'], 'application/pdf': ['.pdf'] } }] });
      take(await Promise.all(picked.map((p) => p.getFile())));
    } catch (e) { if (!cancelled(e)) error.textContent = plainError(e); }
  };
  const drop = onFiles(h('div', { class: 'drop small' },
    h('button', { type: 'button', class: 'btn small', onclick: choose }, 'Choose a photo or PDF'), h('span', { class: 'hint' }, 'or drag it here')), take);

  const saveBtn = h('button', { type: 'submit', class: 'btn primary' }, old ? 'Save' : 'Add');
  async function submit(e) {
    e.preventDefault(); error.textContent = '';
    let label = null;
    if (who === 'ignore') label = old?.label?.ignore ? old.label : { ignore: true };
    else if (who === 'split') { const s = split.read(); const bad = checkShares(s); if (bad) { error.textContent = bad; return; } label = { shares: s }; }
    else if (who) label = { shares: [{ biz: who, pct: 100 }] };
    let cents = t.amount;
    if (!locked) {
      cents = parseMoney(amount.value);
      if (!cents || cents < 0) { error.textContent = 'Enter the amount as a number, like 45.50.'; amount.focus(); return; }
      if ((kind === 'expense') !== refund) cents = -cents;
      if (!date.value) { error.textContent = 'Choose a date.'; return; }
      if (!desc.value.trim()) { error.textContent = 'Say what it was for.'; desc.focus(); return; }
      if (!who) { error.textContent = 'Choose which business it belongs to.'; return; }
    }
    saveBtn.disabled = true;
    // Work on a copy so a failed receipt never leaves a half-made change behind.
    const draft = structuredClone(t);
    Object.assign(draft, { amount: cents, kind, note: maskNumbers(note.value.trim()), category: kind === 'expense' && who !== 'ignore' ? category.value : '' });
    if (!locked) Object.assign(draft, { date: date.value, desc: maskNumbers(desc.value.trim()) });
    draft.receipts = draft.receipts.filter((r) => !gone.some((g) => g.path === r.path));
    const failed = await attach(draft, pending);
    let also = [];
    const before = new Map(book().transactions.map((x) => [x.id, x]));
    const undo = snapshotLabels();
    commit((b) => {
      if (old) Object.assign(before.get(id), draft); else b.transactions.push(draft);
      onsaved?.(b, failed);
      if (label) also = labelTransaction(b, draft.id, { label, kind: draft.kind, category: draft.category }, !!canRemember && remember.checked);
      else if (old) { before.get(id).label = null; before.get(id).auto = false; }
    });
    d.close();
    if (!failed) also.length ? toast(`Saved. Also labelled ${plural(also.length, 'other')} from the same payee.`, 'Undo', undo) : toast('Saved.');
  }
  const remove = async () => {
    if (!(await confirmBox('Delete this transaction?', `\u201c${t.desc}\u201d for ${fmt(Math.abs(t.amount))} will be removed. Any receipt files stay in your data folder.`, 'Delete', true))) return;
    commit((b) => { b.transactions = b.transactions.filter((x) => x.id !== id); });
    d.close(); toast('Deleted.');
  };

  const form = h('form', { onsubmit: submit, novalidate: true },
    locked
      ? h('div', { class: 'facts' }, h('p', { class: 'big' }, h('span', { class: 'num' }, fmt(t.amount))), h('p', {}, t.desc), h('p', { class: 'hint' }, `${showDate(t.date)}, from ${t.source === 'stripe' ? 'Stripe' : 'Westpac'}${t.bankDesc ? `. Matched to: ${t.bankDesc}` : ''}`))
      : h('div', { class: 'grid3' }, field('Description', desc), field('Date', date), field('Amount ($)', amount)),
    h('fieldset', {}, h('legend', {}, 'What is it?'), signs),
    h('fieldset', {}, h('legend', {}, 'Which business?'), h('div', { class: 'choices' },
      book().businesses.map((b) => radio('who', b.id, b.name, who === b.id, (v) => { who = v; }, `tone${b.tone}`)),
      radio('who', 'split', 'Split it', who === 'split', (v) => { who = v; }), radio('who', 'ignore', 'Not business', who === 'ignore', (v) => { who = v; })), splitBox),
    catField, field('Note (optional)', note),
    h('fieldset', {}, h('legend', {}, 'Receipts'), list, drop),
    canRemember && h('label', { class: 'check' }, remember, h('span', {}, `Do the same for every \u201c${payeeKey(t.desc)}\u201d line`)),
    error,
    h('div', { class: 'actions' }, saveBtn, h('button', { type: 'button', class: 'btn', onclick: () => d.close() }, 'Cancel'), old && !locked && h('button', { type: 'button', class: 'btn quiet push', onclick: remove }, 'Delete')));
  sync(); drawReceipts();
  const d = dialog(old ? 'Transaction' : 'Add a transaction', form, { onclose });
  if (!old) desc.focus();
}

// Remember labels and rules as they are now, and return a function that puts them back.
export function snapshotLabels() {
  const b = book();
  const was = b.transactions.map((t) => [t.id, structuredClone(t.label), t.kind, t.category, t.auto]);
  const rules = structuredClone(b.rules);
  return () => {
    commit((now) => {
      const m = new Map(now.transactions.map((t) => [t.id, t]));
      for (const [id, label, kind, category, auto] of was) if (m.has(id)) Object.assign(m.get(id), { label, kind, category, auto });
      now.rules = rules;
    });
    refresh();
  };
}
