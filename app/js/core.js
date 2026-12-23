// Small, pure helpers: money, dates, CSV text, privacy masking.
// Money is always a whole number of cents. Dates are always 'YYYY-MM-DD' text.

export function parseMoney(input) {
  if (typeof input === 'number') return Number.isFinite(input) ? Math.round(input * 100) : null;
  let s = String(input ?? '').trim();
  if (!s) return null;
  let negative = false;
  if (/^\(.*\)$/.test(s)) { negative = true; s = s.slice(1, -1); }
  s = s.replace(/[$\s]|AUD/gi, '').replace(/\u2212/g, '-');
  if (s.startsWith('-')) { negative = !negative; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
  if (/,/.test(s)) {
    if (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) return null;
    s = s.replace(/,/g, '');
  }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (!m[1] && !m[2])) return null;
  const frac = (m[2] || '').padEnd(3, '0');
  let cents = Number(m[1] || 0) * 100 + Number(frac.slice(0, 2)) + (Number(frac[2]) >= 5 ? 1 : 0);
  if (!Number.isSafeInteger(cents)) return null;
  return negative && cents ? -cents : cents;
}

const money2 = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
const money0 = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD', maximumFractionDigits: 0 });
export const fmt = (cents) => money2.format((cents || 0) / 100).replace('-', '\u2212');
export const fmtWhole = (cents) => money0.format((cents || 0) / 100).replace('-', '\u2212');
export const plain = (cents) => ((cents || 0) / 100).toFixed(2);

// ---------- dates ----------
const pad = (n) => String(n).padStart(2, '0');
export function makeDate(y, m, d) {
  y = Number(y); m = Number(m); d = Number(d);
  if (y < 100) y += 2000;
  const t = new Date(Date.UTC(y, m - 1, d));
  if (!(y >= 2000 && y < 2100) || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// order: 'dmy' (Australian, the default) or 'mdy'
export function parseDate(input, order = 'dmy') {
  const s = String(input ?? '').trim();
  let m;
  if ((m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/.exec(s))) return makeDate(m[1], m[2], m[3]);
  if ((m = /^(\d{4})(\d{2})(\d{2})$/.exec(s))) return makeDate(m[1], m[2], m[3]);
  if ((m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4}|\d{2})(?:[T ].*)?$/.exec(s))) {
    return order === 'mdy' ? makeDate(m[3], m[1], m[2]) : makeDate(m[3], m[2], m[1]);
  }
  if ((m = /^(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ](\d{4}|\d{2})$/.exec(s))) {
    const i = MONTHS.indexOf(m[2].toLowerCase());
    return i < 0 ? null : makeDate(m[3], i + 1, m[1]);
  }
  return null;
}

// A date and time given in UTC, as the calendar date in Perth (UTC+8 all year).
export function utcToPerthDate(input) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?/.exec(String(input ?? '').trim());
  if (!m) return parseDate(input);
  const t = new Date(Date.UTC(+m[1], m[2] - 1, +m[3], +(m[4] || 0) + 8, +(m[5] || 0)));
  return makeDate(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

export function today(now = new Date()) {
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}
const dayNumber = (iso) => Date.parse(iso + 'T00:00:00Z') / 86400000;
export const daysBetween = (a, b) => Math.round(dayNumber(b) - dayNumber(a));
export function showDate(iso) {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  const name = MONTHS[m - 1];
  return `${d} ${name[0].toUpperCase()}${name.slice(1)} ${y}`;
}

// Financial years are named by the year they END in: 2027 means 1 July 2026 to 30 June 2027.
export const fyOf = (iso) => Number(iso.slice(0, 4)) + (Number(iso.slice(5, 7)) >= 7 ? 1 : 0);
export const fyLabel = (fy) => `${fy - 1}\u2013${String(fy).slice(2)}`;
export const fyFileLabel = (fy) => `${fy - 1}-${String(fy).slice(2)}`;
export const fyStart = (fy) => `${fy - 1}-07-01`;
export const fyEnd = (fy) => `${fy}-06-30`;

// Month arithmetic on 'YYYY-MM'
export function addMonths(ym, n) {
  const total = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n;
  return `${Math.floor(total / 12)}-${pad((total % 12) + 1)}`;
}

// ---------- CSV ----------
export function parseCsv(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c;
    } else if (c === '"' && cell === '') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((x) => x.trim() !== ''));
}

// Numbers go out bare. Text that a spreadsheet could mistake for a formula is made safe.
export function toCsv(rows) {
  const cell = (v) => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'number') return String(v);
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return '\uFEFF' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// ---------- privacy ----------
// Bank account, card and tax file numbers must never be stored. Hide anything that looks like one.
export function maskNumbers(text) {
  return String(text ?? '')
    .replace(/\b\d{4}[ -]\d{4}[ -]\d{4}[ -]\d{1,7}\b/g, (m) => hide(m))      // card, in groups of four
    .replace(/\b\d{3}[ -]\d{3}[ -]?\d{5,10}\b/g, (m) => hide(m))             // BSB then account number
    .replace(/\b\d{6}[ -]\d{5,10}\b/g, (m) => hide(m))                       // BSB (no dash) then account
    .replace(/\b\d{3} \d{3} \d{3}\b/g, (m) => hide(m))                       // tax file number, spaced
    .replace(/\d{9,}/g, (m) => hide(m));                                     // any long run of digits
}
const hide = (m) => '\u2022\u2022\u2022' + m.replace(/\D/g, '').slice(-3);

const NOISE = /\b(withdrawal|deposit|online|mobile|debit card purchase|debit card|eftpos|purchase|payment by authority to|payment|pymt|tfr|transfer|bpay|osko|direct credit|direct debit|direct|credit|debit|card no|visa|mastercard|multi|intl|aus|au|pty|ltd|value date)\b/g;
// The "who" of a bank line, with receipt numbers and bank jargon removed, so repeat payees match.
export function payeeKey(desc) {
  const base = String(desc ?? '').toLowerCase().replace(/\u2022+\d*/g, ' ').replace(/[^a-z0-9&' ]+/g, ' ');
  const words = base.replace(/\S*\d\S*/g, ' ').replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
  return words || base.replace(/\S*\d\S*/g, ' ').replace(/\s+/g, ' ').trim();
}

export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 14);
}
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
