import { h, toast, field, dialog, confirmBox, plainError, cancelled } from '../dom.js';
import { S, book, commit, refresh } from '../state.js';
import { plural } from '../core.js';
import { backupDue } from '../ledger.js';
import { remember, recallHandle, allowed, readBytes } from '../storage.js';
import { makeCheck, matchesCheck, writeBackup, restoreBackup } from '../backup.js';
import { isLocked } from '../lock.js';
import { page, notice, account } from './parts.js';

const slot = () => (S.store.sample ? 'sample-backup' : 'backup');
let loaded = null, busy = false;
const size = (n) => (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);
export const isBusy = () => busy;

export function backup() {
  if (loaded !== S.store) { loaded = S.store; S.backupDir = null; recallHandle(slot()).then((d) => { S.backupDir = d || null; drawFolder(); }).catch(() => {}); }
  const b = book(), first = !b.backup.check, due = backupDue(b), last = b.backup.last;
  const pw = h('input', { type: 'password', name: 'password', autocomplete: first ? 'new-password' : 'current-password', id: 'pw' });
  const pw2 = h('input', { type: 'password', name: 'password-again', autocomplete: 'new-password' });
  const err = h('p', { class: 'error', role: 'alert' });
  const bar = h('progress', { max: '1', value: '0', hidden: true, 'aria-label': 'Backup progress' });
  const step = h('p', { class: 'hint', role: 'status' });
  const btn = h('button', { type: 'submit', class: 'btn primary' }, 'Back up now');

  async function run(e) {
    e.preventDefault(); err.textContent = '';
    if (busy) return;
    const password = pw.value;
    if (first) {
      if (password.length < 12) { err.textContent = 'Use at least 12 characters. Four random words work well.'; return; }
      if (password !== pw2.value) { err.textContent = "The two passwords don't match."; return; }
    } else if (!password) { err.textContent = 'Type your backup password.'; return; }
    busy = true; btn.disabled = true;
    try {
      let dir = S.backupDir;
      if (!dir) { dir = await window.showDirectoryPicker({ id: 'backup', mode: 'readwrite' }); }
      if (!(await allowed(dir, 'readwrite', true))) throw new DOMException('', 'NotAllowedError');
      if (await dir.isSameEntry(S.store.dir) || (await S.store.dir.resolve(dir))) throw new Error('That folder is inside your data folder. Choose a folder on your external drive instead.');
      step.textContent = 'Checking your password\u2026';
      if (!first && !(await matchesCheck(password, b.backup.check))) throw new Error("That isn't the backup password you set. Nothing was written.");
      const check = first ? await makeCheck(password) : b.backup.check;
      await S.store.save();
      bar.hidden = false;
      const r = await writeBackup({ store: S.store, target: dir, password, onProgress: (what, f) => { step.textContent = `${what}\u2026`; bar.value = f; } });
      await remember(slot(), dir); S.backupDir = dir;
      busy = false;
      commit((bk) => { bk.backup.check = check; bk.backup.last = { at: r.at, name: r.name, size: r.bytes }; });
      toast(`Backed up and checked: your data and ${plural(r.attached, 'receipt or invoice file', 'receipt and invoice files')}.${r.lost ? ` ${plural(r.lost, 'file')} could not be found or read in your data folder.` : ''}`);
    } catch (e2) {
      busy = false; btn.disabled = false; bar.hidden = true; step.textContent = '';
      if (cancelled(e2)) return;
      if (e2?.name === 'NotFoundError') { err.textContent = "I can't find the backup folder. Plug in the drive and try again. If Windows has given the drive a new letter, choose the folder again."; again.hidden = false; } else err.textContent = plainError(e2);
    }
  }
  const change = async () => { try { const d = await window.showDirectoryPicker({ id: 'backup', mode: 'readwrite' }); await remember(slot(), d); S.backupDir = d; again.hidden = true; err.textContent = ''; drawFolder(); } catch (e) { if (!cancelled(e)) toast(plainError(e)); } };
  // Changed in place, because redrawing the page would wipe a password that has just been filled in.
  const folder = h('p', { class: 'hint' });
  function drawFolder() {
    folder.replaceChildren(...(S.backupDir ? [`Goes to the folder \u201c${S.backupDir.name}\u201d. `, h('button', { type: 'button', class: 'link', onclick: change }, 'Change folder')] : ["Plug in your drive. I'll ask you to choose a folder on it."]));
  }
  drawFolder();
  const again = h('button', { type: 'button', class: 'btn small', hidden: true, onclick: change }, 'Choose the folder again');
  const newPassword = async () => { if (await confirmBox('Change your backup password?', ['New backups will use the new password.', 'Backups you already made still need the old one, so keep it written down.'], 'Change it')) commit((bk) => { bk.backup.check = null; }); };

  return page('Backup', 'One locked file with all your figures, receipts and invoices, saved to your external drive.',
    due && notice('warn', due.never ? "You haven't made a backup yet." : `Your last backup was ${due.days} days ago.`),
    h('form', { class: 'panel narrow', onsubmit: run }, h('h2', {}, first ? 'Make your first backup' : 'Back up'),
      first && h('p', {}, 'Choose a password. Without it nobody can open the backup, including you, and it cannot be reset. Write it down and keep it somewhere safe, away from the drive.'),
      account('JT Finances backup'), field('Backup password', pw), first && field('Type it again', pw2), err, again,
      folder,
      bar, step, h('div', { class: 'actions' }, btn, !first && h('button', { type: 'button', class: 'btn quiet', onclick: newPassword }, 'Change password'))),
    last && h('p', {}, `Last backup: ${new Date(last.at).toLocaleString('en-AU', { dateStyle: 'medium', timeStyle: 'short' })}${last.size ? `, ${size(last.size)}` : ''}.`),
    h('section', { class: 'panel narrow' }, h('h2', {}, 'Restore from a backup'), h('p', {}, 'This replaces what is in the app now with what is in the backup. A copy of your current figures is kept in the history folder.'), h('button', { type: 'button', class: 'btn', onclick: () => restoreDialog({ dir: S.store.dir, done: async () => { await S.store.load(); refresh(); } }) }, 'Restore\u2026')),
    h('p', { class: 'hint' }, 'Keep records for at least five years. Unplug the drive when the backup is done, so a problem on the laptop can\'t reach it.'));
}

