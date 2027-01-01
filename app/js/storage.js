// Reading and writing the data folder on the laptop. Nothing here talks to the internet.
import { openBook, newBook } from './ledger.js';
import { today, fyOf, fyFileLabel, slug, newId } from './core.js';
import { isLocked, makeLock, changeLock, checkPassword, unlock, seal, unseal, lockedWith, dec } from './lock.js';

const FILE = 'finances.json';
const KEEP_DAYS = 30;

// ---------- remembering which folders were chosen ----------
// Only the folder "handles" are kept in the browser, never the data.
function idb(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('jt-finances', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('handles');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('handles', mode);
      const req = run(tx.objectStore('handles'));
      tx.oncomplete = () => { db.close(); resolve(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
    };
  });
}
export const remember = (name, handle) => idb('readwrite', (s) => s.put(handle, name));
export const recallHandle = (name) => idb('readonly', (s) => s.get(name));
export const forget = (name) => idb('readwrite', (s) => s.delete(name));

export async function allowed(handle, mode = 'readwrite', ask = false) {
  if (!handle.queryPermission) return true;
  if ((await handle.queryPermission({ mode })) === 'granted') return true;
  return ask ? (await handle.requestPermission({ mode })) === 'granted' : false;
}

// ---------- small file helpers ----------
const bytesOf = async (file) => new Uint8Array(await file.arrayBuffer());
export async function readBytes(dir, name) { return bytesOf(await (await dir.getFileHandle(name)).getFile()); }
export async function writeFile(dir, name, data) { return replaceFile(await dir.getFileHandle(name, { create: true }), data); }
async function replaceFile(handle, data) {
  const w = await handle.createWritable();
  // The real file is only replaced when close() succeeds, so a crash can't leave half a file.
  try { await w.write(data); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
}
export async function folderAt(root, parts, create = false) {
  let d = root;
  for (const p of parts) d = await d.getDirectoryHandle(p, { create });
  return d;
}
export async function* filesIn(dir, prefix = '', depth = 6) {
  for await (const [name, h] of dir.entries()) {
    if (h.kind === 'file') { if (!name.endsWith('.crswap')) yield { path: prefix + name, name, handle: h }; }
    else if (depth > 0) yield* filesIn(h, `${prefix}${name}/`, depth - 1);
  }
}
const missing = (e) => e?.name === 'NotFoundError';

// ---------- the store ----------
export class Store {
  constructor(dir, { sample = false } = {}) {
    this.dir = dir; this.sample = sample; this.book = null;
    this.status = 'saved'; this.error = null; this.onstatus = () => {};
    this.key = null; // set while a password is on, see lock.js. The password itself is never kept.
    this.converting = false;
    this._stamp = null; this._running = null; this._again = false; this._snapDay = null; this._release = null;
  }

  // Two windows writing the same file would overwrite each other, so only one may open it.
  async lock() {
    return new Promise((resolve) => {
      this._freed = navigator.locks.request(this.sample ? 'jtf-sample' : 'jtf-book', { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(false); return undefined; }
        resolve(true);
        return new Promise((r) => { this._release = r; });
      });
    });
  }
  // Wait for this before opening the same folder again: the browser lets go a moment later.
  async close() { if (!this._release) return; this._release(); this._release = null; await this._freed; }
  get held() { return !!this._release; }

  async exists() { try { await this.dir.getFileHandle(FILE); return true; } catch (e) { if (missing(e)) return false; throw e; } }

  async load() {
    const file = await (await this.dir.getFileHandle(FILE)).getFile();
    const bytes = await bytesOf(file);
    let raw;
    try { raw = JSON.parse(dec.decode(await unseal(this.key, bytes))); } catch (x) {
      if (x.locked) throw Object.assign(new Error('Your data is locked. Close the app, open it again and type your password.'), { locked: true });
      if (x.newer) throw x;
      const e = new Error('Your data file is damaged and could not be read.'); e.damaged = true; throw e;
    }
    this.book = openBook(raw);
    if (!isLocked(bytes)) this.key = null;
    this._stamp = file.lastModified;
    this._set('saved');
    // It opened properly, so this is a good moment for today's safety copy.
    await this._snapshot(file).catch(() => {});
    return this.book;
  }
  async create() { this.book = newBook(); await this.save(); return this.book; }

  _set(status, error = null) { this.status = status; this.error = error; this.onstatus(this); }

  // Saves one at a time. Changes made during a save trigger one more afterwards.
  save() {
    if (this._running) { this._again = true; return this._running; }
    this._set('saving');
    this._running = (async () => {
      try {
        do { this._again = false; await this._write(); } while (this._again);
        this._running = null; this._set('saved');
      } catch (e) { this._running = null; this._again = false; this._set('failed', e); throw e; }
    })();
    return this._running;
  }
  async _write() {
    if (this._stamp !== null) {
      const now = await (await this.dir.getFileHandle(FILE)).getFile();
      if (now.lastModified !== this._stamp) {
        const e = new Error('The data file was changed by something else since you opened it.'); e.changed = true; throw e;
      }
      await this._snapshot(now);
    }
    await writeFile(this.dir, FILE, await seal(this.key, JSON.stringify(this.book, null, 1)));
    this._stamp = (await (await this.dir.getFileHandle(FILE)).getFile()).lastModified;
  }

  // Once a day, before anything changes, keep a copy of how things were.
  async _snapshot(file) {
    const day = today();
    if (this._snapDay === day) return;
    const h = await folderAt(this.dir, ['history'], true);
    const name = `finances-${day}.json`;
    let there = true;
    try { await h.getFileHandle(name); } catch (e) { if (!missing(e)) throw e; there = false; }
    if (!there) await writeFile(h, name, await bytesOf(file)); // copied as it is, so a locked file stays locked
    const old = [];
    for await (const n of h.keys()) if (/^finances-\d{4}-\d\d-\d\d\.json$/.test(n)) old.push(n);
    for (const n of old.sort().slice(0, -KEEP_DAYS)) await h.removeEntry(n);
    this._snapDay = day;
  }
  async snapshots() {
    try {
      const h = await folderAt(this.dir, ['history']); const out = [];
      for await (const n of h.keys()) if (n.endsWith('.json')) out.push(n);
      return out.sort().reverse();
    } catch (e) { if (missing(e)) return []; throw e; }
  }
  // Put an earlier copy back. The current file is kept beside it, whatever state it is in.
  async useSnapshot(name) {
    const h = await folderAt(this.dir, ['history']);
    const plain = await unseal(this.key, await readBytes(h, name));
    openBook(JSON.parse(dec.decode(plain)));
    try { await writeFile(h, `replaced-${Date.now()}.json`, await readBytes(this.dir, FILE)); } catch (e) { if (!missing(e)) throw e; }
    await writeFile(this.dir, FILE, await seal(this.key, plain));
    this._stamp = null;
    return this.load();
  }

  // ---------- the password ----------
  async isLocked() { try { return isLocked(await readBytes(this.dir, FILE)); } catch (e) { if (missing(e)) return false; throw e; } }
  // Opens the lock with the password. snapshot: use an automatic copy when the main file is damaged.
  async unlock(password, snapshot = null) {
    this.key = await unlock(password, await readBytes(snapshot ? await folderAt(this.dir, ['history']) : this.dir, snapshot || FILE));
  }
  seal(data) { return seal(this.key, data); }

  /* Turning the password on, changing it and turning it off all rewrite files one by one, and
     book.lockWork records that the job is under way. The main file goes first when locking and last when
     unlocking, so whenever it stops, everything still opens and the job can be finished later. */
  setPassword(password, onProgress) { return this._relock(() => makeLock(password), onProgress); }
  changePassword(old, password, onProgress) { return this._relock(() => changeLock(this.key, old, password), onProgress); }
  async _relock(make, onProgress) {
    this.converting = true;
    try {
      const before = this.key;
      const next = await make();
      this.key = next; this.book.lockWork = 'on';
      try { await this.save(); } catch (e) { this.key = before; delete this.book.lockWork; throw e; }
      return await this._finish(onProgress);
    } finally { this.converting = false; }
  }
  async removePassword(password, onProgress) {
    this.converting = true;
    try {
      await checkPassword(this.key, password);
      this.book.lockWork = 'off';
      try { await this.save(); } catch (e) { delete this.book.lockWork; throw e; }
      return await this._finish(onProgress);
    } finally { this.converting = false; }
  }
  async finishLockWork(onProgress) {
    this.converting = true;
    try { return await this._finish(onProgress); } finally { this.converting = false; }
  }
  async _finish(onProgress = () => {}) {
    const work = this.book.lockWork, files = [];
    for (const name of ['receipts', 'invoices', 'history']) {
      try { for await (const f of filesIn(await this.dir.getDirectoryHandle(name))) files.push(f.handle); } catch (e) { if (!missing(e)) throw e; }
    }
    let done = 0, skipped = 0;
    for (const handle of files) {
      const bytes = await bytesOf(await handle.getFile());
      try {
        if (work === 'on' ? !lockedWith(this.key, bytes) : isLocked(bytes)) {
          const plain = await unseal(this.key, bytes);
          await replaceFile(handle, work === 'on' ? await seal(this.key, plain) : plain);
        }
      } catch (e) { if (!e.damaged && !e.locked) throw e; skipped++; } // already unreadable, so leave it alone
      onProgress(++done / files.length);
    }
    const key = this.key;
    if (work === 'off') this.key = null;
    delete this.book.lockWork;
    try { await this.save(); } catch (e) { this.key = key; this.book.lockWork = work; throw e; }
    return { skipped };
  }

  // ---------- receipts ----------
  async addReceipt(t, file) {
    const bytes = await file.arrayBuffer();
    const hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) => b.toString(16).padStart(2, '0')).join('');
    if (t.receipts.some((r) => r.hash === hash)) return { same: t };
    const other = this.book.transactions.find((x) => x.receipts.some((r) => r.hash === hash));
    const year = fyFileLabel(fyOf(t.date));
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1] || 'jpg').toLowerCase();
    const name = `${t.date}_${slug(t.desc) || 'receipt'}_${newId().slice(0, 5)}.${ext}`;
    const dir = await folderAt(this.dir, ['receipts', year], true);
    const stored = await seal(this.key, bytes);
    await writeFile(dir, name, stored);
    const check = await (await dir.getFileHandle(name)).getFile();
    if (check.size !== stored.byteLength) throw new Error('The receipt did not copy across properly. Please try again.');
    t.receipts.push({ path: `receipts/${year}/${name}`, name: file.name, type: file.type || '', size: file.size, hash });
    return { other };
  }
  // Keeps the PDF exactly as it was sent. Returns what the invoice needs to find it again.
  async addInvoicePdf(inv, name, bytes) {
    const year = fyFileLabel(fyOf(inv.date)), file = `${slug(inv.number) || 'invoice'}_${newId().slice(0, 5)}.pdf`;
    const dir = await folderAt(this.dir, ['invoices', year], true), stored = await seal(this.key, bytes);
    await writeFile(dir, file, stored);
    if ((await (await dir.getFileHandle(file)).getFile()).size !== stored.byteLength) throw new Error('The invoice PDF did not save properly. Please try again.');
    return { path: `invoices/${year}/${file}`, name, type: 'application/pdf', size: bytes.byteLength };
  }
  // A receipt or an invoice PDF.
  async receiptFile(r) {
    const parts = r.path.split('/');
    const dir = await folderAt(this.dir, parts.slice(0, -1));
    const file = await (await dir.getFileHandle(parts.at(-1))).getFile();
    return this.openFile(file);
  }
  // Any file from the data folder, unlocked if it needs to be.
  async openFile(file) {
    const bytes = await bytesOf(file);
    return isLocked(bytes) ? new Blob([await unseal(this.key, bytes)]) : file;
  }
}
