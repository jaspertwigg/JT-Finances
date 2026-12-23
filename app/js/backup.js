/* Password-protected backups: one file holding the data file and every receipt.

   Layout: "JTFBK1\n" | header length (4 bytes) | header JSON | sealed pieces...
   Each piece: length (4 bytes) | AES-256-GCM ciphertext. The key comes from the password by
   PBKDF2-SHA-256 with a new random salt per backup, so the counter used as the IV never repeats
   for a key. The header and the piece number are authenticated with every piece, and the last
   piece is a closing record, so changed, reordered or cut-off files are always detected.
   Inside a piece: 'F' starts a file, 'D' is file data, 'E' ends the backup. */
import { filesIn, folderAt, writeFile } from './storage.js';
import { openBook } from './ledger.js';

const MAGIC = new TextEncoder().encode('JTFBK1\n');
const PIECE = 4 * 1024 * 1024;
const ROUNDS = 600000;
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = (u8) => btoa(String.fromCharCode(...u8));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function baseKey(password) {
  return crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey', 'deriveBits']);
}
async function fileKey(password, salt, rounds) {
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, await baseKey(password), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

// A check value lets the app notice a mistyped password before making a backup nobody can open.
export async function makeCheck(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: b64(salt), rounds: ROUNDS, value: await checkValue(password, salt, ROUNDS) };
}
async function checkValue(password, salt, rounds) {
  return b64(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, await baseKey(password), 256)));
}
export const matchesCheck = async (password, c) => (await checkValue(password, unb64(c.salt), c.rounds)) === c.value;

function ivFor(n) { const iv = new Uint8Array(12); new DataView(iv.buffer).setUint32(8, n); return iv; }
function aadFor(header, n) { const a = new Uint8Array(header.length + 4); a.set(header); new DataView(a.buffer).setUint32(header.length, n); return a; }
const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; };
function tagged(tag, bytes) { const o = new Uint8Array(bytes.length + 1); o[0] = tag.charCodeAt(0); o.set(bytes, 1); return o; }

export const backupName = (now = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `JT-Finances-backup-${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}.jtfbackup`;
};

export async function writeBackup({ store, target, password, onProgress = () => {} }) {
  const files = [];
  const data = new Blob([JSON.stringify(store.book, null, 1)], { type: 'application/json' });
  files.push({ path: 'finances.json', file: data });
  try {
    const dir = await store.dir.getDirectoryHandle('receipts');
    for await (const f of filesIn(dir, 'receipts/')) files.push({ path: f.path, file: await f.handle.getFile() });
  } catch (e) { if (e.name !== 'NotFoundError') throw e; }
  const paths = new Set(files.map((f) => f.path));
  const lost = store.book.transactions.flatMap((t) => t.receipts).filter((r) => !paths.has(r.path)).length;

  const total = files.reduce((a, f) => a + f.file.size, 0);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const created = new Date();
  const header = enc.encode(JSON.stringify({ v: 1, salt: b64(salt), rounds: ROUNDS, created: created.toISOString() }));
  const key = await fileKey(password, salt, ROUNDS);
  const name = backupName(created);
  const handle = await target.getFileHandle(name, { create: true });
  let out;
  try {
    out = await handle.createWritable();
    let n = 0, done = 0;
    const seal = async (plain) => {
      const c = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: ivFor(n), additionalData: aadFor(header, n) }, key, plain));
      n++;
      await out.write(u32(c.length)); await out.write(c);
    };
    await out.write(MAGIC); await out.write(u32(header.length)); await out.write(header);
    for (const f of files) {
      await seal(tagged('F', enc.encode(JSON.stringify({ path: f.path, size: f.file.size }))));
      for (let at = 0; at < f.file.size; at += PIECE) {
        const part = new Uint8Array(await f.file.slice(at, at + PIECE).arrayBuffer());
        await seal(tagged('D', part));
        done += part.length; onProgress('Writing', total ? done / total : 1);
      }
    }
    await seal(tagged('E', enc.encode(JSON.stringify({ files: files.length, bytes: total }))));
    await out.close(); out = null;
    // Read it all back from the drive with the password. A backup that can't be opened isn't one.
    const check = await readBackup({ file: await handle.getFile(), password, onProgress: (f) => onProgress('Checking', f) });
    if (check.files !== files.length || check.bytes !== total) throw new Error('The backup did not read back correctly.');
  } catch (e) {
    if (out) await out.abort().catch(() => {});
    await target.removeEntry(name).catch(() => {});
    throw e;
  }
  return { name, files: files.length, receipts: files.length - 1, bytes: total, lost, at: created.toISOString() };
}

