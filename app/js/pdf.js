// A tiny PDF writer, so invoices can be made on the laptop with nothing extra installed.
// Uses the Helvetica fonts every PDF reader already has. Sizes are in points, measured from the top left of an A4 page.
export const A4 = { w: 595.28, h: 841.89 };

// Letter widths for Helvetica and Helvetica Bold, from Adobe's published font measurements (characters 32 to 126).
const WIDTHS = {
  normal: [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584],
  bold: [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584],
};
// Characters outside plain ASCII that PDF's built-in text encoding keeps in the 128 to 159 range.
const EXTRA = { '\u20ac': 128, '\u201a': 130, '\u201e': 132, '\u2026': 133, '\u2020': 134, '\u2021': 135, '\u2030': 137, '\u0160': 138, '\u0152': 140, '\u017d': 142, '\u2018': 145, '\u2019': 146, '\u201c': 147, '\u201d': 148, '\u2022': 149, '\u2013': 150, '\u2014': 151, '\u2122': 153, '\u0161': 154, '\u0153': 156, '\u017e': 158, '\u0178': 159 };
const EXTRA_WIDTH = { 128: 556, 130: 222, 132: 333, 133: 1000, 137: 1000, 138: 667, 140: 1000, 142: 611, 145: 222, 146: 222, 147: 333, 148: 333, 149: 350, 150: 556, 151: 1000, 153: 1000, 154: 500, 156: 944, 158: 500, 159: 667, 160: 278, 169: 737, 174: 737, 176: 400, 177: 584, 178: 333, 179: 333, 183: 278, 185: 333, 188: 834, 189: 834, 190: 834, 198: 1000, 215: 584, 216: 778, 223: 611, 230: 889, 247: 584, 248: 611 };

// Text as single bytes. Anything the font can't show loses its accent if that helps, or becomes a question mark.
export function encode(text) {
  const out = [];
  for (const ch of String(text ?? '').normalize('NFC').replace(/[\u2212\u2010\u2011]/g, '-').replace(/[\u2000-\u200a\u202f\t]/g, ' ').replace(/[\u0000-\u001f\u200b-\u200f\ufeff]/g, '')) {
    const c = ch.codePointAt(0);
    if (c < 127 || (c >= 160 && c <= 255)) out.push(c);
    else if (EXTRA[ch]) out.push(EXTRA[ch]);
    else { const plain = ch.normalize('NFD').codePointAt(0); out.push(plain >= 32 && plain < 127 ? plain : 63); }
  }
  return out;
}
// Letters the font has no picture for, so the form can say so before an invoice goes out with a question mark in it.
export const unprintable = (text) => [...new Set([...String(text ?? '').normalize('NFC')].filter((ch) => ch !== '?' && encode(ch)[0] === 63))];

const charWidth = (c, bold) => {
  const w = WIDTHS[bold ? 'bold' : 'normal'];
  if (c >= 32 && c < 127) return w[c - 32];
  if (EXTRA_WIDTH[c]) return EXTRA_WIDTH[c];
  if (c >= 192) { const base = String.fromCharCode(c).normalize('NFD').charCodeAt(0); if (base < 127) return w[base - 32]; }
  return 556;
};
export const textWidth = (text, size, bold = false) => encode(text).reduce((a, c) => a + charWidth(c, bold), 0) * size / 1000;

// Breaks text into lines that fit. Keeps the line breaks that were typed; a word too long for a line is cut.
export function wrap(text, width, size, bold = false) {
  const fits = (s) => textWidth(s, size, bold) <= width;
  const lines = [];
  for (const para of String(text ?? '').split(/\r?\n/)) {
    let line = '';
    for (let word of para.split(/[ \t]+/)) {
      if (fits(line ? `${line} ${word}` : word)) { line = line ? `${line} ${word}` : word; continue; }
      if (line) lines.push(line);
      while (!fits(word) && word.length > 1) {
        let n = word.length - 1;
        while (n > 1 && !fits(word.slice(0, n))) n--;
        lines.push(word.slice(0, n)); word = word.slice(n);
      }
      line = word;
    }
    lines.push(line);
  }
  return lines;
}

const num = (n) => String(Math.round(n * 1000) / 1000);
const colour = (hex) => [1, 3, 5].map((i) => num(parseInt(hex.slice(i, i + 2), 16) / 255)).join(' ');
const hexText = (bytes) => `<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}>`;
const utf16 = (s) => { const out = [254, 255]; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); out.push(c >> 8, c & 255); } return out; };

export class Pdf {
  constructor({ title = '', author = '' } = {}) { this.title = title; this.author = author; this.pages = []; this.page(); }
  page() { this.out = []; this.pages.push(this.out); }
  // y is the line the letters sit on. align: 'left' starts at x, 'right' ends at x, 'center' is centred on x.
  text(s, x, y, { size = 10, bold = false, color = '#000000', align = 'left' } = {}) {
    const w = textWidth(s, size, bold);
    const left = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.out.push(`BT /${bold ? 'F2' : 'F1'} ${num(size)} Tf ${colour(color)} rg ${num(left)} ${num(A4.h - y)} Td ${hexText(encode(s))} Tj ET`);
  }
  rect(x, y, w, h, color) { this.out.push(`${colour(color)} rg ${num(x)} ${num(A4.h - y - h)} ${num(w)} ${num(h)} re f`); }
  line(x1, y1, x2, y2, { width = 0.5, color = '#000000' } = {}) { this.out.push(`${colour(color)} RG ${num(width)} w ${num(x1)} ${num(A4.h - y1)} m ${num(x2)} ${num(A4.h - y2)} l S`); }

  // The finished file. Every character in it is plain ASCII, so text length and byte length are the same.
  bytes() {
    const n = this.pages.length, objects = [
      '<< /Type /Catalog /Pages 2 0 R /Lang (en-AU) >>',
      `<< /Type /Pages /Count ${n} /Kids [${this.pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] >>`,
      ...['Helvetica', 'Helvetica-Bold'].map((f) => `<< /Type /Font /Subtype /Type1 /BaseFont /${f} /Encoding /WinAnsiEncoding >>`),
      `<< /Title ${hexText(utf16(this.title))} /Author ${hexText(utf16(this.author))} /Producer (JT Finances) >>`,
    ];
    this.pages.forEach((ops, i) => {
      const body = ops.join('\n');
      objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4.w} ${A4.h}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${7 + i * 2} 0 R >>`,
        `<< /Length ${body.length} >>\nstream\n${body}\nendstream`);
    });
    let file = '%PDF-1.4\n';
    const at = objects.map((o, i) => { const pos = file.length; file += `${i + 1} 0 obj\n${o}\nendobj\n`; return pos; });
    const xref = file.length;
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map((p) => `${String(p).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(file);
  }
}
