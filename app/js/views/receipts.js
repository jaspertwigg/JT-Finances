import { h, dialog, toast, plainError, cancelled, field } from '../dom.js';
import { S, book, commit, refresh } from '../state.js';
import { showDate, today, plural, daysBetween } from '../core.js';
import { remember, recallHandle, allowed, filesIn } from '../storage.js';
import { isBusiness } from '../ledger.js';
import { page, money, notice } from './parts.js';
import { editTransaction, addReceipts, onFiles, receiptOk, NOT_RECEIPT } from './editor.js';

const slot = () => (S.store.sample ? 'sample-photos' : 'photos');
const idOf = (f) => `${f.name}|${f.size}|${f.lastModified}`;
let state = { status: 'start', files: [], shown: 24, error: null };
let watcher = null;
export function resetPhotos() { state = { status: 'start', files: [], shown: 24, error: null }; S.photosDir = null; }

async function find(ask) {
  state.error = null;
  try {
    const dir = S.photosDir || (await recallHandle(slot()));
    if (!dir) { state.status = 'none'; return refresh(); }
    S.photosDir = dir;
    if (!(await allowed(dir, 'read', ask))) { state.status = 'locked'; return refresh(); }
    state.status = 'looking'; refresh();
    const found = [];
    for await (const f of filesIn(dir, '', 3)) {
      if (!receiptOk({ type: '', name: f.name })) continue;
      const file = await f.handle.getFile();
      found.push({ handle: f.handle, name: f.name, id: idOf(file), when: file.lastModified, size: file.size });
      if (found.length >= 5000) break;
    }
    state.files = found.sort((a, b) => b.when - a.when); state.status = 'ready';
  } catch (e) { state.status = 'none'; state.error = plainError(e); }
  refresh();
}
async function pick() {
  try { S.photosDir = await window.showDirectoryPicker({ id: 'photos', mode: 'read' }); await remember(slot(), S.photosDir); await find(true); } catch (e) { if (!cancelled(e)) { state.error = plainError(e); refresh(); } }
}

function thumb(p) {
  const box = h('span', { class: 'thumb' }, h('span', { class: 'hint' }, p.name.split('.').pop().toUpperCase()));
  box._load = async () => {
    if (!/\.(jpe?g|png|webp)$/i.test(p.name)) return;
    try {
      // Drawn small, so a page of 12-megapixel photos doesn't use up memory.
      const bmp = await createImageBitmap(await p.handle.getFile(), { resizeWidth: 320, resizeQuality: 'medium' });
      const c = h('canvas', { width: String(bmp.width), height: String(bmp.height) });
      c.getContext('2d').drawImage(bmp, 0, 0); bmp.close(); box.replaceChildren(c);
    } catch { /* the file type label stays in place */ }
  };
  watcher.observe(box);
  return box;
}

const day = (ms) => today(new Date(ms));

// Asks which cost a photo belongs to. Gives back 'added', 'skipped', or 'closed' if the box was just closed.
// dropped is set for a file dragged in: { of: '2 of 3' or '', notes: [] }.
async function openPhoto(p, dropped = null) {
  let file;
  try { file = await p.handle.getFile(); } catch (e) { toast(plainError(e)); return 'skipped'; }
  const url = URL.createObjectURL(file);
  const taken = day(p.when);
  let q = '', outcome = 'closed', finish;
  const finished = new Promise((r) => { finish = r; });
  const end = (how) => { outcome = how; d.close(); };
  const used = () => commit((b) => { if (!b.usedPhotos.includes(p.id)) b.usedPhotos.push(p.id); });
  const list = h('ul', { class: 'candidates' }), error = h('p', { class: 'error', role: 'alert' });
  const draw = () => {
    const all = book().transactions.filter((t) => t.amount < 0 && !t.label?.ignore && (t.source !== 'stripe') && (!q || `${t.desc} ${(Math.abs(t.amount) / 100).toFixed(2)}`.toLowerCase().includes(q)));
    all.sort((a, b) => (a.receipts.length > 0) - (b.receipts.length > 0) || Math.abs(daysBetween(a.date, taken)) - Math.abs(daysBetween(b.date, taken)));
    list.replaceChildren(...(all.length ? all.slice(0, 30).map((t) => h('li', {}, h('button', { type: 'button', onclick: async () => {
      error.textContent = ''; list.inert = true;
      const r = await addReceipts(t.id, [file]);
      if (r.failed) { error.textContent = r.text; list.inert = false; return; }
      used(); end('added');
      if (dropped?.of) dropped.notes.push(...r.said); else toast(r.text);
    } }, h('span', {}, h('strong', {}, t.desc), h('span', { class: 'hint' }, `${showDate(t.date)}${t.receipts.length ? ', already has a receipt' : ''}`)), money(t.amount)))) : [h('li', { class: 'hint' }, 'No matching costs.')]));
  };
  const heic = /\.hei[cf]$/i.test(p.name);
  const addNew = () => {
    let saved = false;
    outcome = null; d.close();
    editTransaction(null, { date: taken, files: [file], onsaved: (b, failed) => { if (!failed) { saved = true; if (!b.usedPhotos.includes(p.id)) b.usedPhotos.push(p.id); } }, onclose: () => finish(saved ? 'added' : 'skipped') });
  };
  const d = dialog(`Which cost is this receipt for?${dropped?.of ? ` (${dropped.of})` : ''}`, h('div', { class: 'match' },
    h('div', {}, heic ? h('p', { class: 'empty' }, "Edge can't show iPhone HEIC photos, but you can still attach this one. The note on the Receipts page explains how to fix it for new photos.") : /\.pdf$/i.test(p.name) ? h('iframe', { src: url, class: 'viewer', title: p.name }) : h('img', { src: url, class: 'viewer', alt: 'Receipt photo' }), h('p', { class: 'hint' }, `${p.name}, ${showDate(taken)}`)),
    h('div', {}, field('Find the cost', h('input', { type: 'search', placeholder: 'Name or amount', oninput: (e) => { q = e.target.value.trim().toLowerCase(); draw(); } })), list, error,
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: addNew }, 'Add a new cost'),
        dropped ? h('button', { type: 'button', class: 'btn quiet', onclick: () => end('skipped') }, dropped.of ? 'Skip this one' : 'Cancel')
          : h('button', { type: 'button', class: 'btn quiet', onclick: () => { used(); end('skipped'); toast('Hidden from this list.'); } }, 'Not a receipt')))), { wide: true, onclose: () => { URL.revokeObjectURL(url); if (outcome) finish(outcome); } });
  draw();
  return finished;
}