const safePath = (p) => p === 'finances.json' || (/^receipts\/[^\\:*?"<>|]+$/.test(p) && !p.split('/').some((x) => x === '' || x === '.' || x === '..'));

// Opens and checks a whole backup. onFile (optional) receives each file's writer callbacks.
export async function readBackup({ file, password, onProgress = () => {}, onFile = null }) {
  const bad = (m) => new Error(m);
  const bytesAt = async (a, len) => {
    if (a + len > file.size) throw bad('This backup file is incomplete. Try an earlier one.');
    return new Uint8Array(await file.slice(a, a + len).arrayBuffer());
  };
  const num = (u8) => new DataView(u8.buffer).getUint32(0);
  if (file.size < MAGIC.length + 4 || dec.decode(await bytesAt(0, MAGIC.length)) !== dec.decode(MAGIC)) throw bad('This is not a JT Finances backup file.');
  let at = MAGIC.length;
  const hlen = num(await bytesAt(at, 4)); at += 4;
  if (hlen > 4096) throw bad('This backup file is damaged. Try an earlier one.');
  const header = await bytesAt(at, hlen); at += hlen;
  let meta;
  try { meta = JSON.parse(dec.decode(header)); } catch { throw bad('This backup file is damaged. Try an earlier one.'); }
  if (meta.v !== 1) throw bad('This backup was made by a newer version of the app.');
  if (!(meta.rounds >= 100000 && meta.rounds <= 10000000)) throw bad('This backup file is damaged. Try an earlier one.');
  const key = await fileKey(password, unb64(meta.salt), meta.rounds);
  let n = 0, files = 0, bytes = 0, current = null, ended = null;
  const finish = async () => { if (current) { if (current.got !== current.size) throw bad('This backup file is damaged. Try an earlier one.'); await current.sink?.close(); current = null; } };
  try {
    while (!ended) {
      const len = num(await bytesAt(at, 4)); at += 4;
      if (len > PIECE + 1024) throw bad('This backup file is damaged. Try an earlier one.');
      const sealed = await bytesAt(at, len); at += len;
      let plain;
      try {
        plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: ivFor(n), additionalData: aadFor(header, n) }, key, sealed));
      } catch { throw bad(n === 0 ? 'That password does not open this backup.' : 'This backup file is damaged. Try an earlier one.'); }
      n++;
      const tag = String.fromCharCode(plain[0]), body = plain.subarray(1);
      if (tag === 'F') {
        await finish();
        const f = JSON.parse(dec.decode(body));
        if (!safePath(f.path)) throw bad('This backup contains an unexpected file.');
        current = { size: f.size, got: 0, sink: onFile ? await onFile(f) : null }; files++;
      } else if (tag === 'D') { current.got += body.length; bytes += body.length; await current.sink?.write(body); onProgress(at / file.size); }
      else if (tag === 'E') { await finish(); ended = JSON.parse(dec.decode(body)); }
    }
  } catch (e) { await current?.sink?.abort?.(); throw e; }
  if (at !== file.size || ended.files !== files || ended.bytes !== bytes) throw bad('This backup file is damaged. Try an earlier one.');
  return { files, bytes, created: meta.created };
}

// Checks the whole backup first, then writes. finances.json goes last, so a restore that stops halfway changes no figures.
export async function restoreBackup({ file, password, dir, onProgress = () => {} }) {
  await readBackup({ file, password, onProgress: (f) => onProgress('Checking', f) });
  const parts = [];
  const made = await readBackup({
    file, password, onProgress: (f) => onProgress('Restoring', f),
    onFile: async (f) => {
      if (f.path === 'finances.json') return { write: async (b) => { parts.push(b.slice()); }, close: async () => {} };
      const p = f.path.split('/');
      const d = await folderAt(dir, p.slice(0, -1), true);
      return (await d.getFileHandle(p.at(-1), { create: true })).createWritable();
    },
  });
  const book = openBook(JSON.parse(await new Blob(parts).text()));
  book.backup.last = { at: made.created, name: file.name };
  try {
    const old = await (await dir.getFileHandle('finances.json')).getFile();
    await writeFile(await folderAt(dir, ['history'], true), `before-restore-${Date.now()}.json`, await old.text());
  } catch (e) { if (e.name !== 'NotFoundError') throw e; }
  await writeFile(dir, 'finances.json', JSON.stringify(book, null, 1));
  return { ...made, transactions: book.transactions.length };
}
