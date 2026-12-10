// Odisha trip planner — main app: state, sync, map, Days / Places / Stays panels.
let trip = null;
let routes = {};            // date -> { key, legs, geometry }
let routeMode = false;
let whoami = localStorage.getItem('odisha.whoami') || 'amogh';
let personFilter = 'all';
let catFilter = 'all';
let pickMode = null;        // { hint, cb }
let saving = null, dirty = false;
let wishOpen = false;         // wishlist starts collapsed
document.addEventListener('click', e => { if (e.target.closest('.wish-toggle')) { wishOpen = !wishOpen; renderPlan(); } });

const BASES = [
  { name: 'Bhubaneswar', lat: 20.2961, lng: 85.8245 }, { name: 'Puri', lat: 19.8013, lng: 85.8253 },
  { name: 'Konark', lat: 19.8876, lng: 86.0945 }, { name: 'Cuttack', lat: 20.4625, lng: 85.883 },
  { name: 'Chilika (Satapada)', lat: 19.665, lng: 85.443 }, { name: 'Gopalpur', lat: 19.2647, lng: 84.862 },
];

// ---------------- data / sync ----------------
async function loadTrip() {
  trip = await (await fetch('/api/trip')).json();
  for (const d of DAYS) trip.days[d] ||= { start: '08:30', note: '' };
  for (const n of NIGHTS) trip.nights[n] ||= { base: BASES[0], options: [], chosen: null };
}
function save() {
  dirty = true;
  clearTimeout(saving);
  saving = setTimeout(async () => {
    const r = await fetch('/api/trip', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(trip) });
    if (r.status === 409) { trip = (await r.json()).trip; toast('Someone else changed the plan — showing their latest'); renderAll(); }
    else if (r.ok) trip.rev = (await r.json()).rev;
    else toast('Could not save — is the server running?');
    dirty = false;
  }, 350);
}
setInterval(async () => {
  if (dirty || document.hidden) return;
  try {
    const { rev } = await (await fetch('/api/rev')).json();
    if (rev !== trip.rev) { await loadTrip(); renderAll(); toast('Plan updated from another device'); }
  } catch {}
}, 8000);

// ---------------- derived ----------------
const person = id => trip.people.find(p => p.id === id);
const poisForDay = d => trip.pois.filter(p => p.day === d).sort((a, b) => a.order - b.order);
const visible = p => (personFilter === 'all' || p.people.includes(personFilter)) && (catFilter === 'all' || p.category === catFilter);

