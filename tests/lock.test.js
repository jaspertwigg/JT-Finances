import test from 'node:test';
import assert from 'node:assert/strict';
import { Store, readBytes } from '../app/js/storage.js';
import { isLocked, seal, unseal, makeLock, unlock } from '../app/js/lock.js';
import { writeBackup, readBackup, restoreBackup } from '../app/js/backup.js';
import { newTransaction } from '../app/js/ledger.js';
import { today } from '../app/js/core.js';

// A pretend folder. disk.failAt makes the nth write from now fail, as if the laptop died there.
const disk = { writes: 0, failAt: Infinity, clock: 1 };
class FileH {
  kind = 'file'; bytes = new Uint8Array(); when = 0;
  constructor(name) { this.name = name; }
  async getFile() { const f = new Blob([this.bytes]); f.lastModified = this.when; f.name = this.name; return f; }
  async createWritable() {
    const parts = [];
    return {
      write: async (d) => { parts.push(typeof d === 'string' ? d : new Uint8Array(d).slice()); }, abort: async () => {},
      close: async () => { if (++disk.writes >= disk.failAt) throw new Error('power cut'); this.bytes = new Uint8Array(await new Blob(parts).arrayBuffer()); this.when = disk.clock++; },
    };
  }
}
class Dir {
  kind = 'directory'; kids = new Map();
  async _get(name, create, Kind) {
    if (!this.kids.has(name)) { if (!create) throw new DOMException('', 'NotFoundError'); this.kids.set(name, new Kind(name)); }
    return this.kids.get(name);
  }
  getFileHandle(n, { create } = {}) { return this._get(n, create, FileH); }
  getDirectoryHandle(n, { create } = {}) { return this._get(n, create, Dir); }
  async removeEntry(n) { this.kids.delete(n); }
  async* entries() { yield* [...this.kids]; }
  async* keys() { yield* [...this.kids.keys()]; }
  copy() { const d = new Dir(); for (const [n, k] of this.kids) { if (k.kind === 'directory') d.kids.set(n, k.copy()); else { const f = new FileH(n); f.bytes = k.bytes; f.when = k.when; d.kids.set(n, f); } } return d; }
  all(prefix = '') { return [...this.kids].flatMap(([n, k]) => (k.kind === 'directory' ? k.all(`${prefix}${n}/`) : [[prefix + n, k.bytes]])); }
}
const PW = 'correct horse battery', NEW = 'another long password';
const photo = (n) => { const f = new Blob([new Uint8Array(5000).fill(n)], { type: 'image/jpeg' }); f.name = `r${n}.jpg`; return f; };
async function folder() {
  Object.assign(disk, { writes: 0, failAt: Infinity });
  const dir = new Dir(), st = new Store(dir);
  await st.create(); await st.load();
  for (const n of [1, 2]) { const t = newTransaction({ desc: `cost ${n}`, amount: -100 * n }); await st.addReceipt(t, photo(n)); st.book.transactions.push(t); }
  const inv = { id: 'i', number: 'T-1', date: today(), total: 1 }; inv.pdf = await st.addInvoicePdf(inv, 'T-1.pdf', new Uint8Array(300).fill(7)); st.book.invoices.push(inv);
  await st.save();
  return { dir, st };
}
async function reopen(dir, ...passwords) {
  const st = new Store(dir);
  if (await st.isLocked()) {
    for (const p of passwords) { try { await st.unlock(p); break; } catch (e) { if (!e.wrong) throw e; } }
    assert.ok(st.key, 'one of the passwords opens it');
  }
  await st.load(); return st;
}
async function intact(st) {
  assert.deepEqual(st.book.transactions.map((t) => t.desc), ['cost 1', 'cost 2']);
  for (const [i, t] of st.book.transactions.entries()) assert.deepEqual(new Uint8Array(await (await st.receiptFile(t.receipts[0])).arrayBuffer()), new Uint8Array(5000).fill(i + 1));
  assert.deepEqual(new Uint8Array(await (await st.receiptFile(st.book.invoices[0].pdf)).arrayBuffer()), new Uint8Array(300).fill(7));
}
const lockedCount = (dir) => dir.all().filter(([, b]) => isLocked(b)).length;

