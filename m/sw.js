// Keeps the app, the map tiles you have seen and the photos on the phone, so the trip opens without signal.
// Trip data and vouchers are never stored here: m.js keeps those, and signing out removes them.
const SHELL = 'odisha-app-0cf5d2ebdb', MEDIA = 'odisha-media', MEDIA_MAX = 900;
const FILES = ['./', ...['m.css', 'util.js', 'plan.js', 'itinerary.js', 'journeys.js', 'weather.js', 'bookings.js', 'stays.js', 'shared.js', 'travel.js', 'm.js'].map(f => f + '?v=0cf5d2ebdb'), 'manifest.webmanifest', 'icon-180.png', 'icon-192.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.49.1/dist/umd/supabase.min.js',
  'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js', 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js'];
const MEDIA_HOSTS = /(^|\.)(tile\.openstreetmap\.org|googleusercontent\.com|agoda\.net|wikimedia\.org|fonts\.googleapis\.com|fonts\.gstatic\.com|mmtcdn\.com)$/;

self.addEventListener('install', e => e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('odisha-app-') && k !== SHELL).map(k => caches.delete(k)))).then(() => self.clients.claim())));

async function media(req) {
  const c = await caches.open(MEDIA), hit = await c.match(req); if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === 'opaque') { c.put(req, r.clone()).then(async () => { const ks = await c.keys(); if (ks.length > MEDIA_MAX) await Promise.all(ks.slice(0, 100).map(k => c.delete(k))); }).catch(() => {}); }
  return r;
}
async function page(req) { // newest app when there is signal, the saved one when there is not. The saved page changes only together with its files
  try { const r = await fetch(req, { cache: 'no-cache', signal: AbortSignal.timeout(4000) }); if (r.ok) return r; } catch {}
  return caches.match('./');
}
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url); if (e.request.method !== 'GET') return;
  if (e.request.mode === 'navigate') return e.respondWith(page(e.request));
  if (MEDIA_HOSTS.test(u.hostname)) return e.respondWith(media(e.request));
  if (u.origin === location.origin || /^(unpkg\.com|cdn\.jsdelivr\.net)$/.test(u.hostname)) e.respondWith(caches.match(e.request).then(hit => hit || fetch(e.request).catch(async err => { const old = await caches.match(e.request, { ignoreSearch: true }); if (old) return old; throw err; })));
});
