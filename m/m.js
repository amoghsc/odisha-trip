// Odisha trip, phone edition. Same trip data and same day maths as the planner (plan.js, itinerary.js …),
// drawn for a phone. View only, except a day's start time (for when you run late) and the diary (travel.js).
let trip = null, routes = {};
let whoami = localStorage.getItem('odisha.whoami') || 'amogh';
let routeMode = false, focusedDate = null; // used by journeys.js
let sel = null;          // the day on screen; null = whole trip
let view = 'plan', savedTab = 'plan', wishOn = false, updatedAt = null;
const STORE = 'odisha.m';
const local = !window.OT_SHARED; // opened from the Mac's own server
// on the Mac only, ?at=2026-12-31T10:00 shows the app as it will look then
const SHIFT = local && Date.parse(new URLSearchParams(location.search).get('at')) - Date.now() || 0;
const appNow = () => new Date(Date.now() + SHIFT);

// ---------------- data: last copy first, then the live one ----------------
function readStore() { try { return JSON.parse(localStorage.getItem(STORE)); } catch { return null; } }
function keep() { try { localStorage.setItem(STORE, JSON.stringify({ trip, routes, wx: WX, at: updatedAt })); } catch {} }
window.otSignedOut = () => { localStorage.removeItem(STORE); localStorage.removeItem('odisha.wx'); localStorage.removeItem('odisha.starts'); window.caches?.delete('odisha-files'); window.otDiaryOut(); };

async function sync() {
  const r = await fetch('/api/trip'); if (!r.ok) throw new Error('trip');
  trip = withStarts(normTrip(await r.json())); updatedAt = Date.now();
  whoami = localStorage.getItem('odisha.whoami') || whoami;
  offline(false); renderAll(); keep();
  await Promise.all([refreshRoutes(), loadWeather()]);
  renderAll(); keep();
  trip && [...NIGHTS.flatMap(n => bookingOf(n)?.files || []), ...(trip.journeys || []).flatMap(j => j.files || [])].forEach(f => getFile(f.id).catch(() => {})); // vouchers and tickets work without signal
}
window.otNoSignal = () => offline(true);
const offline = on => { $('#net').hidden = !on || !trip; };

