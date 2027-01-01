// Made-up data for looking around and for testing. No real people, businesses or amounts.
import { newBook, newTransaction } from './ledger.js';
import { today, addMonths } from './core.js';
import { writeFile, folderAt, Store, remember } from './storage.js';

const full = (biz) => ({ shares: [{ biz, pct: 100 }] });
const both = (a, b) => ({ shares: [{ biz: 'consulting', pct: a }, { biz: 'jt-woodward', pct: b }] });
const au = (iso) => iso.split('-').reverse().join('/');

export function sampleBook(now = today()) {
  const b = newBook(), month = now.slice(0, 7);
  b.settings.taxRates = { [Number(month.slice(0, 4)) + (Number(month.slice(5)) >= 7 ? 1 : 0)]: 30 };
  const put = (ago, day, desc, amount, label, extra = {}) => {
    const date = `${addMonths(month, -ago)}-${String(day).padStart(2, '0')}`;
    if (date <= now) b.transactions.push(newTransaction({ date, desc, amount: Math.round(amount * 100), kind: amount > 0 ? 'income' : 'expense', label, ...extra }));
  };
  for (let m = 0; m < 14; m++) {
    put(m, 4, 'Invoice paid: Harbour Planning Co', 3600 + ((m * 370) % 900), full('consulting'));
    if (m % 3 === 1) put(m, 15, 'Invoice paid: Mallee Research', 1850, full('consulting'));
    put(m, 6, 'Phone plan', -65, both(40, 10), { category: 'Phone & internet' });
    put(m, 9, 'Online sales', 310 + ((m * 97) % 260), full('jt-woodward'));
    put(m, 11, 'Southern Hide Suppliers', -(240 + ((m * 61) % 180)), full('jt-woodward'), { category: 'Materials & stock' });
    if (m % 2) put(m, 13, 'Parcel post', -48.6, full('jt-woodward'), { category: 'Postage & packaging' });
    put(m, 2, 'Cloud software', -32.99, full('consulting'), { category: 'Software & website' });
    if (m === 2) put(m, 18, 'Stitching machine', -1890, full('jt-woodward'), { category: 'Tools & equipment' });
  }
  put(0, 1, 'DEBIT CARD PURCHASE TOOL SHED PERTH AUS', -84.5, null, { source: 'westpac', acct: '456', key: 'w|1' });
  put(1, 20, 'DEBIT CARD PURCHASE TOOL SHED PERTH AUS', -31.2, null, { source: 'westpac', acct: '456', key: 'w|2' });
  put(1, 22, 'DEPOSIT ONLINE 4410233 WANDOO ADVISORY INV 31', 1200, null, { source: 'westpac', acct: '456', key: 'w|3' });
  const invoice = (number, ago, day, name, items, extra = {}) => {
    const date = `${addMonths(month, -ago)}-${String(day).padStart(2, '0')}`, due = `${addMonths(month, 1 - ago)}-${String(day).padStart(2, '0')}`;
    const lines = items.map(([desc, qty, rate]) => ({ desc, qty, rate: rate * 100, amount: Math.round(qty * rate * 100) }));
    b.invoices.push({ id: number, number, biz: 'consulting', date, due, from: { name: b.settings.ownerName, abn: b.settings.abn, address: '1 Example Street\nPerth WA 6000', email: 'hello@example.com', phone: '' }, client: { name, contact: '', address: '2 Sample Road\nFremantle WA 6160', email: 'accounts@example.com', abn: '' }, reference: '', items: lines, total: lines.reduce((a, l) => a + l.amount, 0), notes: '', ...extra });
  };
  Object.assign(b.settings, { ownerName: 'Sam Example', abn: '51 824 753 556', invoice: { address: '1 Example Street\nPerth WA 6000', email: 'hello@example.com', phone: '', days: 14 } });
  invoice('INV-030', 3, 10, 'Mallee Research', [['Research report', 1, 1850]]);
  invoice('INV-031', 2, 12, 'Wandoo Advisory', [['Workshop planning', 8, 150]]);
  invoice('INV-032', 1, 28, 'Harbour Planning Co', [['Site review and report', 12.5, 160], ['Travel', 1, 85]]);
  b.setAside.push({ id: 'a1', date: `${addMonths(month, -1)}-28`, amount: 250000, note: 'Moved to savings' });
  b.settings.accounts = ['456'];
  return b;
}

export function sampleFile(kind, now = today()) {
  const m = addMonths(now.slice(0, 7), -1);
  if (kind === 'westpac') {
    return `Bank Account,Date,Narrative,Debit Amount,Credit Amount,Balance,Categories,Serial\r\n${[
      ['19', 'DEBIT CARD PURCHASE TOOL SHED PERTH AUS', '18.40', ''], ['21', 'DEPOSIT STRIPE PAYMENTS AU', '', '284.62'],
      ['23', 'DEPOSIT ONLINE 5521090 HARBOUR PLANNING CO', '', '2,200.00'], ['25', 'DEBIT CARD PURCHASE CORNER CAFE PERTH AUS', '6.50', ''], ['25', 'DEBIT CARD PURCHASE CORNER CAFE PERTH AUS', '6.50', ''],
    ].map(([d, n, dr, cr]) => `000000123456,${au(`${m}-${d}`)},"${n}",${dr},"${cr}",1000.00,OTHER,`).join('\r\n')}\r\n`;
  }
  return `balance_transaction_id,created,available_on,currency,gross,fee,net,reporting_category,description\n${[
    ['txn_a1', '16', '180.00', '3.36', 'charge', 'Leather belt'], ['txn_a2', '17', '150.00', '2.85', 'charge', 'Card wallet'],
    ['txn_a3', '18', '-39.17', '0.00', 'refund', 'Part refund'], ['txn_a4', '19', '-284.62', '0.00', 'payout', 'STRIPE PAYOUT'],
  ].map(([id, d, g, f, c, t]) => `${id},${m}-${d} 10:00:00,${m}-${d} 10:00:00,aud,${g},${f},${(g - f).toFixed(2)},${c},${t}`).join('\n')}\n`;
}

async function drawReceipt(title, total) {
  const c = document.createElement('canvas'); c.width = 600; c.height = 800;
  const x = c.getContext('2d');
  x.fillStyle = '#8b8f92'; x.fillRect(0, 0, 600, 800); x.fillStyle = '#fff'; x.fillRect(110, 60, 380, 680);
  x.fillStyle = '#222'; x.font = '600 30px sans-serif'; x.fillText(title, 145, 130); x.font = '24px monospace';
  ['MADE-UP RECEIPT', '', 'Item 1', 'Item 2', '', `TOTAL ${total}`].forEach((t, i) => x.fillText(t, 145, 200 + i * 60));
  return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.8));
}

// Runs the real app on private scratch space inside the browser, wiped each time.
export async function openSample() {
  const root = await navigator.storage.getDirectory();
  await root.removeEntry('sample', { recursive: true }).catch(() => {});
  const dir = await folderAt(root, ['sample', 'data'], true), photos = await folderAt(root, ['sample', 'photos'], true);
  await writeFile(photos, 'IMG_0001.jpg', await drawReceipt('Tool Shed', '$84.50'));
  await writeFile(photos, 'IMG_0002.jpg', await drawReceipt('Southern Hide', '$240.00'));
  await remember('sample-photos', photos);
  await remember('sample-backup', await folderAt(root, ['sample', 'drive'], true));
  const store = new Store(dir, { sample: true });
  store.book = sampleBook();
  return store;
}
