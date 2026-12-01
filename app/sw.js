// Service worker: precache the app so everything except Send and AI works offline.
// A unit test checks that every app file is listed here.
const VERSION = 'constancia-v10';
const PRECACHE = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/icon.svg',
  './src/advocate.js',
  './src/api.js',
  './src/crypto.js',
  './src/db.js',
  './src/dom.js',
  './src/i18n.js',
  './src/main.js',
  './src/redact.js',
  './src/reporter.js',
  './src/reports.js',
  './src/schema.js',
  './src/tracker.js',
  './src/locales/en-US.json',
  './src/locales/es-CL.json',
];
const API = ['/health', '/advocate-key', '/reports', '/extract', '/transcribe'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || API.includes(url.pathname)) return;
  e.respondWith(caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request)));
});