// Start times changed here are shown at once and kept until they are saved for everyone, so it works without signal too
let starts = (() => { try { return JSON.parse(localStorage.getItem('odisha.starts')) || {}; } catch { return {}; } })();
const keepStarts = () => localStorage.setItem('odisha.starts', JSON.stringify(starts));
function withStarts(t) { for (const [d, v] of Object.entries(starts)) if (t.days[d]) t.days[d].start = v; return t; }
async function saveStarts() { // true once nothing is waiting
  if (!Object.keys(starts).length) return true;
  const sent = { ...starts }, days = Object.fromEntries(Object.entries(sent).map(([d, start]) => [d, { start }]));
  let t;
  if (window.otSaveStarts) t = await window.otSaveStarts(days);
  else {
    t = await (await fetch('/api/trip')).json();
    for (const d in sent) t.days[d].start = sent[d];
    const r = await fetch('/api/trip', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(t) });
    if (!r.ok) throw new Error('not saved');
    t.rev = (await r.json()).rev;
  }
  for (const d in sent) if (starts[d] === sent[d]) delete starts[d];
  keepStarts(); trip = withStarts(normTrip(t)); renderAll(); keep();
  return !Object.keys(starts).length;
}
async function setStart(date, hhmm) {
  starts[date] = hhmm; keepStarts(); withStarts(trip); renderAll(); keep();
  if (!navigator.onLine) return toast('Changed on this phone. It saves for everyone when there is signal.', 4000);
  try { await Promise.race([saveStarts(), new Promise((_, no) => setTimeout(() => no(new Error('slow')), 10000))]); toast('Saved for everyone'); }
  catch (e) { console.warn('start time', e); toast('Changed on this phone. It saves for everyone when there is signal.', 4000); renderAll(); }
}
const hhmm = m => { m = Math.max(0, Math.min(1439, m)); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
function openStart(date) {
  const was = trip.days[date].start || '08:30'; let v = was;
  openDialog(dlg, `${sheetHead('', '', 'When do you start?', `Day ${dayIndex(date) + 1}, ${dayLabel(date, true)}. Every stop that day moves with it.`)}
    <input id="stIn" class="stin" type="time" value="${was}" aria-label="Start time">
    <div class="stq">${date === today() ? '<button class="btn" data-st="now">Now</button>' : ''}${[[-15, '15 min earlier'], [15, '15 min later'], [30, '30 min later'], [60, '1 h later']].map(([n, l]) => `<button class="btn" data-st="${n}">${l}</button>`).join('')}</div>
    <div id="stOut"></div><div class="acts"><button class="btn main" id="stSave">Save for everyone</button></div>`);
  const inp = $('#stIn', dlg), out = $('#stOut', dlg);
  const draw = () => { // work the day out with the new time, without changing the plan yet
    trip.days[date].start = v; const d = computeTimeline(date); trip.days[date].start = was;
    out.innerHTML = `<p class="note">${date === LAST_DAY ? 'At the airport' : 'Day ends'} at <b>${fmtTime(d.endMin)}</b>${d.estimated ? ' (rough)' : ''}</p>${d.warnings.map(w => `<p class="warn">${esc(w)}</p>`).join('')}`;
    $('#stSave', dlg).disabled = v === was; };
  inp.oninput = () => { if (/^\d\d:\d\d/.test(inp.value)) { v = inp.value.slice(0, 5); draw(); } };
  dlg.querySelectorAll('[data-st]').forEach(b => { b.onclick = () => { v = b.dataset.st === 'now' ? hhmm(nowMin()) : hhmm(toMin(v) + +b.dataset.st); inp.value = v; draw(); }; });
  $('#stSave', dlg).onclick = () => { dlg.close(); setStart(date, v); };
  draw();
}

let checking = false;
async function check() {
  if (checking || document.hidden) return; checking = true;
  try {
    if (trip && Object.keys(starts).length) await saveStarts();
    const r = await fetch('/api/rev'); if (!r.ok) throw 0;
    const { rev } = await r.json(); offline(false); checkDiary();
    if (!trip || !updatedAt || rev !== trip.rev) { const had = !!trip; await sync(); if (had) toast('Plan updated'); }
  } catch { offline(true); } finally { checking = false; }
}

// ---------------- map ----------------
const map = L.map('map', { zoomControl: false, zoomSnap: .25, attributionControl: false }).setView([20.05, 85.8], 8.5);
L.control.attribution({ position: 'topleft', prefix: false }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap contributors' }).addTo(map);
const pins = L.layerGroup().addTo(map), lines = L.layerGroup().addTo(map);
let meDot = null;
const icon = (cls, html, c, s = 34) => L.divIcon({ className: '', iconSize: [s, s], iconAnchor: [s / 2, s / 2], html: `<div class="pin ${cls}" style="--c:${c}">${html}</div>` });

function drawMap() {
  pins.clearLayers(); lines.clearLayers();
  if (sel === TRAIN_DAY) return drawTrain();
  const days = sel ? [sel] : DAYS;
  for (const d of days) {
    const g = routeFresh(d) ? routes[d].geometry : dayStops(d).map(s => [s.lat, s.lng]);
    if (g.length > 1) { L.polyline(g, { color: '#fff', weight: 8, opacity: .85, interactive: false }).addTo(lines); L.polyline(g, { color: dayColor(d), weight: 4.5, opacity: .95, interactive: false }).addTo(lines); }
    poisForDay(d).forEach((p, i) => L.marker([p.lat, p.lng], { icon: icon('', i + 1, dayColor(d)), title: p.name, zIndexOffset: 300 }).on('click', () => openPlace(p.id)).addTo(pins));
  }
  const nights = sel ? [prevNight(sel), sel].filter(n => NIGHTS.includes(n)) : NIGHTS;
  const seen = new Set();
  nights.forEach(n => { const h = stayForNight(n); if (!h || h.lat == null || seen.has(h.id)) return; seen.add(h.id);
    L.marker([h.lat, h.lng], { icon: icon('hotel', '🛏', '#23283a', 30), title: h.name, zIndexOffset: 200 }).on('click', () => openStay(h.id, n)).addTo(pins); });
  const a = trip.anchors;
  if (!sel || sel === DAYS[0]) L.marker([a.station.lat, a.station.lng], { icon: icon('hotel', '🚉', '#23283a', 30), title: a.station.name }).on('click', () => show('book')).addTo(pins);
  if (!sel || sel === LAST_DAY) L.marker([a.airport.lat, a.airport.lng], { icon: icon('hotel', '✈️', '#23283a', 30), title: a.airport.name }).on('click', () => show('book')).addTo(pins);
  if (wishOn) trip.pois.filter(p => !p.day).forEach(p => L.marker([p.lat, p.lng], { icon: icon('wish', (CATS[p.category] || CATS.other).icon, '#8a8579', 28), title: p.name }).on('click', () => openPlace(p.id)).addTo(pins));
}
function fit(animate = true) {
  if (!trip) return;
  const pts = sel === TRAIN_DAY ? (journey('outbound')?.stops || [trip.anchors.station]).map(s => [s.lat, s.lng]) : (sel ? [sel] : DAYS).flatMap(d => dayStops(d).map(s => [s.lat, s.lng]));
  const covered = $('#sheet').offsetHeight, room = $('#map').offsetHeight;
  map.fitBounds(pts, { paddingTopLeft: [34, 44], paddingBottomRight: [52, Math.min(covered, room * .7) + 24], maxZoom: 14, animate });
}
function goTo(p) { // centre a place in the part of the map the list leaves free
  show('plan'); setSheet('half');
  setTimeout(() => { map.setView([p.lat, p.lng], 15, { animate: false }); map.panBy([0, $('#sheet').offsetHeight / 2], { animate: false }); }, 280);
}

// ---------------- draggable list ----------------
const sheet = $('#sheet'); let snap = 'half';
const snaps = () => { const h = $('#view-plan').offsetHeight; return { peek: 92, half: Math.round(h * .56), full: h - 14 }; };
function setSheet(s) { snap = s; sheet.classList.remove('drag'); sheet.style.height = snaps()[s] + 'px'; document.body.classList.toggle('sheet-full', s === 'full'); }
(() => {
  const g = $('#grab'); let y0, h0, moved, tPrev, yPrev, v;
  g.addEventListener('pointerdown', e => { y0 = yPrev = e.clientY; tPrev = e.timeStamp; v = 0; h0 = sheet.offsetHeight; moved = false; g.setPointerCapture(e.pointerId); sheet.classList.add('drag'); });
  g.addEventListener('pointermove', e => { if (y0 == null) return; const d = y0 - e.clientY; if (Math.abs(d) > 5) moved = true;
    v = (yPrev - e.clientY) / Math.max(1, e.timeStamp - tPrev); yPrev = e.clientY; tPrev = e.timeStamp;
    const s = snaps(); sheet.style.height = Math.max(s.peek, Math.min(s.full, h0 + d)) + 'px'; });
  const end = () => { if (y0 == null) return; y0 = null; const s = snaps(), order = ['peek', 'half', 'full'], h = sheet.offsetHeight + v * 160;
    setSheet(moved ? order.reduce((a, b) => Math.abs(s[b] - h) < Math.abs(s[a] - h) ? b : a) : snap === 'half' ? 'full' : 'half'); };
  g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  addEventListener('resize', () => { setSheet(snap); map.invalidateSize(); });
})();

// ---------------- plan list ----------------
const today = () => { const d = appNow().toLocaleDateString('en-CA'); return d === TRAIN_DAY || DAYS.includes(d) ? d : null; };
const nowMin = () => { const d = appNow(); return d.getHours() * 60 + d.getMinutes(); };
const thumb = (src, fallback, cls = '') => src ? `<img class="th ${cls}" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="th ph ${cls}">${fallback}</span>`;
const ext = (url, label, cls = 'btn') => `<a class="${cls}" target="_blank" rel="noopener" href="${esc(url)}">${label}</a>`;

function renderDays() {
  $('#days').innerHTML = `<button data-day="" class="${sel ? '' : 'on'}" role="tab" aria-selected="${!sel}"><b>All</b><small>7 days</small></button><button data-day="${TRAIN_DAY}" class="${sel === TRAIN_DAY ? 'on' : ''}" style="--c:${journey('outbound')?.color || '#6b4a2b'}" role="tab" aria-selected="${sel === TRAIN_DAY}"><b>Train</b><small>${today() === TRAIN_DAY ? 'Today' : dayLabel(TRAIN_DAY).replace(/^(\w+),? /, '$1 ')}</small></button>` + DAYS.map((d, i) =>
    `<button data-day="${d}" class="${sel === d ? 'on' : ''}" style="--c:${dayColor(d)}" role="tab" aria-selected="${sel === d}"><b>Day ${i + 1}</b><small>${d === today() ? 'Today' : dayLabel(d).replace(/^(\w+),? /, '$1 ')}</small></button>`).join('');
  $('#days .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
function overview() {
  const left = Math.ceil((new Date('2026-12-31T00:00') - new Date()) / 864e5), t = DAYS.map(computeTimeline);
  const out = journey('outbound'), back = journey('return');
  const jr = j => j ? `<button class="row jr" data-go="book" style="--c:${j.color}"><span class="num">${MODE_ICON[j.mode]}</span><span class="tx"><b>${esc(j.segments.map(s => s.number).join(' + '))}</b><small>${esc(j.segments[0].from.name)} ${fmtDT(j.segments[0].from.time)}</small><small>${esc(j.segments.at(-1).to.name)} ${fmtDT(j.segments.at(-1).to.time)}</small></span></button>` : '';
  return `<header class="lh"><h1>${esc(trip.title)}</h1><p>${left > 0 ? `${left} day${left > 1 ? 's' : ''} to go · ` : ''}about ${Math.round(t.reduce((a, d) => a + d.km, 0) / 1000)} km by road</p></header>${installTip()}${jr(out)}
    ${DAYS.map((d, i) => { const h = NIGHTS.includes(d) && stayForNight(d), ps = poisForDay(d);
      return `<button class="row" data-day="${d}" style="--c:${dayColor(d)}"><span class="num">${i + 1}</span><span class="tx"><b>${dayLabel(d, true)}</b><small>${ps.length ? esc(ps.map(p => p.name).join(' → ')) : d === LAST_DAY ? 'To the airport' : 'Nothing planned'}</small>${h ? `<small class="nt">🌙 ${esc(h.name)}${bookingOf(d) ? ' <em>booked</em>' : ''}</small>` : NIGHTS.includes(d) ? '<small class="nt">🌙 Stay not chosen</small>' : ''}</span></button>`; }).join('')}${jr(back)}`;
}
function dayList(date) {
  const d = computeTimeline(date), i = dayIndex(date), note = trip.days[date]?.note?.trim(), isToday = date === today(), now = nowMin();
  const next = isToday ? d.events.findIndex(e => e.depart > now) : -1;
  let h = `<header class="lh" style="--c:${dayColor(date)}"><h1>${dayLabel(date, true)}</h1><p>${fmtTime(d.events[0].arrive)} to ${fmtTime(d.endMin)} · ${fmtKm(d.km)} · ${fmtDur(d.drive)} driving${d.estimated ? ' (rough)' : ''}</p><p class="wxl">${wxChip(date)}</p><button class="btn stbtn" data-start="${date}">Starts ${fmtTime(toMin(trip.days[date]?.start))} <u>Change</u></button>${starts[date] ? '<p class="wait">Not saved for everyone yet. Waiting for signal.</p>' : ''}</header>${date === DAYS[0] ? tick('train') + rideToHotel() : date === LAST_DAY ? tick('flight') : ''}`;
  d.warnings.forEach(w => { h += `<p class="warn">${esc(w)}</p>`; });
  h += `<ol class="tl" style="--c:${dayColor(date)}">`;
  d.events.forEach((ev, k) => {
    const s = ev.stop, p = s.poi;
    if (ev.legIn?.drive) h += `<li class="leg"><span></span><i></i>${ext(gmapsDir(ev.legIn.from, s), `${fmtKm(ev.legIn.distance)} · ${fmtDur(ev.legIn.drive)} <u>Directions</u>`, 'legl')}</li>`;
    const cls = `${p ? 'stop' : 'anc'}${k === next ? ' now' : ''}${p?.done ? ' done' : ''}`;
    if (p) h += `<li class="${cls}"><time>${fmtTime(ev.arrive)}</time><i></i><button data-place="${p.id}">${thumb(p.image, (CATS[p.category] || CATS.other).icon)}<span class="tx">${k === next ? '<em class="nowt">Next</em>' : ''}<b>${esc(p.name)}</b><small>${fmtDur(ev.stay)}, until ${fmtTime(ev.depart)}</small>${p.notes ? `<small class="pn">${esc(p.notes)}</small>` : ''}</span></button></li>`;
    else {
      const w = { checkin: 'Check in', newhotel: 'Check in, new hotel', checkout: date === LAST_DAY ? 'Check out' : 'Check out, bags in the car', return: 'Back to the hotel', end: `Be here by ${fmtTime(toMin(trip.travel.inbound.reachAirportBy || '08:25'))}` }[s.role] || (s.kind === 'hotel' ? 'Start from' : 'Arrive');
      const act = s.kind === 'hotel' ? `data-stay="${s.optId || ''}" data-night="${s.night}"` : 'data-go="book"';
      h += `<li class="${cls}"><time>${fmtTime(ev.arrive)}</time><i></i><button ${act}><span class="tx">${k === next ? '<em class="nowt">Next</em>' : ''}<small>${w}</small><b>${esc(s.name)}</b></span></button></li>`;
    }
  });
  h += '</ol>';
  if (NIGHTS.includes(date)) { const o = stayForNight(date), b = bookingOf(date);
    h += o ? `<button class="night" data-stay="${o.id || ''}" data-night="${date}">${thumb(o.image, '🛏')}<span class="tx"><small>Night ${i + 1}${b ? ' · booked' : ' · not booked yet'}</small><b>${esc(o.name)}</b></span></button>` : `<p class="warn">Night ${i + 1}: stay not chosen yet.</p>`; }
  if (date === LAST_DAY) h += `<h3 class="sth">From Delhi airport</h3>${rideHome()}`;
  if (note) h += `<p class="dn">${esc(note)}</p>`;
  h += diaryRow(date);
  return h;
}
const renderList = () => { $('#list').innerHTML = sel === TRAIN_DAY ? trainDay() : sel ? dayList(sel) : overview(); };
function pickDay(d) { sel = d || null; renderDays(); renderList(); $('#list').scrollTop = 0; if (snap === 'full') setSheet('half'); drawMap(); setTimeout(fit, 260); }

// a photo that will not load leaves a plain tile, not a broken picture
document.addEventListener('error', e => { const i = e.target; if (i.tagName !== 'IMG') return;
  if (i.classList.contains('hero')) i.remove(); else if (i.classList.contains('th')) { const s = document.createElement('span'); s.className = 'th ph'; s.textContent = '📷'; i.replaceWith(s); } }, true);

// ---------------- details ----------------
const dlg = $('#detail');
function openDialog(d, html) { d.innerHTML = `<div class="in">${html}</div>`; if (!d.open) d.showModal(); d.scrollTop = 0; document.activeElement?.blur(); }
document.addEventListener('click', e => { if (e.target.tagName === 'DIALOG') e.target.close(); if (e.target.closest('[data-close]')) e.target.closest('dialog').close(); });
const sheetHead = (img, icon, title, sub) => `<button class="x" data-close aria-label="Close">✕</button>${img ? `<img class="hero" src="${esc(img)}" alt="" referrerpolicy="no-referrer">` : ''}<h2>${esc(title)}</h2>${sub ? `<p class="sub">${sub}</p>` : ''}`;

function openPlace(id) {
  const p = trip.pois.find(x => x.id === id); if (!p) return;
  const c = CATS[p.category] || CATS.other, ev = p.day && computeTimeline(p.day).events.find(e => e.stop.poi?.id === id);
  const who = (p.people || []).map(person).filter(Boolean);
  openDialog(dlg, `${sheetHead(p.image, c.icon, p.name, `${c.icon} ${c.label}${ev ? ` · Day ${dayIndex(p.day) + 1}, ${fmtTime(ev.arrive)} to ${fmtTime(ev.depart)}` : ' · Wishlist'}`)}
    <div class="acts">${ext(gmapsPlace(p), 'Open in Google Maps', 'btn main')}${ext(gmapsTo(p), 'Directions from here')}<button class="btn" data-see="${p.lat},${p.lng}" ${p.day ? '' : 'data-wish'}>Show on trip map</button></div>
    ${p.notes ? `<p class="note">${esc(p.notes)}</p>` : ''}${p.address ? `<p class="addr">${esc(p.address)}</p>` : ''}
    ${who.length ? `<p class="who">Liked by ${who.map(w => `<b style="color:${w.color}">${esc(w.name)}</b>`).join(', ')}</p>` : ''}`);
}
const SITE_NAME = { 'agoda.com': 'Agoda', 'makemytrip.com': 'MakeMyTrip', 'booking.com': 'Booking.com', 'easemytrip.com': 'EaseMyTrip', 'cleartrip.com': 'Cleartrip', 'goibibo.com': 'Goibibo', 'airbnb.co.in': 'Airbnb', 'airbnb.com': 'Airbnb' };
const siteName = l => SITE_NAME[hostOf(l)] || hostOf(l);
const isMaps = l => /google\.[a-z.]+\/maps|goo\.gl/.test(l || '');
const mapsStay = o => isMaps(o.link) ? gmapsPlace(o) : gmapsPlace({ ...o, link: '' });

// the date line at the top of every booking card: "3 → 6 January", with weekdays under it
function when(a, b, extra = '') {
  const day = d => dateObj(d).getDate(), mon = d => dateObj(d).toLocaleDateString('en-IN', { month: 'short' }), wk = d => dateObj(d).toLocaleDateString('en-IN', { weekday: 'long' });
  const one = !b || a === b, sameMonth = !one && a.slice(0, 7) === b.slice(0, 7);
  return `<div class="when"><b>${one || !sameMonth ? `${day(a)} ${mon(a)}` : day(a)}${one ? '' : ` <i>→</i> ${day(b)} ${mon(b)}`}</b><span>${one ? wk(a) : `${wk(a)} to ${wk(b)}`}${extra ? ` · ${extra}` : ''}</span></div>`;
}
const nightsText = n => `${n} night${n > 1 ? 's' : ''}`;
function bookingFacts(b, dates = true) {
  const row = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '';
  return `<dl class="facts">${row('Confirmation', b.conf && `<button class="copy" data-copy="${esc(b.conf)}">${esc(b.conf)} <small>Copy</small></button>`)}${dates ? row('Check in', b.checkIn && dayLabel(b.checkIn, true)) + row('Check out', b.checkOut && dayLabel(b.checkOut, true)) : ''}${row('Room', esc(b.room))}${row('Guests', esc(b.guests))}${row('Amount', esc(b.paid))}</dl>`;
}
// On a phone, go to the booking app itself. Android can name the app (with the website as the way out);
// iPhone opens an app only for the web addresses that app has claimed.
const ANDROID = /Android/i.test(navigator.userAgent), IOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
function tripsLink(via) {
  if (ANDROID && via.android) return `intent://${via.url.replace(/^https:\/\//, '')}#Intent;scheme=https;package=${via.android};S.browser_fallback_url=${encodeURIComponent(via.url)};end`;
  return IOS && via.ios || via.url;
}
function bookingActs(b, main = true) {
  const via = bookedVia(b);
  return `${via ? ext(tripsLink(via), `Open ${via.name}`, main ? 'btn main' : 'btn') : ''}${(b.files || []).map(f => `<button class="btn" data-file="${f.id}" data-name="${esc(f.name)}">${b.files.length > 1 ? esc(f.name) : 'View voucher'}</button>`).join('')}${phonesOf(b).map((p, i, a) => `<a class="btn" href="${telHref(p)}">Call hotel${a.length > 1 ? ` (${i + 1})` : ''}</a>`).join('')}`;
}
const nightNos = ns => ns.map(n => NIGHTS.indexOf(n) + 1).join(', ');
function bookedText(at) { // which of these nights are booked
  const yes = at.filter(bookingOf);
  return !yes.length ? 'not booked yet' : yes.length === at.length ? '<em>booked</em>' : `<em>night ${nightNos(yes)} booked</em>`;
}
function openStay(id, night) {
  const o = stayById(id) || (night && stayForNight(night)); if (!o) return toast('Stay not chosen yet');
  const at = NIGHTS.filter(n => o.id ? nightsAt(o.id).includes(n) : n === night), bs = [...new Map(at.map(bookingOf).filter(Boolean).map(b => [b.id, b])).values()];
  const b = night ? bookingOf(night) : bs[0], price = o.price ? `${esc(o.price)}${/night/.test(o.price) ? '' : ' a night'}` : '';
  openDialog(dlg, `${sheetHead(o.image, '🛏', o.name, [at.length ? `Night ${nightNos(at)}` : 'Not picked for any night', at.length ? bookedText(at) : '', price].filter(Boolean).join(' · '))}
    <div class="acts">${b ? bookingActs(b) : ''}${o.link && !isMaps(o.link) ? ext(o.link, `Hotel on ${esc(siteName(o.link))}`, b ? 'btn' : 'btn main') : ''}${ext(mapsStay(o), 'Open in Google Maps', b || (o.link && !isMaps(o.link)) ? 'btn' : 'btn main')}${o.lat != null ? ext(gmapsTo({ ...o, link: isMaps(o.link) ? o.link : '' }), 'Directions from here') : ''}</div>
    ${b ? bookingFacts(b) : ''}${b?.notes ? `<p class="note">${esc(b.notes)}</p>` : ''}${o.notes ? `<p class="note">${esc(o.notes)}</p>` : ''}${o.address ? `<p class="addr">${esc(o.address)}</p>` : ''}`);
}

// ---------------- vouchers (kept on the phone, so they open without signal) ----------------
async function getFile(id) {
  const box = window.caches && await caches.open('odisha-files').catch(() => null), key = location.origin + '/odisha-file/' + id;
  const hit = await box?.match(key); if (hit) return hit.blob();
  const r = await fetch('/api/file/' + id); if (!r.ok) throw new Error('not found');
  const blob = await r.blob(); await box?.put(key, new Response(blob, { headers: { 'Content-Type': blob.type } })); return blob;
}
const loadScript = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
async function openFile(id, name) {
  const d = $('#doc');
  openDialog(d, `<header><b>${esc(name)}</b><button class="btn" data-share hidden>Share</button><button class="x" data-close aria-label="Close">✕</button></header><div class="pages"><p class="sub">Opening…</p></div>`);
  const box = $('.pages', d);
  try {
    const blob = await getFile(id), file = new File([blob], name, { type: blob.type });
    const sh = $('[data-share]', d); sh.hidden = false; sh.textContent = navigator.canShare?.({ files: [file] }) ? 'Share' : 'Save';
    sh.onclick = async () => { if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {}); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click(); };
    if (/^image\//.test(blob.type)) { box.innerHTML = ''; const im = new Image(); im.src = URL.createObjectURL(blob); box.appendChild(im); return; }
    if (!window.pdfjsLib) { await loadScript(PDFJS + 'pdf.min.js'); pdfjsLib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js'; }
    const doc = await pdfjsLib.getDocument({ data: await blob.arrayBuffer(), isEvalSupported: false }).promise; box.innerHTML = '';
    for (let n = 1; n <= doc.numPages; n++) {
      const pg = await doc.getPage(n), w = box.clientWidth, vp = pg.getViewport({ scale: w / pg.getViewport({ scale: 1 }).width * Math.min(3, (devicePixelRatio || 1) * 1.5) });
      const c = document.createElement('canvas'); c.width = vp.width; c.height = vp.height; box.appendChild(c);
      await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
    }
  } catch (e) { console.error('voucher', e); box.innerHTML = '<p class="sub">Could not open this here. Check your signal and try again.</p>'; }
}

// ---------------- bookings ----------------
function journeyBlock(j) {
  if (!j) return '';
  const mine = (j.links || []).filter(l => whoami === 'amogh' || !/mail\.google/.test(l.url)); // the emails are in Amogh's inbox
  const seg = (s, i) => `${i ? `<p class="lay">${fmtDur(minsBetween(j.segments[i - 1].to.time, s.from.time))} in ${esc(s.from.name)}</p>` : ''}<div class="seg"><b class="no">${esc(s.number)}</b>
    <div><b>${fmtDT(s.from.time, false)}</b><span>${esc(s.from.code)}${s.from.terminal ? ' ' + esc(s.from.terminal) : ''}</span><small>${fmtDT(s.from.time).split(' · ')[0]}</small></div><span class="dur">${fmtDur(minsBetween(s.from.time, s.to.time))}</span>
    <div class="r"><b>${fmtDT(s.to.time, false)}</b><span>${esc(s.to.code)}${s.to.terminal ? ' ' + esc(s.to.terminal) : ''}</span><small>${fmtDT(s.to.time).split(' · ')[0]}</small></div>
    ${s.seats ? `<p class="seats">${Object.entries(s.seats).map(([k, v]) => `<span>${esc(person(k)?.name || k)} <b>${esc(v)}</b></span>`).join('')}</p>` : ''}</div>`;
  const row = (k, v) => v ? `<div><dt>${k}</dt><dd>${v}</dd></div>` : '';
  return `<article class="card" style="--c:${j.color}">${when(j.segments[0].from.time.slice(0, 10), j.segments.at(-1).to.time.slice(0, 10))}<h2>${MODE_ICON[j.mode]} ${esc(j.title)}</h2>${tick(j.mode)}${j.segments.map(seg).join('')}
    ${j.when === 'outbound' ? `${rideToStation()}${j.stops?.length ? `<details><summary>Where the train stops</summary>${stopsList()}</details>` : ''}` : rideHome()}
    ${j.status ? `<p class="note">${esc(j.status)}</p>` : ''}
    <dl class="facts">${row('PNR', `<button class="copy" data-copy="${esc(j.pnr)}">${esc(j.pnr)} <small>Copy</small></button>`)}${row('Booking', esc(j.bookingRef))}${row('Class', esc(j.class))}${row('Baggage', esc(j.baggage))}${row('Meals', esc(j.meal))}${row('Booked', esc(j.booked))}</dl>
    <div class="acts">${ticketBtns(j)}${mine.map(l => ext(l.url, esc(l.label))).join('')}</div></article>`;
}
function renderBook() {
  const seen = new Set(); let stays = '';
  NIGHTS.forEach((n, i) => { const b = bookingOf(n), o = stayForNight(n);
    if (b) { if (seen.has(b.id)) return; seen.add(b.id); const ns = nightsWithBooking(b.id);
      stays += `<article class="card" style="--c:${dayColor(n)}">${when(b.checkIn || n, b.checkOut || nextDay(ns.at(-1)), nightsText(ns.length))}<button class="chead" data-stay="${o.id || ''}" data-night="${n}">${thumb(o.image, '🛏')}<span class="tx"><small>Night ${i + 1}${ns.length > 1 ? ` to ${NIGHTS.indexOf(ns.at(-1)) + 1}` : ''}</small><b>${esc(o.name)}</b></span></button>${bookingFacts(b, false)}<div class="acts">${bookingActs(b)}${ext(mapsStay(o), 'Google Maps')}</div>${b.notes ? `<details><summary>Booking notes</summary><p class="note">${esc(b.notes)}</p></details>` : ''}</article>`;
    } else stays += `<article class="card open" style="--c:${dayColor(n)}">${when(n, nextDay(n), nightsText(1))}<button class="chead" ${o ? `data-stay="${o.id}" data-night="${n}"` : `data-day="${n}"`}>${thumb(o?.image, '🛏')}<span class="tx"><small>Night ${i + 1}</small><b>${o ? esc(o.name) : 'Stay not chosen'}</b><small>No booking added</small></span></button></article>`; });
  $('#view-book').innerHTML = `<h1>Bookings</h1>${journeyBlock(journey('outbound'))}${stays}${journeyBlock(journey('return'))}`;
}

// ---------------- stays + wishlist ----------------
function renderSaved() {
  const wish = trip.pois.filter(p => !p.day), stays = [...trip.stays].sort((a, b) => (nightsAt(b.id).length > 0) - (nightsAt(a.id).length > 0));
  const row = (attr, img, ic, name, sub) => `<button class="srow" ${attr}>${thumb(img, ic)}<span class="tx"><b>${esc(name)}</b><small>${sub}</small></span></button>`;
  const cats = [...new Set(wish.map(p => p.category))].sort((a, b) => Object.keys(CATS).indexOf(a) - Object.keys(CATS).indexOf(b));
  const plannedList = DAYS.map((d, i) => poisForDay(d).map(p => row(`data-place="${p.id}"`, p.image, (CATS[p.category] || CATS.other).icon, p.name, `Day ${i + 1}`)).join('')).join('');
  $('#view-saved').innerHTML = `<h1>Places</h1><div class="seg2">${[['plan', 'In the plan', trip.pois.length - wish.length], ['wish', 'Wishlist', wish.length], ['stays', 'Stays', stays.length]].map(([k, l, n]) => `<button data-saved="${k}" class="${savedTab === k ? 'on' : ''}">${l} <small>${n}</small></button>`).join('')}</div>
    ${savedTab === 'stays' ? stays.map(o => { const at = nightsAt(o.id); return row(`data-stay="${o.id}"`, o.image, '🛏', o.name, [at.length ? `Night ${nightNos(at)}` : 'Not picked', at.length ? bookedText(at) : '', esc(o.price)].filter(Boolean).join(' · ') ); }).join('')
    : savedTab === 'plan' ? plannedList
    : cats.map(c => `<h3>${(CATS[c] || CATS.other).label}</h3>` + wish.filter(p => p.category === c).map(p => row(`data-place="${p.id}"`, p.image, (CATS[c] || CATS.other).icon, p.name, esc((p.notes || p.address || '').split('\n')[0]))).join('')).join('')}
    <footer><p>You can change when a day starts and fill in the diary here. Everything else is changed in the planner and shows up here by itself.</p><p>Last checked ${updatedAt ? new Date(updatedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : 'not yet'}</p>${local ? '' : '<button class="btn" id="out">Sign out</button>'}</footer>`;
}

// ---------------- shell ----------------
function show(v) {
  view = v; dlg.open && dlg.close();
  $$('.view').forEach(x => { x.hidden = x.id !== 'view-' + v; });
  $$('#tabs button').forEach(b => { b.classList.toggle('on', b.dataset.view === v); b.setAttribute('aria-current', b.dataset.view === v ? 'page' : 'false'); });
  if (v === 'plan') { map.invalidateSize(); setSheet(snap); $('#days .on')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }
}
let fitted = false;
function renderAll() {
  if (!trip) return;
  const keepScroll = $('#list').scrollTop;
  renderDays(); renderList(); renderBook(); renderSaved(); drawMap();
  $('#list').scrollTop = keepScroll;
  if (!fitted) { fitted = true; fit(false); }
}
let installEvt = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (trip) renderList(); });
function installTip() {
  if (local || matchMedia('(display-mode: standalone)').matches || navigator.standalone || localStorage.getItem('odisha.tip')) return '';
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  return `<div class="tip"><span>${ios ? 'Keep this on your phone: tap Share, then <b>Add to Home Screen</b>. You sign in once more there.' : installEvt ? 'Keep this on your phone.' : 'Keep this on your phone: open the browser menu, then <b>Add to Home screen</b>.'}</span>${installEvt ? '<button class="btn main" data-install>Install</button>' : ''}<button class="x" data-tip aria-label="Hide this tip">✕</button></div>`;
}
document.addEventListener('click', async e => {
  const t = e.target.closest('[data-day],[data-place],[data-stay],[data-go],[data-view],[data-saved],[data-file],[data-copy],[data-see],[data-tip],[data-start],[data-install],#out,#btnWish,#btnMe'); if (!t || !trip && !t.dataset.view) return;
  const d = t.dataset;
  if (d.start) openStart(d.start);
  else if (d.place) openPlace(d.place);
  else if ('stay' in d) openStay(d.stay, d.night);
  else if ('day' in d) { if (view !== 'plan') show('plan'); pickDay(d.day); }
  else if (d.go || d.view) show(d.go || d.view);
  else if (d.saved) { savedTab = d.saved; renderSaved(); }
  else if (d.file) openFile(d.file, d.name);
  else if (d.copy) navigator.clipboard.writeText(d.copy).then(() => toast('Copied'), () => toast(d.copy));
  else if (d.see) { const [lat, lng] = d.see.split(',').map(Number); if ('wish' in d && !wishOn) toggleWish(); goTo({ lat, lng }); }
  else if ('tip' in d) { localStorage.setItem('odisha.tip', '1'); renderList(); }
  else if ('install' in d) { installEvt?.prompt(); installEvt = null; }
  else if (t.id === 'out') { if (waiting() && !t._sure) { t._sure = true; return toast('Some diary entries are not saved for everyone yet. Get signal first, or tap again to sign out.', 5000); } window.otSignOut?.(); }
  else if (t.id === 'btnWish') { toggleWish(); toast(wishOn ? 'Wishlist places shown' : 'Wishlist places hidden'); }
  else if (t.id === 'btnMe') locate();
});
function toggleWish() { wishOn = !wishOn; $('#btnWish').setAttribute('aria-pressed', wishOn); $('#btnWish').textContent = wishOn ? '♥' : '♡'; drawMap(); }
function locate() {
  if (!navigator.geolocation) return toast('This phone does not share its location here');
  toast('Finding you…');
  navigator.geolocation.getCurrentPosition(p => { const ll = [p.coords.latitude, p.coords.longitude]; meDot?.remove();
    meDot = L.circleMarker(ll, { radius: 8, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).addTo(map); map.setView(ll, 14); map.panBy([0, sheet.offsetHeight / 2]); },
  () => toast('Could not get your location. Allow it in your browser settings.', 4000), { enableHighAccuracy: true, timeout: 12000, maximumAge: 60000 });
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { check(); pollLive(); if (trip) renderList(); } newer(); });
addEventListener('online', check); addEventListener('offline', () => offline(true));
setInterval(check, 30000); setInterval(pollLive, 60000);

// ---------------- keeping the app itself up to date ----------------
// Safari can keep a tab open for days, so ask for a newer app on every return, and switch to it by itself.
const VER = $('meta[name=app-version]')?.content, BACK = 'odisha.back';
let swReg = null, asked = 0;
const busy = () => rec || document.querySelector('dialog[open]') || document.activeElement?.matches('input,textarea'); // never interrupt typing or a recording
async function newer() {
  if (!VER || !swReg) return;
  if (!document.hidden && Date.now() - asked > 5000) { asked = Date.now(); swReg.update().catch(() => {}); }
  if (!navigator.serviceWorker.controller || await caches.has('odisha-app-' + VER) || busy()) return; // the saved app is the one on screen
  const b = JSON.parse(sessionStorage.getItem(BACK) || '{}'); if (Date.now() - b.at < 60000) return; // never reload in a loop
  sessionStorage.setItem(BACK, JSON.stringify({ at: Date.now(), view, sel })); location.reload();
}
async function keepNew() {
  if (local || !('serviceWorker' in navigator)) return;
  navigator.serviceWorker.addEventListener('controllerchange', () => { // the old copy is cleared a moment later, so look again once that is done
    navigator.serviceWorker.controller?.addEventListener('statechange', newer); newer(); setTimeout(newer, 3000); });
  addEventListener('pageshow', newer); addEventListener('online', newer); setInterval(newer, 60000);
  document.addEventListener('close', () => setTimeout(newer, 300), true);
  swReg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => navigator.serviceWorker.getRegistration()); // opened without signal: use what is there
  newer();
}

(() => {
  setSheet('half');
  const c = readStore();
  if (c?.trip) { trip = withStarts(normTrip(c.trip)); routes = c.routes || {}; Object.assign(WX, c.wx); updatedAt = c.at; sel = today(); renderAll(); }
  else { sel = today(); $('#list').innerHTML = '<p class="sub load">Loading the trip…</p>'; }
  sync().then(pollLive, () => offline(true)); checkDiary();
  const b = JSON.parse(sessionStorage.getItem(BACK) || '{}'); // after switching to a newer app, stay on the same page
  if (trip && Date.now() - b.at < 15000) { if (b.view !== view) show(b.view); if (b.sel !== sel) pickDay(b.sel); }
  keepNew();
})();