function hotelFor(night) {
  const n = trip.nights[night];
  const c = n.options.find(o => o.id === n.chosen);
  if (c) return { kind: 'hotel', name: c.name, lat: c.lat ?? n.base.lat, lng: c.lng ?? n.base.lng, link: c.link, image: c.image, tbd: false,
    night, optId: c.id, key: (c.link || '').replace(/[?#].*/, '') || c.name.toLowerCase() };
  return { kind: 'hotel', name: `${n.base.name} (base)`, lat: n.base.lat, lng: n.base.lng, tbd: true, night, key: 'base:' + n.base.name };
}
const sameHotel = (a, b) => a.key === b.key;
function dayStops(date) {
  const pois = poisForDay(date).map(p => ({ kind: 'poi', poi: p, name: p.name, lat: p.lat, lng: p.lng }));
  if (date === DAYS[0]) {
    const h = hotelFor(date);
    return [{ ...trip.anchors.station, kind: 'station', role: 'start' }, { ...h, role: 'checkin' }, ...pois, { ...h, role: 'return' }];
  }
  const prevH = hotelFor(prevNight(date));
  if (date === LAST_DAY) return [{ ...prevH, role: 'checkout' }, ...pois, { ...trip.anchors.airport, kind: 'airport', role: 'end' }];
  const tonight = hotelFor(date), same = sameHotel(prevH, tonight), unknown = !same && (prevH.tbd || tonight.tbd);
  return [{ ...prevH, role: same || unknown ? 'start' : 'checkout', same }, ...pois, { ...tonight, role: same ? 'return' : 'newhotel', from: same ? null : prevH }];
}
const stopsKey = stops => stops.map(s => `${(+s.lat).toFixed(5)},${(+s.lng).toFixed(5)}`).join(';');
const routeFresh = d => routes[d] && routes[d].key === stopsKey(dayStops(d));

async function refreshRoutes() {
  const jobs = DAYS.map(async date => {
    const stops = dayStops(date), key = stopsKey(stops);
    if (routes[date]?.key === key) return;
    const coords = stops.map(s => [+s.lat, +s.lng]);
    if (new Set(coords.map(String)).size < 2) { routes[date] = { key, legs: coords.slice(1).map(() => ({ distance: 0, duration: 0 })), geometry: [] }; return; }
    const r = await fetch('/api/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coords }) });
    if (!r.ok) throw new Error((await r.json()).error);
    routes[date] = { key, ...(await r.json()) };
  });
  const res = await Promise.allSettled(jobs);
  if (res.some(x => x.status === 'rejected')) toast('Some routes could not be fetched — times are estimates');
}
let routeTimer;
function scheduleRoutes() {
  if (!routeMode) return;
  clearTimeout(routeTimer);
  routeTimer = setTimeout(async () => { await refreshRoutes(); drawRoutes(); renderPlan(); if (!$('#itin').hidden) renderItinerary(); }, 400);
}

// ---------------- map ----------------
const map = L.map('map', { zoomControl: false, zoomSnap: 0.25, zoomDelta: 0.5 }).setView([20.1, 85.8], 9);
L.control.zoom({ position: 'bottomright' }).addTo(map);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '© OpenStreetMap contributors',
}).addTo(map);
let hotelMarkers = {}; const anchorMarkers = {};
const markers = {}, hotelLayer = L.layerGroup().addTo(map), routeLayer = L.layerGroup().addTo(map), anchorLayer = L.layerGroup().addTo(map);

function poiIcon(p) {
  const c = p.day ? dayColor(p.day) : '#8a8579';
  const num = p.day ? `${dayIndex(p.day) + 1}.${poisForDay(p.day).indexOf(p) + 1}` : (CATS[p.category] || CATS.other).icon;
  const dots = p.people.map(id => `<i style="background:${person(id)?.color}"></i>`).join('');
  return L.divIcon({ className: '', iconSize: [34, 42], iconAnchor: [17, 40], popupAnchor: [0, -36],
    html: `<div class="pin ${p.day ? '' : 'wish'}" style="--c:${c}"><span>${num}</span><b>${dots}</b></div>` });
}
function renderMarkers() {
  const seen = new Set();
  for (const p of trip.pois) {
    seen.add(p.id);
    const show = visible(p) || p.day;
    let m = markers[p.id];
    if (!m) { m = markers[p.id] = L.marker([p.lat, p.lng], { icon: poiIcon(p), riseOnHover: true }); m.bindPopup(() => poiPopup(p.id), { minWidth: 260, maxWidth: 300 }); bindHover(m, 'poi:' + p.id); }
    m.setLatLng([p.lat, p.lng]); m.setIcon(poiIcon(p));
    if (show && !map.hasLayer(m)) m.addTo(map); else if (!show && map.hasLayer(m)) map.removeLayer(m);
    m.setOpacity(focusedDate && p.day !== focusedDate ? .35 : 1);
  }
  for (const id of Object.keys(markers)) if (!seen.has(id)) { map.removeLayer(markers[id]); delete markers[id]; }

  hotelLayer.clearLayers(); hotelMarkers = {};
  NIGHTS.forEach((night, i) => {
    const n = trip.nights[night];
    n.options.filter(o => o.lat != null).forEach(o => {
      const chosen = n.chosen === o.id;
      const hm = L.marker([o.lat, o.lng], { icon: L.divIcon({ className: '', iconSize: [26, 26], iconAnchor: [13, 13], html: `<div class="hpin ${chosen ? 'chosen' : ''}" style="--c:${dayColor(night)}">🛏</div>` }), zIndexOffset: chosen ? 500 : 0 })
        .bindTooltip(`Night ${i + 1} · ${esc(o.name)}${chosen ? ' ✓' : ''}${o.price ? ' · ' + esc(o.price) : ''}`).addTo(hotelLayer)
        .on('click', () => { if (!$('#itin').hidden) return; switchTab('stays'); setTimeout(() => $(`[data-opt="${o.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); });
      hotelMarkers[o.id] = hm; bindHover(hm, 'hotel:' + o.id);
    });
  });
  anchorLayer.clearLayers();
  [['🚉', trip.anchors.station, 'station'], ['✈️', trip.anchors.airport, 'airport']].forEach(([ic, a, k]) => {
    anchorMarkers[k] = L.marker([a.lat, a.lng], { icon: L.divIcon({ className: '', iconSize: [28, 28], iconAnchor: [14, 14], html: `<div class="apin">${ic}</div>` }) }).bindTooltip(esc(a.name)).addTo(anchorLayer);
    bindHover(anchorMarkers[k], 'anchor:' + k);
  });
}
function drawRoutes() {
  routeLayer.clearLayers();
  if (!routeMode) { drawJourneys(); return; }
  DAYS.forEach((date, i) => {
    const r = routes[date]; if (!r?.geometry?.length) return;
    const dim = focusedDate && focusedDate !== date;
    L.polyline(r.geometry, dim ? { color: '#8d877c', weight: 4, opacity: .4 } : { color: dayColor(date), weight: focusedDate ? 6 : 5, opacity: .9, lineJoin: 'round' })
      .bindTooltip(`Day ${i + 1} · ${dayLabel(date)}`, { sticky: true }).addTo(routeLayer);
  });
  drawJourneys();
}
function fitAll() {
  const pts = trip.pois.filter(p => p.day || visible(p)).map(p => [p.lat, p.lng]);
  if (pts.length) map.fitBounds(pts, { padding: [40, 40] });
}
function focusStop(id) {
  const p = trip.pois.find(x => x.id === id); if (!p) return;
  map.flyTo([p.lat, p.lng], Math.max(map.getZoom(), 13), { duration: .6 });
  setTimeout(() => markers[id]?.openPopup(), 650);
}
map.on('click', e => {
  if (!pickMode) return;
  const cb = pickMode.cb; setPick(null); cb(e.latlng);
});
function setPick(pm) {
  pickMode = pm;
  $('#mapHint').hidden = !pm; if (pm) $('#mapHint').innerHTML = `${esc(pm.hint)} <button class="btn tiny ghost" id="cancelPick">Cancel</button>`;
  $('#map').classList.toggle('picking', !!pm);
  if (pm) $('#cancelPick').onclick = () => setPick(null);
}

// ---------------- POI popup (edit everything about a place) ----------------
function poiPopup(id) {
  const p = trip.pois.find(x => x.id === id);
  const el = document.createElement('div'); el.className = 'pop';
  const dayOpts = `<option value="">Wishlist (no day)</option>` + DAYS.map((d, i) => `<option value="${d}" ${p.day === d ? 'selected' : ''}>Day ${i + 1} · ${dayLabel(d)}</option>`).join('');
  el.innerHTML = `
    ${p.image ? `<img class="pop-img" src="${esc(p.image)}" alt="" referrerpolicy="no-referrer">` : ''}
    <input class="pop-name" value="${esc(p.name)}">
    <div class="pop-row people">${trip.people.map(pp => `<button class="chip ${p.people.includes(pp.id) ? 'on' : ''}" data-person="${pp.id}" style="--pc:${pp.color}">${esc(pp.name)}</button>`).join('')}</div>
    <div class="pop-row"><select data-k="category">${Object.entries(CATS).map(([k, c]) => `<option value="${k}" ${p.category === k ? 'selected' : ''}>${c.icon} ${c.label}</option>`).join('')}</select>
      <label class="dur"><input type="number" min="0" step="15" data-k="durationMin" value="${p.durationMin}"> min</label></div>
    <div class="pop-row"><select data-k="day">${dayOpts}</select></div>
    <textarea data-k="notes" rows="2" placeholder="Notes (timings, tickets, why we want to go…)">${esc(p.notes || '')}</textarea>
    <div class="pop-row links"><a target="_blank" rel="noopener" href="${esc(gmapsPlace(p))}">Google Maps ↗</a>
      <button class="lnk" data-act="photo">Photo</button><button class="lnk" data-act="move">Move pin</button><button class="lnk danger" data-act="del">Delete</button></div>`;
  el.querySelector('[data-act="photo"]').addEventListener('click', () => {
    const u = prompt('Paste an image URL for this place (leave empty to remove)', p.image || ''); if (u === null) return;
    p.image = u.trim(); p.imageCustom = !!p.image; commit(); markers[p.id]?.setPopupContent(poiPopup(p.id));
  });
  el.querySelector('.pop-name').addEventListener('change', e => { p.name = e.target.value.trim() || p.name; commit(); });
  el.querySelectorAll('[data-k]').forEach(inp => inp.addEventListener('change', e => {
    const k = inp.dataset.k; let v = inp.value;
    if (k === 'durationMin') v = Math.max(0, +v || 0);
    if (k === 'day') { v = v || null; p.order = v ? poisForDay(v).length + 1 : 0; }
    if (k === 'category') { setCategory(p, v); commit(); return; }
    p[k] = v; commit();
  }));
  el.querySelectorAll('[data-person]').forEach(b => b.addEventListener('click', () => {
    togglePerson(p, b.dataset.person); b.classList.toggle('on', p.people.includes(b.dataset.person));
  }));
  el.querySelector('[data-act="del"]').addEventListener('click', () => {
    if (!confirm(`Remove “${p.name}” from the plan?`)) return;
    trip.pois = trip.pois.filter(x => x.id !== p.id); map.closePopup(); commit();
  });
  el.querySelector('[data-act="move"]').addEventListener('click', () => {
    map.closePopup(); setPick({ hint: `Click the new spot for “${p.name}”`, cb: ll => { p.lat = +ll.lat.toFixed(6); p.lng = +ll.lng.toFixed(6); commit(); } });
  });
  return el;
}
function togglePerson(p, id) {
  p.people = p.people.includes(id) ? p.people.filter(x => x !== id) : [...p.people, id];
  commit(false);
}
function commit(rerenderPopups = true) { save(); renderAll(rerenderPopups); }

// ---------------- Days panel ----------------
let sortables = [];
function renderPlan() {
  const el = $('#tab-plan');
  sortables.forEach(s => s.destroy()); sortables = [];
  const wish = trip.pois.filter(p => !p.day).sort((a, b) => a.name.localeCompare(b.name));
  let html = `<div class="wish card ${wishOpen ? '' : 'collapsed'}"><button type="button" class="card-h wish-toggle" aria-expanded="${wishOpen}"><h3><span class="caret">▸</span> Wishlist <span class="wcount">${wish.length}</span></h3><span class="muted">${wishOpen ? 'not yet in a day · drag into a day' : wish.length ? esc(wish.slice(0, 3).map(p => p.name).join(', ')) + (wish.length > 3 ? '…' : '') : 'empty'}</span></button>
    <ul class="stops" data-day="">${wish.map(p => stopRow(p)).join('')}</ul></div>`;
  html += journey('outbound') ? `<div class="travel-row" data-hl="jseg:${journey('outbound').id}:0">${journeySummary(journey('outbound'))}</div>` : '';
  DAYS.forEach((date, i) => {
    const tl = computeTimeline(date), stops = dayStops(date), first = stops[0], last = stops[stops.length - 1];
    const day = trip.days[date];
    const legFor = p => { const ev = tl.events.find(e => e.stop.poi === p); return ev?.legIn; };
    html += `<div class="day card" style="--c:${dayColor(date)}">
      <div class="card-h"><h3><span class="dbadge">Day ${i + 1}</span> ${dayLabel(date)}</h3>
        <label class="start">start <input type="time" value="${day.start}" data-start="${date}"></label></div>
      <div class="dwx">${wxChip(date)}</div>
      <div class="dsum">${poisForDay(date).length} stops · ${fmtKm(tl.km)} · ${fmtDur(tl.drive)} driving · done by ${fmtTime(tl.endMin)}${tl.estimated ? ' <i>(est.)</i>' : ''}</div>
      ${tl.warnings.map(w => `<div class="warn sm">⚠ ${esc(w)}</div>`).join('')}
      <div class="anch" data-hl="${hlKey(first)}">${first.kind === 'station' ? '🚉' : '🛏'} ${first.role === 'checkout' ? 'check out of' : 'from'} <b>${esc(first.name)}</b>${date === DAYS[0] ? ` → 🛏 ${esc(stops[1].name)}` : ''}</div>
      <ul class="stops" data-day="${date}">${poisForDay(date).map(p => stopRow(p, legFor(p))).join('')}</ul>
      <div class="anch end" data-hl="${hlKey(last)}">${last.kind === 'airport' ? '✈️ to' : last.role === 'newhotel' && !last.tbd ? '🛏 <span class="tag newh">new hotel</span>' : last.role === 'return' && !last.tbd && date !== DAYS[0] ? '🛏 back to <span class="tag sameh">same hotel</span>' : '🛏 night at'} <b>${esc(last.name)}</b>${(() => { const l = tl.events[tl.events.length - 1]?.legIn; return l && l.drive ? ` <span class="leg">${fmtKm(l.distance)} · ${fmtDur(l.drive)}</span>` : ''; })()}</div>
      ${date !== LAST_DAY ? nightChip(date, i) : `<div class="anch flight-row" data-hl="jseg:${journey('return')?.id}:0">${journeySummary(journey('return'))}<br>Reach BBI by ${fmtTime(toMin(trip.travel.inbound.reachAirportBy))}</div>`}
      <input class="dnote-in" data-note="${date}" value="${esc(day.note || '')}" placeholder="Note for the day…">
    </div>`;
  });
  el.innerHTML = html;
  $$('.stops', el).forEach(list => sortables.push(Sortable.create(list, {
    group: 'days', animation: 150, ghostClass: 'ghost', delay: 120, delayOnTouchOnly: true,
    onEnd: ev => {
      [ev.from, ev.to].forEach(l => $$('li[data-id]', l).forEach((li, idx) => {
        const p = trip.pois.find(x => x.id === li.dataset.id); p.day = l.dataset.day || null; p.order = idx + 1;
      }));
      commit();
    },
  })));
}
function stopRow(p, leg) {
  const c = CATS[p.category] || CATS.other;
  const chips = trip.people.map(pp => `<button class="pchip ${p.people.includes(pp.id) ? 'on' : ''}" data-tog="${p.id}:${pp.id}" style="--pc:${pp.color}" title="${esc(pp.name)}">${esc(pp.short)}</button>`).join('');
  return `<li data-id="${p.id}" data-hl="poi:${p.id}">
    ${leg && leg.drive ? `<div class="leg">↓ ${fmtKm(leg.distance)} · ${fmtDur(leg.drive)}</div>` : ''}
    <div class="srow">${p.image ? `<img class="sthumb" src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<span class="ic">${c.icon}</span>`}<a href="#" class="nm" data-focus="${p.id}">${esc(p.name)}</a>
    <span class="pchips">${chips}</span><span class="dur">${fmtDur(p.durationMin)}</span></div></li>`;
}
function nightChip(date, i) {
  const n = trip.nights[date], c = n.options.find(o => o.id === n.chosen);
  return `<button class="night-chip" data-night="${date}">🌙 Night ${i + 1} · ${esc(n.base.name)} — ${c ? `<b>${esc(c.name)}</b> ✓` : `<span class="warnc">${n.options.length ? n.options.length + ' option' + (n.options.length > 1 ? 's' : '') + ', none chosen' : 'add hotel options'}</span>`}</button>`;
}

// ---------------- Places panel ----------------
function renderPlaces() {
  const counts = {}; trip.pois.forEach(p => counts[p.category] = (counts[p.category] || 0) + 1);
  $('#catFilter').innerHTML = [['all', 'All', ''], ...Object.entries(CATS).filter(([k]) => counts[k]).map(([k, c]) => [k, c.label, c.icon])]
    .map(([k, l, ic]) => `<button class="cat ${catFilter === k ? 'on' : ''}" data-cat="${k}">${ic} ${l}${k === 'all' ? '' : ` ${counts[k]}`}</button>`).join('');
  const list = trip.pois.filter(visible).sort((a, b) => (a.day || 'z').localeCompare(b.day || 'z') || a.order - b.order || a.name.localeCompare(b.name));
  $('#placeList').innerHTML = list.map(p => {
    const c = CATS[p.category] || CATS.other;
    const chips = trip.people.map(pp => `<button class="pchip ${p.people.includes(pp.id) ? 'on' : ''}" data-tog="${p.id}:${pp.id}" style="--pc:${pp.color}" title="${esc(pp.name)}">${esc(pp.short)}</button>`).join('');
    return `<li data-hl="poi:${p.id}"><span class="dtag" style="--c:${p.day ? dayColor(p.day) : '#b7b1a4'}">${p.day ? 'D' + (dayIndex(p.day) + 1) : '—'}</span>
      <span class="ic">${c.icon}</span><a href="#" class="nm" data-focus="${p.id}">${esc(p.name)}</a><span class="pchips">${chips}</span></li>`;
  }).join('') || `<li class="muted">No places match this filter.</li>`;
}

async function doSearch(q) {
  q = q.trim(); if (!q) return;
  const out = $('#searchResults'); out.innerHTML = '<li class="muted">Searching…</li>';
  try {
    if (/^https?:\/\//.test(q)) {
      const r = await (await fetch('/api/resolve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: q }) })).json();
      if (r.listId) { out.innerHTML = ''; return syncGoogle(r.listId); }
      if (r.lat == null) { out.innerHTML = '<li class="muted">Could not find a location in that link. Try searching by name.</li>'; return; }
      out.innerHTML = ''; return addPlace({ name: r.name || 'New place', lat: r.lat, lng: r.lng, link: q });
    }
    const m = q.match(/^(-?\d+\.\d+)\s*,\s*(-?\d+\.\d+)$/);
    if (m) { out.innerHTML = ''; return addPlace({ name: 'New place', lat: +m[1], lng: +m[2] }); }
    const res = await (await fetch('/api/search?q=' + encodeURIComponent(q))).json();
    out.innerHTML = res.length ? res.map((r, i) => `<li data-i="${i}"><b>${esc(r.name)}</b><span class="muted">${esc(r.address)}</span></li>`).join('')
      : '<li class="muted">Nothing found. Paste a Google Maps link, or drop a pin.</li>';
    out.onclick = e => { const li = e.target.closest('li[data-i]'); if (!li) return; const r = res[+li.dataset.i]; out.innerHTML = ''; $('#searchInput').value = ''; addPlace({ name: r.name, lat: r.lat, lng: r.lng, address: r.address }); };
  } catch (e) { out.innerHTML = `<li class="muted">Search failed: ${esc(e.message)}</li>`; }
}
function addPlace(x) {
  const cat = x.category || 'other';
  const p = { id: uid('p'), name: x.name, lat: +x.lat, lng: +x.lng, address: x.address || '', link: x.link || '', gid: x.gid || '',
    category: cat, people: whoami ? [whoami] : [], durationMin: DEFAULT_DUR[cat] ?? 60, notes: x.notes || '', day: null, order: 0 };
  trip.pois.push(p); commit();
  showCatPicker(p);
  enrichPlace(p).then(() => { commit(); p._redrawPicker?.(); markers[p.id]?.isPopupOpen() && markers[p.id].setPopupContent(poiPopup(p.id)); });
  map.flyTo([p.lat, p.lng], 13, { duration: .6 }); setTimeout(() => markers[p.id]?.openPopup(), 700);
  toast(`Added “${p.name}” to the wishlist`);
}
async function syncGoogle(listId) {
  toast('Reading the Google Maps list…');
  const r = await fetch('/api/google-list', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ listId: listId || trip.sourceList?.id }) });
  if (!r.ok) return toast('Could not read the list (is it shared publicly?)');
  const d = await r.json();
  let added = 0;
  d.places.forEach((pl, i) => {
    if (/airport|railway station/i.test(pl.name)) return;
    if (trip.pois.some(p => (pl.gid && p.gid === pl.gid) || p.name === pl.name)) return;
    const cat = d.cats[i];
    trip.pois.push({ id: uid('p'), name: pl.name, lat: pl.lat, lng: pl.lng, address: pl.address, link: pl.link, gid: pl.gid,
      category: cat, people: [], durationMin: DEFAULT_DUR[cat] ?? 60, notes: pl.note, day: null, order: 0 });
    added++;
  });
  if (added) commit();
  toast(added ? `Added ${added} new place(s) from “${d.title}”` : `“${d.title}” — nothing new to add`);
}

// ---------------- Stays panel ----------------
function renderStays() {
  const el = $('#tab-stays');
  el.innerHTML = `<p class="muted intro">Paste hotel links (Booking, MakeMyTrip, Airbnb, Google Maps…) under each night. Name, photo, address, a Google Hotels price and the map location fill in automatically (Agoda, Booking, MakeMyTrip, Google Maps links). Everyone can ♥ the ones they like; tick one to book. Use 📍 if the location is off.</p>` +
    NIGHTS.map((night, i) => {
      const n = trip.nights[night];
      const today = poisForDay(night), tomorrow = poisForDay(nextDay(night));
      const lastToday = today[today.length - 1], firstTomorrow = tomorrow[0];
      const opts = n.options.map(o => {
        const votes = trip.people.filter(pp => o.votes?.[pp.id]);
        const dist = o.lat != null ? [
          lastToday ? `~${fmtKm(haversine(o, lastToday) * 1.3)} from ${esc(lastToday.name)}` : '',
          firstTomorrow ? `~${fmtKm(haversine(o, firstTomorrow) * 1.3)} to ${esc(firstTomorrow.name)}` : '',
        ].filter(Boolean).join(' · ') : '<span class="warnc">no location yet</span>';
        return `<li class="opt ${n.chosen === o.id ? 'chosen' : ''} ${o.loading ? 'loading' : ''}" data-opt="${o.id}" data-hl="hotel:${o.id}">
          <label class="pick" title="Book this one"><input type="radio" name="ch-${night}" data-choose="${night}:${o.id}" ${n.chosen === o.id ? 'checked' : ''}></label>
          ${o.image ? `<img class="othumb" src="${esc(o.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : o.loading ? '<div class="othumb skel"></div>' : ''}
          <div class="obody">
            <div class="oname">${o.link ? `<a target="_blank" rel="noopener" href="${esc(o.link)}">${esc(o.name)} ↗</a>` : esc(o.name)}
              ${o.link ? `<span class="host">${esc(hostOf(o.link))}</span>` : ''}${o.price ? `<span class="price" title="${esc(o.priceNote || '')}">${esc(o.price)}${o.priceNote ? '*' : ''}</span>` : ''}</div>
            ${o.loading ? '<div class="odist fetching">Fetching photo, price & location…</div>' : ''}
            ${o.address ? `<div class="odist">${esc(o.address)}</div>` : ''}
            ${o.priceNote ? `<div class="odist">*${esc(o.priceNote)} — check your dates${o.googleHotels ? ` on <a target="_blank" rel="noopener" href="${esc(o.googleHotels)}">Google Hotels</a>` : ''}</div>` : ''}
            <div class="odist">${dist}${o.website ? ` · <a target="_blank" rel="noopener" href="${esc(o.website)}">hotel site</a>` : ''}</div>
            ${o.notes ? `<div class="onotes">${esc(o.notes)}</div>` : ''}
            <div class="oacts">
              <button class="vote ${o.votes?.[whoami] ? 'on' : ''}" data-vote="${night}:${o.id}">♥ ${votes.map(v => `<i style="color:${v.color}">${esc(v.short)}</i>`).join(' ') || ''}</button>
              <button class="lnk" data-loc="${night}:${o.id}">📍 ${o.lat != null ? 'move' : 'set location'}</button>
              <button class="lnk" data-edit="${night}:${o.id}">edit</button>
              ${o.link ? `<button class="lnk" data-refresh="${night}:${o.id}">↻ details</button>` : ''}
              <button class="lnk danger" data-rm="${night}:${o.id}">remove</button>
            </div>
          </div></li>`;
      }).join('');
      return `<div class="night-card card" id="night-${night}" style="--c:${dayColor(night)}">
        <div class="card-h"><h3><span class="dbadge">Night ${i + 1}</span> ${dayLabel(night)} → ${dayLabel(nextDay(night))}</h3>
          <select data-base="${night}">${BASES.map(b => `<option ${b.name === n.base.name ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
        <ul class="opts">${opts || '<li class="muted empty">No options yet.</li>'}</ul>
        <form class="addopt" data-add="${night}">
          <input name="link" placeholder="Paste hotel link — name, photo, price & location fill in">
          <div class="row"><input name="name" placeholder="Name (only if the link has none)"><input name="price" placeholder="₹ / night (auto)" class="price-in"></div>
          <div class="row"><input name="notes" placeholder="Notes (pool, breakfast, sea view…)"><button class="btn small">Add</button></div>
        </form>
        ${i > 0 && trip.nights[NIGHTS[i - 1]].options.length ? `<button class="lnk copyprev" data-copy="${night}">⤵ copy options from night ${i}</button>` : ''}
      </div>`;
    }).join('');
}
async function addHotel(night, form) {
  const fd = Object.fromEntries(new FormData(form));
  const link = fd.link.trim();
  const o = { id: uid('h'), name: fd.name.trim(), userNamed: !!fd.name.trim(), link, price: fd.price.trim(), notes: fd.notes.trim(),
    lat: null, lng: null, votes: { [whoami]: true }, loading: !!link };
  if (!o.name) o.name = hostOf(link) ? `Hotel from ${hostOf(link)}` : 'Hotel option';
  trip.nights[night].options.push(o);
  form.reset(); commit();
  if (!link) return;
  await refreshHotel(night, o, true);
  delete o.loading; commit();
  toast(o.lat == null ? `Added ${o.name} — couldn’t place it on the map, click 📍` : `Added ${o.name}${o.price ? ' · ' + o.price : ''}`);
}
async function refreshHotel(night, o, quiet) {
  const keepName = o.userNamed === true;
  try {
    const r = await (await fetch('/api/enrich', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: o.link, name: keepName ? o.name : '', kind: 'hotel', near: trip.nights[night].base }) })).json();
    if (r.name && !keepName) o.name = r.name;
    if (r.price && (!o.price || o.priceNote)) { o.price = r.price; o.priceNote = r.priceNote || ''; }
    for (const k of ['image', 'address', 'website', 'googleHotels']) if (r[k]) o[k] = r[k];
    if (r.lat != null) { o.lat = +r.lat; o.lng = +r.lng; }
    o.enriched = true;
  } catch { if (!quiet) toast('Could not fetch details'); }
}
async function backfillHotels() {
  let n = 0;
  for (const night of NIGHTS) for (const o of trip.nights[night].options)
    if (!o.enriched && o.link && (!o.image || o.lat == null || /^option from/i.test(o.name))) { await refreshHotel(night, o, true); n++; }
  if (n) commit();
}
const isGoogleLink = l => /google\.[^/]+\/maps|maps\.app\.goo\.gl|goo\.gl\/maps/.test(l || '');
async function enrichPlace(p) { // photo, address and Google's category for a place, in the background
  try {
    const r = p.link
      ? await (await fetch('/api/enrich', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: p.link, name: p.name === 'New place' ? '' : p.name, kind: 'place', near: { name: 'Odisha', lat: p.lat, lng: p.lng } }) })).json()
      : await (await fetch(`/api/thumb?name=${encodeURIComponent(p.name)}&lat=${p.lat}&lng=${p.lng}`)).json();
    if (r.name && p.name === 'New place') p.name = r.name;
    if (r.address && !p.address) p.address = r.address;
    if (r.googleCats?.length) p.googleCats = r.googleCats;
    if (r.category && p.category === 'other' && !p.catPicked) setCategory(p, r.category, false);
    if (!r.image && !r.imageSource) r.image = (await (await fetch(`/api/thumb?name=${encodeURIComponent(p.name)}&lat=${p.lat}&lng=${p.lng}`)).json()).image;
    if (!p.imageCustom) { p.image = r.image || ''; p.imageSource = r.imageSource || (r.image ? 'wiki' : ''); }
    p.imageTried = true;
  } catch { if (!p.imageCustom) p.image = ''; }
}
function setCategory(p, cat, picked = true) {
  const wasDefault = p.durationMin === (DEFAULT_DUR[p.category] ?? 60);
  p.category = cat; if (picked) p.catPicked = true;
  if (wasDefault) p.durationMin = DEFAULT_DUR[cat] ?? 60;
}
function showCatPicker(p) { // right after adding: "what is it?"
  const out = $('#searchResults');
  const draw = () => {
    out.innerHTML = `<li class="catpick"><div>Added <b>${esc(p.name)}</b> — what kind of place is it?${p.googleCats?.length ? ` <span class="muted">Google: ${esc(p.googleCats.slice(0, 2).join(', '))}</span>` : ''}</div>
      <div class="catchips">${Object.entries(CATS).map(([k, c]) => `<button type="button" data-cat="${k}" class="${p.category === k ? 'on' : ''}">${c.icon} ${c.label}</button>`).join('')}</div>
      <button type="button" class="link" data-done>Done</button></li>`;
  };
  draw(); p._redrawPicker = draw;
  out.onclick = e => {
    const b = e.target.closest('[data-cat]');
    if (b) { setCategory(p, b.dataset.cat); commit(); draw(); markers[p.id]?.isPopupOpen() && markers[p.id].setPopupContent(poiPopup(p.id)); return; }
    if (e.target.closest('[data-done]')) { out.innerHTML = ''; delete p._redrawPicker; }
  };
}
async function backfillImages() {
  const todo = trip.pois.filter(p => (!p.image && !p.imageTried) || (isGoogleLink(p.link) && p.imageSource !== 'google' && !p.imageCustom && (p.googleTries || 0) < 3));
  todo.forEach(p => { if (isGoogleLink(p.link)) p.googleTries = (p.googleTries || 0) + 1; });
  for (const p of todo) await enrichPlace(p);
  if (todo.length) commit();
}

// ---------------- render all + wiring ----------------
function renderHeader() {
  const ob = trip.travel.outbound;
  const jo = journey('outbound'), jr = journey('return');
  $('#travelLine').textContent = jo && jr
    ? `🚆 ${jo.segments[0].number} Delhi ${fmtDT(jo.segments[0].from.time)} · in Odisha 1–7 Jan · ✈️ ${jr.segments[0].number} home ${fmtDT(jr.segments[0].from.time)}`
    : `${ob.mode} from Delhi 31 Dec · in Odisha 1–7 Jan · flight home 7 Jan`;
  $('#personFilter').innerHTML = [['all', 'Everyone', '#3a3530'], ...trip.people.map(p => [p.id, p.name, p.color])]
    .map(([id, n, c]) => `<button class="fchip ${personFilter === id ? 'on' : ''}" data-pf="${id}" style="--pc:${c}">${esc(n)}</button>`).join('');
  $('#whoami').innerHTML = trip.people.map(p => `<button class="${whoami === p.id ? 'on' : ''}" data-who="${p.id}" style="--pc:${p.color}">${esc(p.name)}</button>`).join('');
  $('#legend').innerHTML = DAYS.map((d, i) => `<span><i style="background:${dayColor(d)}"></i>D${i + 1} ${dateObj(d).getDate()} Jan</span>`).join('') + `<span><i style="background:#8a8579"></i>Wishlist</span>`;
}
function renderAll() {
  renderHeader(); renderMarkers(); renderPlan(); renderPlaces(); renderStays();
  if (!$('#itin').hidden) renderItinerary();
  scheduleRoutes(); loadWeather();
}
function switchTab(t) {
  $$('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  $$('.tab').forEach(s => s.classList.toggle('on', s.id === 'tab-' + t));
}
async function showItinerary(on) {
  $('#itin').hidden = !on; $('#panel').hidden = on;
  if (!on) { stopAnimation(); if (focusedDate) { focusedDate = null; drawRoutes(); renderMarkers(); } }
  document.body.classList.toggle('itin-open', on);
  $('#btnItin').classList.toggle('on', on);
  if (on) {
    if (!routeMode) await toggleRoute(true);
    renderItinerary();
  }
  setTimeout(() => map.invalidateSize(), 50);
}
async function toggleRoute(on = !routeMode) {
  routeMode = on;
  $('#btnRoute').textContent = on ? 'Hide route' : 'Show route';
  if (on) {
    $('#btnRoute').disabled = true; $('#btnRoute').textContent = 'Routing…';
    await refreshRoutes();
    $('#btnRoute').disabled = false; $('#btnRoute').textContent = 'Hide route';
    const pts = Object.values(routes).flatMap(r => r.geometry || []);
    if (pts.length) map.fitBounds(pts, { padding: [40, 40] });
  }
  drawRoutes(); renderPlan(); renderMarkers();
}

document.addEventListener('keydown', e => {
  if ($('#itin').hidden || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'ArrowRight') setItinDay(itinDay == null ? 0 : Math.min(DAYS.length - 1, itinDay + 1));
  if (e.key === 'ArrowLeft' && itinDay != null) setItinDay(Math.max(0, itinDay - 1));
});
function wire() {
  $$('.tabs button').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
  $('#btnRoute').onclick = () => toggleRoute();
  $('#btnItin').onclick = () => showItinerary($('#itin').hidden);
  $('#searchForm').onsubmit = e => { e.preventDefault(); doSearch($('#searchInput').value); };
  $('#btnPin').onclick = () => setPick({ hint: 'Click on the map to drop a new place', cb: ll => addPlace({ name: 'New place', lat: +ll.lat.toFixed(6), lng: +ll.lng.toFixed(6) }) });
  $('#btnSync').onclick = () => syncGoogle();

  document.addEventListener('click', e => {
    const t = e.target.closest('[data-focus],[data-tog],[data-pf],[data-who],[data-cat],[data-night],[data-vote],[data-loc],[data-edit],[data-rm],[data-copy],[data-refresh]');
    if (!t || t.closest('#itin')) return;
    const d = t.dataset;
    if (d.focus) { e.preventDefault(); focusStop(d.focus); }
    else if (d.tog) { const [pid, who] = d.tog.split(':'); togglePerson(trip.pois.find(p => p.id === pid), who); }
    else if (d.pf) { personFilter = d.pf; renderAll(); }
    else if (d.who) { whoami = d.who; localStorage.setItem('odisha.whoami', whoami); renderHeader(); renderStays(); }
    else if (d.cat) { catFilter = d.cat; renderAll(); }
    else if (d.night) { switchTab('stays'); setTimeout(() => $('#night-' + d.night)?.scrollIntoView({ behavior: 'smooth' }), 30); }
    else {
      const key = d.vote || d.loc || d.edit || d.rm || d.copy || d.refresh; const [night, oid] = key.split(':');
      const n = trip.nights[night], o = n.options.find(x => x.id === oid);
      if (d.refresh) { t.textContent = 'fetching…'; refreshHotel(night, o).then(() => { commit(); toast(`Updated ${o.name}`); }); }
      if (d.vote) { o.votes ||= {}; o.votes[whoami] = !o.votes[whoami]; commit(); }
      if (d.rm && confirm(`Remove ${o.name}?`)) { n.options = n.options.filter(x => x !== o); if (n.chosen === oid) n.chosen = null; commit(); }
      if (d.loc) setPick({ hint: `Click where “${o.name}” is`, cb: ll => { o.lat = +ll.lat.toFixed(6); o.lng = +ll.lng.toFixed(6); commit(); } });
      if (d.edit) {
        const name = prompt('Hotel name', o.name); if (name === null) return;
        o.name = name.trim() || o.name; o.price = prompt('Price / night', o.price || '') ?? o.price; o.notes = prompt('Notes', o.notes || '') ?? o.notes; commit();
      }
      if (d.copy) {
        const prev = trip.nights[NIGHTS[NIGHTS.indexOf(night) - 1]];
        prev.options.forEach(po => { if (!n.options.some(x => x.link && x.link === po.link && x.name === po.name)) n.options.push({ ...po, id: uid('h'), votes: { ...po.votes } }); });
        if (prev.base) n.base = prev.base; commit();
      }
    }
  });
  document.addEventListener('change', e => {
    const d = e.target.dataset;
    if (d.start) { trip.days[d.start].start = e.target.value; commit(); }
    if (d.note) { trip.days[d.note].note = e.target.value; save(); }
    if (d.base) { trip.nights[d.base].base = BASES.find(b => b.name === e.target.value); commit(); }
    if (d.choose) { const [night, oid] = d.choose.split(':'); trip.nights[night].chosen = oid; commit(); }
  });
  document.addEventListener('submit', e => {
    const f = e.target.closest('form[data-add]'); if (!f) return;
    e.preventDefault();
    const fd = new FormData(f); if (!fd.get('link').trim() && !fd.get('name').trim()) return toast('Paste a link or type a name');
    addHotel(f.dataset.add, f);
  });
  wireItinerary();
}

(async function init() {
  await loadTrip();
  wire(); renderAll(); fitAll();
  if (location.hash === '#itinerary') showItinerary(true); // a link straight to the itinerary (also used to print it)
  if (!window.OT_SHARED) { backfillImages(); backfillHotels(); } // the hosted copy can't fetch photos — the Mac does that
})();
