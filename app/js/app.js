import { h, toast, field, confirmBox, plainError, cancelled } from './dom.js';
import { S, book, go, onDraw, refresh } from './state.js';
import { Store, recallHandle, remember, forget, allowed } from './storage.js';
import { unlabelled, backupDue } from './ledger.js';
import { overview } from './views/overview.js';
import { transactions } from './views/transactions.js';
import { importPage } from './views/import.js';
import { receipts, resetPhotos } from './views/receipts.js';
import { invoices } from './views/invoices.js';
import { tax } from './views/tax.js';
import { year } from './views/year.js';
import { backup, restoreDialog, isBusy } from './views/backup.js';
import { settings, finishLock } from './views/settings.js';
import { account } from './views/parts.js';

const root = document.getElementById('app');
const PAGES = [
  ['overview', 'Overview', overview], ['transactions', 'Transactions', transactions], ['invoices', 'Invoices', invoices], ['import', 'Import', importPage], ['receipts', 'Receipts', receipts],
  ['tax', 'Tax & GST', tax], ['year', 'For my accountant', year], ['backup', 'Backup', backup], ['settings', 'Settings', () => settings({ closeFolder, install })],
];

function shell() {
  const b = book(), waiting = unlabelled(b).count, due = !S.store.sample && backupDue(b);
  const old = document.querySelector('main'), keep = old && old.dataset.page === S.page ? old.scrollTop : 0;
  const main = h('main', { 'data-page': S.page }, PAGES.find(([id]) => id === S.page)[2]());
  root.replaceChildren(h('div', { class: 'shell' },
    h('nav', { 'aria-label': 'Main' }, h('p', { class: 'brand' }, 'JT Finances'),
      h('ul', {}, PAGES.map(([id, name]) => h('li', { class: id === 'settings' ? 'low' : '' }, h('button', { type: 'button', 'aria-current': S.page === id ? 'page' : null, onclick: () => { S.importing = null; go(id); } }, name, id === 'transactions' && waiting > 0 && h('span', { class: 'count' }, String(waiting)), id === 'backup' && due && h('span', { class: 'dot', title: 'Backup due' }))))),
      h('div', { class: 'low-end' }, S.store.key && h('button', { type: 'button', class: 'btn small', onclick: lockNow }, 'Lock'), h('div', { id: 'save', class: 'save', role: 'status' }))),
    h('div', { class: 'side' }, h('div', { id: 'bars' }), main)));
  main.scrollTop = keep;
  bars();
}

function bars() {
  const box = document.getElementById('bars'), save = document.getElementById('save');
  if (!box) return;
  const st = S.store, out = [];
  save.textContent = st.sample ? 'Made-up data' : { saved: 'Saved on this laptop', saving: 'Saving\u2026', failed: 'Not saved' }[st.status];
  save.classList.toggle('bad', st.status === 'failed');
  if (st.sample) out.push(h('div', { class: 'bar sample' }, h('span', {}, "You're looking around with made-up data. Nothing you do here is kept."), h('button', { type: 'button', class: 'btn small', onclick: closeFolder }, 'Leave')));
  if (st.status === 'failed') {
    const e = st.error;
    out.push(h('div', { class: 'bar bad', role: 'alert' }, h('span', {}, e.changed ? 'The data file was changed by another program, so your last change was not saved. Reload to see the current data.' : `Your last change is not saved. ${plainError(e)}`),
      e.changed ? h('button', { type: 'button', class: 'btn small', onclick: async () => { try { await st.load(); refresh(); } catch (x) { toast(plainError(x)); } } }, 'Reload data')
        : h('button', { type: 'button', class: 'btn small', onclick: async () => { try { await allowed(st.dir, 'readwrite', true); await st.save(); toast('Saved.'); } catch { /* the bar stays */ } } }, 'Try again')));
  }
  if (S.updateReady) out.push(h('div', { class: 'bar' }, h('span', {}, 'A new version of the app is ready.'), h('button', { type: 'button', class: 'btn small', onclick: update }, 'Update now')));
  box.replaceChildren(...out);
}

function front(...kids) { root.replaceChildren(h('div', { class: 'front' }, h('p', { class: 'brand' }, 'JT Finances'), ...kids)); }

