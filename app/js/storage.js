// Reading and writing the data folder on the laptop. Nothing here talks to the internet.
import { openBook, newBook } from './ledger.js';
import { today, fyOf, fyFileLabel, slug, newId } from './core.js';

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
export async function readText(dir, name) { return (await (await dir.getFileHandle(name)).getFile()).text(); }
export async function writeFile(dir, name, data) {
  const w = await (await dir.getFileHandle(name, { create: true })).createWritable();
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
    this._stamp = null; this._running = null; this._again = false; this._snapDay = null; this._release = null;
  }

  // Two windows writing the same file would overwrite each other, so only one may open it.
  async lock() {
    return new Promise((resolve) => {
      navigator.locks.request(this.sample ? 'jtf-sample' : 'jtf-book', { ifAvailable: true }, (lock) => {
        if (!lock) { resolve(false); return undefined; }
        resolve(true);
        return new Promise((r) => { this._release = r; });
      });
    });
  }
  close() { this._release?.(); this._release = null; }

  async exists() { try { await this.dir.getFileHandle(FILE); return true; } catch (e) { if (missing(e)) return false; throw e; } }

  async load() {
    const file = await (await this.dir.getFileHandle(FILE)).getFile();
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { const e = new Error('Your data file is damaged and could not be read.'); e.damaged = true; throw e; }
    this.book = openBook(raw);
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
    await writeFile(this.dir, FILE, JSON.stringify(this.book, null, 1));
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
    if (!there) await writeFile(h, name, await file.text());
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
    const text = await readText(h, name);
    openBook(JSON.parse(text));
    try { await writeFile(h, `replaced-${Date.now()}.json`, await readText(this.dir, FILE)); } catch (e) { if (!missing(e)) throw e; }
    await writeFile(this.dir, FILE, text);
    this._stamp = null;
    return this.load();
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
    await writeFile(dir, name, bytes);
    const check = await (await dir.getFileHandle(name)).getFile();
    if (check.size !== bytes.byteLength) throw new Error('The receipt did not copy across properly. Please try again.');
    t.receipts.push({ path: `receipts/${year}/${name}`, name: file.name, type: file.type || '', size: file.size, hash });
    return { other };
  }
  async receiptFile(r) {
    const parts = r.path.split('/');
    const dir = await folderAt(this.dir, parts.slice(0, -1));
    return (await dir.getFileHandle(parts.at(-1))).getFile();
  }
}
