// Keeps the app's own code on the laptop so it opens offline. It never sees your data.
// Change VERSION on every release, or laptops keep running the old code.
const VERSION = 'jtf-v7';
const FILES = [
  './', 'index.html', 'styles.css', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png',
  'js/app.js', 'js/backup.js', 'js/core.js', 'js/dom.js', 'js/exporter.js', 'js/importers.js', 'js/invoice-layout.js', 'js/invoice-read.js', 'js/invoices.js', 'js/ledger.js', 'js/lock.js', 'js/pdf.js', 'js/pdf-read.js', 'js/sample.js', 'js/state.js', 'js/storage.js',
  'js/views/backup.js', 'js/views/editor.js', 'js/views/import.js', 'js/views/invoices.js', 'js/views/overview.js', 'js/views/parts.js', 'js/views/receipts.js', 'js/views/settings.js', 'js/views/tax.js', 'js/views/transactions.js', 'js/views/year.js',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('jtf-') && k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => { if (e.data === 'update') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((hit) => hit || fetch(e.request)));
});