// Receipts dragged in from File Explorer, or picked with the button. They're matched one at a time.
let adding = false;
async function addFiles(files) {
  if (adding || !files.length) return;
  const good = files.filter(receiptOk);
  if (!good.length) { toast(NOT_RECEIPT); return; }
  adding = true;
  const many = good.length > 1, notes = good.length < files.length ? [NOT_RECEIPT] : [];
  let added = 0;
  try {
    for (const [i, file] of good.entries()) {
      // The same details as a photo found in the folder, so it drops off that list once it's used.
      const how = await openPhoto({ handle: { getFile: async () => file }, name: file.name, id: idOf(file), when: file.lastModified }, { of: many ? `${i + 1} of ${good.length}` : '', notes });
      if (how === 'added') added++;
      if (how === 'closed') break;
    }
  } finally { adding = false; }
  const missed = files.length - added;
  if (files.length > 1) toast([`${added ? plural(added, 'receipt') : 'No receipts'} added${added && missed ? `, ${missed} not added` : ''}.`, ...notes].join(' '));
}

export function receipts() {
  if (state.status === 'start') { state.status = 'looking'; queueMicrotask(() => find(false)); }
  watcher?.disconnect();
  watcher = new IntersectionObserver((seen) => { for (const s of seen) if (s.isIntersecting) { watcher.unobserve(s.target); s.target._load(); } }, { rootMargin: '200px' });
  const b = book(), used = new Set(b.usedPhotos);
  const files = state.files.filter((f) => !used.has(f.id));
  const without = b.transactions.filter((t) => isBusiness(t) && t.kind === 'expense' && t.source !== 'stripe' && !t.receipts.length).length;
  let body;
  if (state.status === 'looking') body = h('p', { class: 'empty' }, 'Looking for photos\u2026');
  else if (state.status === 'locked') body = h('div', { class: 'empty' }, h('p', {}, 'Edge needs your OK to look in your photos folder again.'), h('button', { type: 'button', class: 'btn primary', onclick: () => find(true) }, 'Show my photos'));
  else if (state.status === 'none') body = h('div', { class: 'empty' }, h('h2', {}, 'Connect your photos folder'), h('p', {}, 'Choose the OneDrive folder your iPhone photos arrive in, often Pictures, then Camera Roll. I only look at it. I never change or delete your photos.'), h('button', { type: 'button', class: 'btn primary', onclick: pick }, 'Choose the folder'));
  else body = files.length ? [
    h('ul', { class: 'photos' }, files.slice(0, state.shown).map((p) => h('li', {}, h('button', { type: 'button', onclick: () => openPhoto(p) }, thumb(p), h('span', { class: 'hint' }, showDate(day(p.when))))))),
    files.length > state.shown && h('button', { type: 'button', class: 'btn', onclick: () => { state.shown += 48; refresh(); } }, 'Show older photos')]
    : h('p', { class: 'empty' }, 'No new photos in that folder.');
  const input = h('input', { type: 'file', accept: 'image/*,.heic,.heif,.pdf', multiple: true, hidden: true, onchange: (e) => { const picked = [...e.target.files]; e.target.value = ''; addFiles(picked); } });
  const drop = h('div', { class: 'drop' }, h('p', {}, h('strong', {}, 'Drag receipts here')), h('button', { type: 'button', class: 'btn', onclick: () => input.click() }, 'Choose files'), input,
    h('p', { class: 'hint' }, 'Photos or PDFs, one or several at once. You pick the cost each one belongs to.'));
  return onFiles(page('Receipts', 'Drag a receipt in, or click a photo from your photos folder. The app keeps its own copy in your data folder.',
    state.error && notice('bad', state.error), drop,
    h('div', { class: 'toolbar' }, h('p', { class: 'hint' }, without ? `${plural(without, 'cost')} without a receipt.` : ''),
      state.status === 'ready' && h('div', { class: 'tools' }, h('button', { type: 'button', class: 'btn', onclick: () => find(true) }, 'Check for new photos'), h('button', { type: 'button', class: 'btn quiet', onclick: pick }, 'Change folder'))),
    body,
    h('details', {}, h('summary', {}, 'Photos showing as HEIC with no picture?'), h('p', {}, "iPhones save photos in a format Edge can't show. They still attach and back up safely. To fix it for new photos, on your iPhone open Settings, then Camera, then Formats, and choose Most Compatible."))), addFiles, drop);
}
