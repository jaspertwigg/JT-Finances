/* The app password: locks each file in the data folder.

   A locked file: "JTFLK1\n" | header length (4 bytes) | header JSON | 12-byte IV | AES-256-GCM ciphertext.
   Files are locked with one random key. The header holds that key, itself locked with a key made from
   the password (PBKDF2-SHA-256). Every file carries its own header, so any one of them can be opened
   with the password alone and losing one file never costs the others. Changing the password only
   changes the headers. Files without the marker are read as they are, so a folder that is part way
   through being locked or unlocked always opens. */
const MAGIC = new TextEncoder().encode('JTFLK1\n');
export const ROUNDS = 600000;
export const enc = new TextEncoder(), dec = new TextDecoder();
export const b64 = (u8) => btoa(String.fromCharCode(...u8));
export const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
export const random = (n) => crypto.getRandomValues(new Uint8Array(n));
export const passwordBase = (password) => crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey', 'deriveBits']);
export async function passwordKey(password, salt, rounds) {
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, await passwordBase(password), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const problem = (message, flag) => Object.assign(new Error(message), { [flag]: true });
const damaged = () => problem('This file is damaged and could not be read.', 'damaged');
const importRaw = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);

export const isLocked = (bytes) => bytes.length >= MAGIC.length && MAGIC.every((b, i) => bytes[i] === b);

function parse(bytes) {
  const at = MAGIC.length + 4;
  try {
    const end = at + new DataView(bytes.buffer, bytes.byteOffset).getUint32(MAGIC.length);
    if (end + 28 > bytes.length) throw damaged();
    const header = bytes.slice(at, end), meta = JSON.parse(dec.decode(header));
    if (meta.v !== 1) throw problem('This file was locked by a newer version of the app.', 'newer');
    if (!(meta.rounds >= 100000 && meta.rounds <= 10000000)) throw damaged();
    return { header, meta, iv: bytes.subarray(end, end + 12), body: bytes.subarray(end + 12) };
  } catch (e) { throw e.newer ? e : damaged(); }
}

async function wrap(raw, kid, password) {
  const salt = random(16), iv = random(12);
  const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await passwordKey(password, salt, ROUNDS), raw));
  return { kid, key: await importRaw(raw), header: enc.encode(JSON.stringify({ v: 1, kid, salt: b64(salt), rounds: ROUNDS, iv: b64(iv), wrapped: b64(wrapped) })) };
}
async function unwrap(meta, password) {
  const key = await passwordKey(password, unb64(meta.salt), meta.rounds);
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(meta.iv) }, key, unb64(meta.wrapped))); } catch { throw problem("That password isn't right. Check Caps Lock and try again.", 'wrong'); }
}

// A "lock" is { kid, key, header }: enough to read and write files, but not to work out the password.
export const makeLock = (password) => wrap(random(32), b64(random(9)), password);
export async function unlock(password, lockedBytes) {
  const { header, meta } = parse(lockedBytes);
  return { kid: meta.kid, key: await importRaw(await unwrap(meta, password)), header };
}
export async function changeLock(lock, oldPassword, newPassword) {
  return wrap(await unwrap(JSON.parse(dec.decode(lock.header)), oldPassword), lock.kid, newPassword);
}
export const checkPassword = async (lock, password) => { await unwrap(JSON.parse(dec.decode(lock.header)), password); };

export async function seal(lock, data) {
  const plain = typeof data === 'string' ? enc.encode(data) : new Uint8Array(data);
  if (!lock) return plain;
  const iv = random(12), n = lock.header.length;
  const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: lock.header }, lock.key, plain));
  const out = new Uint8Array(MAGIC.length + 4 + n + 12 + body.length);
  out.set(MAGIC); new DataView(out.buffer).setUint32(MAGIC.length, n);
  out.set(lock.header, MAGIC.length + 4); out.set(iv, MAGIC.length + 4 + n); out.set(body, MAGIC.length + 16 + n);
  return out;
}
export async function unseal(lock, bytes) {
  if (!isLocked(bytes)) return bytes;
  const { header, meta, iv, body } = parse(bytes);
  if (!lock || lock.kid !== meta.kid) throw problem('This file is locked with a different password.', 'locked');
  try { return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: header }, lock.key, body)); } catch { throw damaged(); }
}
// Is this file already locked with exactly this password?
export const lockedWith = (lock, bytes) => isLocked(bytes) && b64(parse(bytes).header) === b64(lock.header);