test('a locked file opens only with its password, and changes are noticed', async () => {
  const lock = await makeLock(PW), sealed = await seal(lock, 'hello');
  assert.equal(new TextDecoder().decode(await unseal(await unlock(PW, sealed), sealed)), 'hello');
  await assert.rejects(unlock('wrong password!', sealed), (e) => e.wrong);
  const bad = sealed.slice(); bad[bad.length - 1] ^= 1;
  await assert.rejects(unseal(lock, bad), (e) => e.damaged);
  await assert.rejects(unlock(PW, sealed.slice(0, 40)), (e) => e.damaged);
  await assert.rejects(unseal(await makeLock(PW), sealed), (e) => e.locked);
});
test('password on, changed and off: everything stays readable', async () => {
  const { dir, st } = await folder(), files = dir.all().length;
  assert.equal(lockedCount(dir), 0);
  await st.setPassword(PW); await intact(st);
  assert.equal(lockedCount(dir), files); // figures, receipts and automatic copies
  for (const [, b] of dir.all()) assert.ok(!new TextDecoder().decode(b).includes('cost 1'));
  await intact(await reopen(dir, PW));
  await assert.rejects(new Store(dir).load(), (e) => e.locked);
  const again = await reopen(dir, PW);
  await assert.rejects(again.changePassword('not the password', NEW), (e) => e.wrong);
  assert.equal(again.book.lockWork, undefined);
  await again.changePassword(PW, NEW);
  for (const [, b] of dir.all()) await assert.rejects(unlock(PW, b), (e) => e.wrong);
  const third = await reopen(dir, NEW); await intact(third);
  await assert.rejects(third.removePassword(PW), (e) => e.wrong);
  await third.removePassword(NEW);
  assert.equal(lockedCount(dir), 0); await intact(await reopen(dir));
});
test('stopping at any point loses nothing and the job can be finished', async () => {
  for (const job of ['on', 'change', 'off']) {
    const start = await folder();
    if (job !== 'on') await start.st.setPassword(PW);
    const run = (st) => (job === 'on' ? st.setPassword(PW) : job === 'off' ? st.removePassword(PW) : st.changePassword(PW, NEW));
    let stops = 0;
    for (let n = 1; ; n++) {
      const dir = start.dir.copy(), st = await reopen(dir, PW);
      Object.assign(disk, { writes: 0, failAt: n });
      let failed = false;
      try { await run(st); } catch (e) { assert.equal(e.message, 'power cut'); failed = true; }
      disk.failAt = Infinity;
      if (!failed) break;
      stops++;
      const back = await reopen(dir, NEW, PW); await intact(back);
      if (back.book.lockWork) await back.finishLockWork();
      else if (n > 1) assert.fail('an unfinished job was forgotten');
      await intact(back); await intact(await reopen(dir, NEW, PW));
      if (n > 1) assert.equal(lockedCount(dir), job === 'off' ? 0 : dir.all().length);
    }
    assert.ok(stops >= 5, `${job}: ${stops}`);
  }
});
test('automatic copies still rescue a damaged data file', async () => {
  const { dir, st } = await folder(); await st.setPassword(PW);
  const main = await dir.getFileHandle('finances.json'); main.bytes = main.bytes.slice(0, -5);
  await assert.rejects(reopen(dir, PW), (e) => e.damaged);
  const fix = new Store(dir), name = `finances-${today()}.json`;
  await assert.rejects(fix.useSnapshot(name), (e) => e.locked);
  await fix.unlock(PW, name); await fix.useSnapshot(name);
  assert.ok(isLocked(await readBytes(dir, 'finances.json')));
});
test('backups do not depend on the app password', async () => {
  const { dir, st } = await folder(), drive = new Dir(), take = async (s) => { const r = await writeBackup({ store: s, target: drive, password: 'backup password 1' }); assert.deepEqual([r.attached, r.lost], [3, 0]); const f = await (await drive.getFileHandle(r.name)).getFile(); drive.kids.clear(); return f; };
  const older = await take(st);
  await st.setPassword(PW);
  const newer = await take(st);
  for (const file of [older, newer]) {
    await readBackup({ file, password: 'backup password 1' });
    const empty = new Dir(); await restoreBackup({ file, password: 'backup password 1', dir: empty });
    assert.equal(lockedCount(empty), 0); await intact(await reopen(empty));
    // Restoring inside the locked app keeps everything locked.
    await restoreBackup({ file, password: 'backup password 1', dir, seal: (b) => st.seal(b) });
    await st.load(); await intact(st); assert.equal(lockedCount(dir), dir.all().length);
  }
  // A receipt that can't be read is reported, not hidden, and doesn't stop the backup.
  const [y] = (await dir.getDirectoryHandle('receipts')).kids.values(); [...y.kids.values()][0].bytes = (await seal(await makeLock('x'), 'y'));
  const r = await writeBackup({ store: st, target: drive, password: 'backup password 1' });
  assert.deepEqual([r.attached, r.lost], [2, 1]);
});