// dir: restore straight into this folder. Without it, the person chooses one.
export function restoreDialog({ dir, done }) {
  const file = h('input', { type: 'file', accept: '.jtfbackup' });
  const pw = h('input', { type: 'password', name: 'password', autocomplete: 'current-password' });
  const err = h('p', { class: 'error', role: 'alert' }), step = h('p', { class: 'hint', role: 'status' });
  const bar = h('progress', { max: '1', value: '0', hidden: true, 'aria-label': 'Restore progress' });
  const btn = h('button', { type: 'submit', class: 'btn primary' }, dir ? 'Restore' : 'Choose a folder and restore');
  const run = async (e) => {
    e.preventDefault(); err.textContent = '';
    const f = file.files[0];
    if (!f) { err.textContent = 'Choose the backup file on your drive.'; return; }
    if (!pw.value) { err.textContent = 'Type the password for this backup.'; return; }
    btn.disabled = true; busy = true;
    try {
      const to = dir || (await window.showDirectoryPicker({ id: 'data', mode: 'readwrite' }));
      let has = false, locked = false; try { locked = isLocked(await readBytes(to, 'finances.json')); has = true; } catch { /* empty folder */ }
      if (has && !(await confirmBox('Replace your current data?', 'Everything in the app will go back to how it was when this backup was made. Your current figures are kept in the history folder.' + (locked && !dir ? ' The restored data will have no app password until you turn one on again in Settings.' : ''), 'Replace', true))) return;
      bar.hidden = false;
      if (dir) await S.store.save().catch(() => {}); // restoring is also the way out when saving is failing
      const r = await restoreBackup({ file: f, password: pw.value, dir: to, seal: dir ? (b) => S.store.seal(b) : undefined, onProgress: (w, x) => { step.textContent = `${w}\u2026`; bar.value = x; } });
      await done(to); d.close();
      toast(`Restored ${plural(r.transactions, 'transaction')} and ${plural(r.files - 1, 'receipt or invoice file', 'receipt and invoice files')}.`);
    } catch (e2) { if (!cancelled(e2)) err.textContent = plainError(e2); } finally { btn.disabled = false; busy = false; bar.hidden = true; step.textContent = ''; }
  };
  const d = dialog('Restore from a backup', h('form', { onsubmit: run }, field('Backup file', file, 'It ends in .jtfbackup. Pick the newest date.'), account('JT Finances backup'), field('Backup password', pw), err, bar, step, h('div', { class: 'actions' }, btn)));
}