async function start() {
  if (!window.showDirectoryPicker || !navigator.locks) {
    front(h('h1', {}, 'Please open this in Microsoft Edge'), h('p', {}, "This app saves to a folder on your laptop, and this browser doesn't allow that. Open it in Edge on your Windows laptop."));
    return;
  }
  let dir;
  try { dir = await recallHandle('data'); } catch { /* treated as a first visit */ }
  if (!dir) return welcome();
  try { if (await allowed(dir)) return await openDir(dir); } catch (e) { return trouble(dir, e); }
  front(h('h1', {}, 'Welcome back'), h('p', {}, `Your data is in the folder \u201c${dir.name}\u201d on this laptop. Edge asks for your OK before the app can open it.`),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: async () => { try { if (await allowed(dir, 'readwrite', true)) await openDir(dir); else toast('Edge needs you to choose Allow.'); } catch (e) { trouble(dir, e); } } }, 'Open my finances')),
    h('p', { class: 'hint' }, 'If Edge offers \u201cAllow on every visit\u201d, choose that and you won\'t be asked again.'));
}

function welcome() {
  front(h('h1', {}, 'Your side business money, kept on your laptop'),
    h('p', {}, 'Choose an empty folder for your data. Everything is saved there and nothing is sent anywhere.'),
    h('div', { class: 'callout' }, h('strong', {}, 'Pick a folder OneDrive doesn\'t copy to the cloud.'), h('p', {}, 'On many Windows 11 laptops, Desktop, Documents and Pictures are all copied to OneDrive. A folder made directly on the C: drive, such as \u201cC:\\JT Finances\u201d, is not.')),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => choose() }, 'Choose my data folder'), h('button', { type: 'button', class: 'btn', onclick: () => restoreDialog({ done: async (d) => { await remember('data', d); await openDir(d); } }) }, 'Restore from a backup')),
    h('p', {}, h('button', { type: 'button', class: 'link', onclick: trySample }, 'Look around first with made-up data')),
    S.installPrompt && h('p', {}, h('button', { type: 'button', class: 'link', onclick: install }, 'Install as an app in your Start menu')));
}

// open(password) does the unlocking and what follows. st holds the folder while this screen shows.
function passwordScreen(st, open) {
  const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
  const err = h('p', { class: 'error', role: 'alert' }), btn = h('button', { type: 'submit', class: 'btn primary' }, 'Open');
  const show = h('label', { class: 'check' }, h('input', { type: 'checkbox', onchange: (e) => { pw.type = e.target.checked ? 'text' : 'password'; } }), h('span', {}, 'Show password'));
  // LastPass keeps the app and backup passwords under one web address, so it can fill in the wrong one.
  const mixup = h('p', { class: 'hint', hidden: true }, 'If LastPass filled this in, it may have used your backup password. Tick \u201cShow password\u201d to check, or pick \u201cJT Finances app\u201d from the LastPass icon in the box. Trying again does no harm.');
  const submit = async (e) => {
    e.preventDefault(); err.textContent = '';
    if (!pw.value) { err.textContent = 'Type your password.'; return; }
    pw.type = 'password'; show.querySelector('input').checked = false;
    btn.disabled = true; btn.textContent = 'Opening\u2026';
    try { await open(pw.value); } catch (x) {
      if (!x.wrong) { await st.close(); trouble(st.dir, x); return; }
      btn.disabled = false; btn.textContent = 'Open'; err.textContent = x.message; mixup.hidden = false; pw.select();
    }
  };
  front(h('h1', {}, 'Enter your password'),
    h('form', { class: 'unlock', onsubmit: submit }, account('JT Finances app'), field('App password', pw), show, err, mixup, h('div', { class: 'actions' }, btn)),
    h('details', {}, h('summary', {}, 'Forgotten it?'), h('p', {}, "The password can't be reset. If you have a backup and its backup password, you can restore it into a new, empty folder. That brings back everything up to the date of the backup."),
      h('p', {}, h('button', { type: 'button', class: 'link', onclick: () => restoreDialog({ done: async (d) => { await st.close(); await remember('data', d); await openDir(d); } }) }, 'Restore from a backup'))),
    h('p', {}, h('button', { type: 'button', class: 'link', onclick: () => choose(st) }, 'Use a different folder')));
  pw.focus();
}

async function choose(current = null) {
  try {
    const dir = await window.showDirectoryPicker({ id: 'data', mode: 'readwrite' });
    if (/onedrive/i.test(dir.name) && !(await confirmBox('That looks like a OneDrive folder', 'Your data would be copied to Microsoft\'s cloud. Choose a different folder to keep it on this laptop only.', 'Use it anyway', true))) return;
    const st = new Store(dir);
    if (!(await st.exists())) {
      let other = 0; for await (const k of dir.keys()) if (k !== 'desktop.ini') other++;
      if (other && !(await confirmBox('This folder already has files in it', 'An empty folder is tidier and safer. Your existing files won\'t be touched.', 'Use it anyway'))) return;
    }
    await current?.close();
    await openDir(dir, true);
    await remember('data', dir);
    navigator.storage?.persist?.();
  } catch (e) { if (!cancelled(e)) toast(plainError(e)); }
}

