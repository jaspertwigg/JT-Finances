// Reads the text and its position out of a PDF, on the laptop. Enough for invoices saved from Excel, Word or this app.
// Scanned pages hold a picture, not text, so they give nothing back.

const latin = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return s; };
const isDict = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !('ref' in v) && !('str' in v) && !('op' in v);

// Turns PDF source into values: numbers, '/Names', { str } text, arrays, plain objects for dictionaries, { ref }, and { op } for anything else.
class Lexer {
  constructor(s, at = 0) { this.s = s; this.at = at; }
  skip() {
    const { s } = this;
    for (;;) {
      while (this.at < s.length && /[\0\t\n\f\r ]/.test(s[this.at])) this.at++;
      if (s[this.at] !== '%') return;
      while (this.at < s.length && !/[\r\n]/.test(s[this.at])) this.at++;
    }
  }
  next(depth = 0) {
    this.skip();
    const { s } = this, c = s[this.at];
    if (c === undefined || depth > 60) return undefined;
    if (c === '(') return { str: this.text() };
    if (s.startsWith('<<', this.at)) {
      this.at += 2; const d = Object.create(null);
      for (;;) { const k = this.next(depth + 1); if (k === undefined || k?.op === '>>') return d; d[String(k).slice(1)] = this.next(depth + 1); }
    }
    if (s.startsWith('>>', this.at)) { this.at += 2; return { op: '>>' }; }
    if (c === '<') {
      const end = s.indexOf('>', this.at); let hex = s.slice(this.at + 1, end < 0 ? s.length : end).replace(/[^0-9a-f]/gi, '');
      this.at = end < 0 ? s.length : end + 1; if (hex.length % 2) hex += '0';
      return { str: hex.replace(/../g, (x) => String.fromCharCode(parseInt(x, 16))) };
    }
    if (c === '[') { this.at++; const a = []; for (;;) { const v = this.next(depth + 1); if (v === undefined || v?.op === ']') return a; a.push(v); } }
    if (/[\]{})>]/.test(c)) { this.at++; return { op: c }; }
    const word = /\/?[^\0\t\n\f\r ()<>[\]{}/%]*/y; word.lastIndex = this.at;
    const w = word.exec(s)[0]; this.at += w.length || 1;
    if (w[0] === '/') return w.replace(/#([0-9a-f]{2})/gi, (_, x) => String.fromCharCode(parseInt(x, 16)));
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) {
      const ref = /[\0\t\n\f\r ]+\d+[\0\t\n\f\r ]+R(?![A-Za-z])/y; ref.lastIndex = this.at;
      if (/^\d+$/.test(w) && ref.test(s)) { this.at = ref.lastIndex; return { ref: Number(w) }; }
      return Number(w);
    }
    return w === 'null' ? null : { op: w };
  }
  text() {
    const { s } = this; let out = '', deep = 1; this.at++;
    while (this.at < s.length) {
      const c = s[this.at++];
      if (c === '\\') {
        const oct = /[0-7]{1,3}/y; oct.lastIndex = this.at; const m = oct.exec(s);
        if (m) { out += String.fromCharCode(parseInt(m[0], 8) & 255); this.at += m[0].length; continue; }
        const e = s[this.at++];
        if (e === '\r') { if (s[this.at] === '\n') this.at++; } else if (e !== '\n') out += { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' }[e] ?? e;
      } else if (c === '(') { deep++; out += c; } else if (c === ')') { if (!--deep) break; out += c; } else out += c;
    }
    return out;
  }
}

async function inflate(bytes) {
  const out = [], reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  // Stray bytes after the end make the browser complain once everything useful has already come out.
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; out.push(value); } } catch (e) { if (!out.length) throw e; }
  return new Uint8Array(await new Blob(out).arrayBuffer());
}

