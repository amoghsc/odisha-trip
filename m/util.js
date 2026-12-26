// Shared helpers and constants (loaded before itinerary.js and app.js)
const CATS = {
  temple: { label: 'Temple', icon: '🛕' }, heritage: { label: 'Heritage', icon: '☸️' }, museum: { label: 'Museum', icon: '🏛️' },
  craft: { label: 'Craft / village', icon: '🎨' }, beach: { label: 'Beach', icon: '🏖️' }, nature: { label: 'Nature', icon: '🐦' },
  town: { label: 'Town / area', icon: '🏙️' }, cafe: { label: 'Café', icon: '☕' }, food: { label: 'Food', icon: '🍛' },
  shopping: { label: 'Shopping', icon: '🛍️' }, other: { label: 'Other', icon: '📍' },
};
const DEFAULT_DUR = { temple: 60, beach: 90, museum: 90, heritage: 120, craft: 90, nature: 180, cafe: 60, food: 60, town: 150, shopping: 60, other: 60 };
const DAY_COLORS = ['#c8432b', '#d6247f', '#0f7c84', '#2d5a99', '#8e2f63', '#3f8a4f', '#6b4fa0', '#7a5a3a'];
const DAYS = ['2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07'];
const NIGHTS = DAYS.slice(0, 6);
const LAST_DAY = DAYS[DAYS.length - 1];

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = (p = 'x') => p + Math.random().toString(36).slice(2, 9);

function dayIndex(date) { return DAYS.indexOf(date); }
function dayColor(date) { const i = dayIndex(date); return i < 0 ? '#8a8579' : DAY_COLORS[i % DAY_COLORS.length]; }
function dateObj(d) { return new Date(d + 'T00:00:00'); }
function dayLabel(d, long) {
  return dateObj(d).toLocaleDateString('en-IN', long ? { weekday: 'long', day: 'numeric', month: 'long' } : { weekday: 'short', day: 'numeric', month: 'short' });
}
function nextDay(d) {
  const x = dateObj(d); x.setDate(x.getDate() + 1);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}
function prevNight(d) { const i = dayIndex(d); return i > 0 ? DAYS[i - 1] : null; }

function toMin(hhmm) { const [h, m] = (hhmm || '08:30').split(':').map(Number); return h * 60 + (m || 0); }
function fmtTime(min) {
  min = Math.round(min); const h = Math.floor(min / 60) % 24, m = min % 60;
  const ap = h >= 12 ? 'pm' : 'am', hh = ((h + 11) % 12) + 1;
  return `${hh}:${String(m).padStart(2, '0')} ${ap}`;
}
function fmtDur(min) {
  min = Math.round(min); if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60), m = min % 60; return m ? `${h} h ${m} min` : `${h} h`;
}
function fmtKm(m) { return m < 1000 ? `${Math.round(m / 50) * 50} m` : `${(m / 1000).toFixed(m < 20000 ? 1 : 0)} km`; }
function haversine(a, b) {
  const R = 6371000, r = x => x * Math.PI / 180;
  const dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
function gmapsDir(a, b) {
  return `https://www.google.com/maps/dir/?api=1&origin=${a.lat},${a.lng}&destination=${b.lat},${b.lng}&travelmode=driving`;
}
// Google's own place id, worked out from the 0x…:0x… id inside a Maps link
function placeId(link) {
  const m = /0x([0-9a-f]{1,16})(?::|%3A)0x([0-9a-f]{1,16})/i.exec(link || ''); if (!m) return '';
  const le = h => { let v = BigInt('0x' + h), s = ''; for (let i = 0; i < 8; i++) { s += String.fromCharCode(Number(v & 255n)); v >>= 8n; } return s; };
  return btoa('\x0a\x12\x09' + le(m[1]) + '\x11' + le(m[2])).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
// The documented link form: opens the exact place in the Google Maps app on iPhone and Android, and in a browser elsewhere
function gmapsPlace(p) {
  const id = placeId(p.link);
  if (id) return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(p.name.trim())}&query_place_id=${id}`;
  if (/^https:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(www\.)?google\.[a-z.]+\/maps|maps\.google\.)/.test(p.link || '')) return p.link;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([p.name.trim(), p.address || `${p.lat},${p.lng}`].join(', '))}`;
}
function gmapsTo(p) { // from wherever you are now
  const id = placeId(p.link);
  return `https://www.google.com/maps/dir/?api=1&destination=${id ? encodeURIComponent(p.name.trim()) + '&destination_place_id=' + id : `${p.lat},${p.lng}`}&travelmode=driving`;
}
function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } }

function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('on');
  clearTimeout(toast._t); toast._t = setTimeout(() => t.classList.remove('on'), ms);
}