async function openDir(dir, fresh = false, key = null) {
  const st = new Store(dir);
  st.key = key;
  if (!(await st.lock())) {
    front(h('h1', {}, 'Already open'), h('p', {}, 'The app is open in another window. Use that one, or close it and try again.'), h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: () => openDir(dir, fresh, key).catch((e) => trouble(dir, e)) }, 'Try again')));
    return;
  }
  try {
    if (await st.exists()) {
      if (!key && (await st.isLocked())) { passwordScreen(st, async (password) => { if (!st.held && !(await st.lock())) throw new Error('The app is open in another window. Use that one, or close it and try again.'); await st.unlock(password); await st.load(); opened(st); }); return; }
      await st.load();
    } else if (fresh) await st.create();
    else { const e = new Error('Your data file is not in that folder.'); e.gone = true; throw e; }
  } catch (e) { await st.close(); throw e; }
  opened(st);
}
// If locking or unlocking the files was cut short last time, finish it now.
function opened(st) { use(st); if (st.book.lockWork) finishLock(); }
async function lockNow() {
  if (isBusy()) { toast('Please wait for the backup to finish.'); return; }
  const st = S.store;
  try { await st.save(); } catch { return; }
  await st.close(); S.store = null; onDraw(() => {}); resetPhotos(); document.querySelector('.toast')?.remove();
  await openDir(st.dir).catch((e) => trouble(st.dir, e));
}
function use(st) { S.store = st; S.page = 'overview'; S.filter = 'todo'; S.search = ''; S.importing = null; resetPhotos(); st.onstatus = bars; onDraw(shell); refresh(); }

async function trouble(dir, e) {
  const st = new Store(dir);
  const useCopy = async (name) => { await st.useSnapshot(name); await openDir(dir, false, st.key); toast('Automatic copy restored.'); };
  let snaps = [];
  if (e.damaged || e.gone) snaps = await st.snapshots().catch(() => []);
  front(h('h1', {}, "I couldn't open your data"), h('p', {}, e.name === 'NotFoundError' ? `The folder \u201c${dir.name}\u201d has been moved, renamed or deleted.` : plainError(e)),
    snaps.length > 0 && h('div', { class: 'callout' }, h('p', {}, `There is an automatic copy from ${snaps[0].replace(/\D*(\d{4}-\d\d-\d\d).*/, '$1')}.`), h('button', { type: 'button', class: 'btn primary', onclick: async () => { try { await useCopy(snaps[0]); } catch (x) { if (x.locked) passwordScreen(st, async (password) => { await st.unlock(password, snaps[0]); await useCopy(snaps[0]); }); else toast(plainError(x)); } } }, 'Use that copy')),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: start }, 'Try again'), h('button', { type: 'button', class: 'btn', onclick: () => choose() }, 'Choose the folder'), h('button', { type: 'button', class: 'btn', onclick: () => restoreDialog({ done: async (d) => { await remember('data', d); await openDir(d); } }) }, 'Restore from a backup')));
}

async function trySample() {
  try { const st = await (await import('./sample.js')).openSample(); use(st); } catch (e) { toast(plainError(e)); }
}
async function closeFolder() {
  if (isBusy()) { toast('Please wait for the backup to finish.'); return; }
  const st = S.store;
  if (!st.sample) { try { await st.save(); } catch { return; } await forget('data'); }
  await st.close(); S.store = null; onDraw(() => {}); await start();
}

// ---------- installing and updating ----------
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installPrompt = e; if (S.store) refresh(); else if (document.querySelector('.front h1')?.textContent.startsWith('Your side')) welcome(); });
window.addEventListener('appinstalled', () => { S.installPrompt = null; if (S.store) refresh(); });
async function install() { const p = S.installPrompt; if (!p) return; S.installPrompt = null; await p.prompt(); }

window.addEventListener('beforeunload', (e) => { if ((S.store && !S.store.sample && (S.store.status !== 'saved' || S.store.converting)) || isBusy()) e.preventDefault(); });
// A file dropped outside a drop area would otherwise replace the app with that file.
for (const ev of ['dragover', 'drop']) window.addEventListener(ev, (e) => e.preventDefault());

let updating = false;
async function update() {
  if (isBusy()) { toast('Please wait for the backup to finish.'); return; }
  if (S.store && !S.store.sample) { try { await S.store.save(); } catch { return; } }
  updating = true; S.updateReady.postMessage('update');
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (updating) location.reload(); });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    const ready = (w) => { if (w && navigator.serviceWorker.controller) { S.updateReady = w; bars(); } };
    ready(reg.waiting);
    reg.addEventListener('updatefound', () => { const w = reg.installing; w.addEventListener('statechange', () => { if (w.state === 'installed') ready(w); }); });
  }).catch(() => {});
}
start();