class Doc {
  constructor(bytes) { this.bytes = bytes; this.src = latin(bytes); this.objects = new Map(); }
  get(v) { for (let i = 0; i < 20 && v && typeof v === 'object' && 'ref' in v; i++) v = this.objects.get(v.ref)?.value; return v; }
  stream(v) { return v && 'ref' in v ? this.objects.get(v.ref) : null; }
  async open() {
    const find = /(\d+)[\s\0]+\d+[\s\0]+obj\b/g; let m;
    while ((m = find.exec(this.src))) {
      const lex = new Lexer(this.src, find.lastIndex), o = { value: lex.next() };
      lex.skip();
      if (isDict(o.value) && this.src.startsWith('stream', lex.at)) {
        o.from = lex.at + 6 + (this.src[lex.at + 6] === '\r' ? 2 : 1);
        const len = o.value.Length;
        const sure = typeof len === 'number' && /^\s*endstream/.test(this.src.slice(o.from + len, o.from + len + 20));
        const end = sure ? o.from + len : this.src.indexOf('endstream', o.from);
        o.to = end < 0 ? this.src.length : end; lex.at = o.to;
      }
      this.objects.set(Number(m[1]), o); find.lastIndex = Math.max(lex.at, find.lastIndex);
    }
    if (/\/Encrypt[\s\0]+\d+[\s\0]+\d+[\s\0]+R/.test(this.src) || [...this.objects.values()].some((o) => isDict(o.value) && o.value.Type === '/XRef' && o.value.Encrypt)) throw new Error('This PDF is locked with a password.');
    for (const o of [...this.objects.values()]) {
      if (o.from === undefined || o.value.Type !== '/ObjStm') continue;
      const s = latin(await this.data(o)), lex = new Lexer(s), at = [];
      for (let i = 0; i < this.get(o.value.N); i++) at.push([lex.next(), lex.next()]);
      for (const [n, off] of at) if (!this.objects.has(n)) this.objects.set(n, { value: new Lexer(s, this.get(o.value.First) + off).next() });
    }
  }
  async data(o) {
    const raw = this.bytes.subarray(o.from, o.to), f = [this.get(o.value.Filter) ?? []].flat();
    if (!f.length) return raw;
    if (f.length > 1 || f[0] !== '/FlateDecode' || this.get(o.value.DecodeParms)?.Predictor > 1) return new Uint8Array();
    return inflate(raw);
  }
  pages() {
    const out = [], seen = new Set();
    const walk = (ref, up) => {
      if (!ref?.ref || seen.has(ref.ref) || out.length >= 20) return; seen.add(ref.ref);
      const p = this.get(ref); if (!isDict(p)) return;
      const res = p.Resources ?? up;
      if (Array.isArray(this.get(p.Kids))) for (const k of this.get(p.Kids)) walk(k, res); else out.push({ page: p, res: this.get(res) });
    };
    for (const o of this.objects.values()) if (isDict(o.value) && o.value.Type === '/Catalog') walk(o.value.Pages);
    return out;
  }
  async font(ref) {
    const f = this.get(ref) ?? {}, wide = f.Subtype === '/Type0';
    const map = new Map(), cmap = this.stream(f.ToUnicode);
    if (cmap?.from !== undefined) {
      const lex = new Lexer(latin(await this.data(cmap))), code = (x) => [...x.str].reduce((a, c) => a * 256 + c.charCodeAt(0), 0);
      const uni = (x) => x.str.replace(/([^])([^])/g, (_, a, b) => String.fromCharCode(a.charCodeAt(0) * 256 + b.charCodeAt(0)));
      let t, held = [];
      while ((t = lex.next()) !== undefined) {
        if (!t?.op) { held.push(t); continue; }
        if (t.op === 'endbfchar') for (let i = 0; i + 1 < held.length; i += 2) map.set(code(held[i]), uni(held[i + 1]));
        if (t.op === 'endbfrange') for (let i = 0; i + 2 < held.length; i += 3) {
          const a = code(held[i]), b = Math.min(code(held[i + 1]), a + 65535), to = held[i + 2];
          for (let c = a; c <= b; c++) { if (Array.isArray(to)) { if (to[c - a]) map.set(c, uni(to[c - a])); } else { const u = uni(to); map.set(c, u.slice(0, -1) + String.fromCharCode(u.charCodeAt(u.length - 1) + c - a)); } }
        }
        held = [];
      }
    }
    const widths = this.get(f.Widths), first = this.get(f.FirstChar) ?? 0, win = new TextDecoder('windows-1252');
    return (s) => {
      const out = [];
      for (let i = 0; i < s.length; i += wide ? 2 : 1) {
        const c = wide ? s.charCodeAt(i) * 256 + (s.charCodeAt(i + 1) || 0) : s.charCodeAt(i), w = wide ? undefined : this.get(widths?.[c - first]);
        out.push({ ch: map.get(c) ?? (wide ? '' : win.decode(Uint8Array.of(c))), w: typeof w === 'number' ? w / 1000 : 0.5, space: !wide && c === 32 });
      }
      return out;
    };
  }
}
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

/* Every piece of text on every page, top to bottom then left to right: [{ page, x, end, y, text }].
   y grows down the page. Pieces that touch are joined; a wide gap, such as between two columns, keeps them apart. */
export async function readPdfText(bytes) {
  const doc = new Doc(bytes); await doc.open();
  const found = [];
  for (const [n, { page, res }] of doc.pages().entries()) {
    const fonts = {}, fontRefs = doc.get(res?.Font) ?? {};
    let src = '';
    for (const ref of [Array.isArray(page.Contents) ? page.Contents : doc.get(page.Contents)?.length ? doc.get(page.Contents) : page.Contents].flat()) { const o = doc.stream(ref); if (o?.from !== undefined) src += latin(await doc.data(o)) + '\n'; }
    const lex = new Lexer(src), saved = [], bits = [];
    let g = { m: [1, 0, 0, 1, 0, 0], font: null, size: 1, tc: 0, tw: 0, tz: 1, tl: 0 }, tm = [1, 0, 0, 1, 0, 0], line = tm, held = [], t;
    const move = (x, y) => { line = mul([1, 0, 0, 1, x, y], line); tm = line; };
    const show = (s) => {
      if (!g.font) return;
      let text = '', wide = 0;
      for (const c of g.font(s)) { text += c.ch; wide += (c.w * g.size + g.tc + (c.space ? g.tw : 0)) * g.tz; }
      const at = mul(tm, g.m); tm = mul([1, 0, 0, 1, wide, 0], tm); const to = mul(tm, g.m);
      bits.push({ x: at[4], end: to[4], y: -at[5], size: Math.abs(g.size * at[3]) || 1, text });
    };
    while ((t = lex.next()) !== undefined) {
      if (!t?.op) { held.push(t); if (held.length > 5000) held = []; continue; }
      const a = held; held = [];
      switch (t.op) {
        case 'q': saved.push({ ...g }); break;
        case 'Q': g = saved.pop() ?? g; break;
        case 'cm': if (a.length === 6) g.m = mul(a, g.m); break;
        case 'BT': tm = line = [1, 0, 0, 1, 0, 0]; break;
        case 'Tf': { const name = String(a[0]).slice(1); g.font = fonts[name] ??= await doc.font(fontRefs[name]); g.size = a[1]; break; }
        case 'Tc': g.tc = a[0]; break; case 'Tw': g.tw = a[0]; break; case 'Tz': g.tz = a[0] / 100; break; case 'TL': g.tl = a[0]; break;
        case 'Td': move(a[0], a[1]); break; case 'TD': g.tl = -a[1]; move(a[0], a[1]); break; case 'T*': move(0, -g.tl); break;
        case 'Tm': if (a.length === 6) tm = line = a; break;
        case 'Tj': if (a[0]?.str) show(a[0].str); break;
        case "'": move(0, -g.tl); if (a[0]?.str) show(a[0].str); break;
        case '"': g.tw = a[0]; g.tc = a[1]; move(0, -g.tl); if (a[2]?.str) show(a[2].str); break;
        case 'TJ': for (const v of [a[0]].flat()) { if (v?.str) show(v.str); else if (typeof v === 'number') tm = mul([1, 0, 0, 1, (-v / 1000) * g.size * g.tz, 0], tm); } break;
        default:
      }
    }
    // Nearly the same height counts as one line, even when fonts sit a hair differently.
    const lines = [];
    for (const b of bits.filter((x) => x.text).sort((p, q) => p.y - q.y)) { const l = lines.at(-1); if (l && b.y - l.y < 2) l.bits.push(b); else lines.push({ y: b.y, bits: [b] }); }
    for (const l of lines) {
      let cur = null;
      for (const b of l.bits.sort((p, q) => p.x - q.x)) {
        const gap = cur && b.x - cur.end;
        if (cur && gap < b.size * 0.9) { cur.text += (gap > b.size * 0.15 && !/\s$/.test(cur.text) && !/^\s/.test(b.text) ? ' ' : '') + b.text; cur.end = b.end; } else { cur = { page: n, x: b.x, end: b.end, y: l.y, text: b.text }; found.push(cur); }
      }
    }
  }
  return found.map((f) => ({ ...f, text: f.text.replace(/\s+/g, ' ').trim() })).filter((f) => f.text);
}
