// Two-way hover highlighting between lists (itinerary / days / places / stays) and the map,
// click-to-locate for hotels and legs, and the draggable divider between map and panel.
// Keys: poi:<id> · hotel:<optionId> · anchor:station|airport · pt:<lat>,<lng> · leg:<date>:<i>
const hlLayer = L.layerGroup();

function hlKey(s) {
  if (s.kind === 'poi') return 'poi:' + s.poi.id;
  if (s.kind === 'station' || s.kind === 'airport') return 'anchor:' + s.kind;
  if (s.optId) return 'hotel:' + s.optId;
  return `pt:${s.lat},${s.lng}`;
}
function markerFor(key) {
  const [t, id] = key.split(':');
  if (t === 'poi') return markers[id];
  if (t === 'hotel') return hotelMarkers[id];
  if (t === 'anchor') return anchorMarkers[id];
  return null;
}
function keyLatLng(key) {
  const m = markerFor(key); if (m) return m.getLatLng();
  if (key.startsWith('pt:')) { const [a, b] = key.slice(3).split(','); return L.latLng(+a, +b); }
  if (key.startsWith('hotel:')) { // option without a location: fall back to its night's base
    for (const n of NIGHTS) { const nn = trip.nights[n]; if (nn.options.some(o => 'hotel:' + o.id === key)) return L.latLng(nn.base.lat, nn.base.lng); }
  }
  return null;
}

// --- leg geometry: slice the day's road route between stop i-1 and stop i
const legCache = {};
function legGeom(date, i) {
  const r = routes[date]; if (!r?.geometry?.length || !routeFresh(date)) return null;
  const ck = r.key;
  if (!legCache[ck]) {
    const g = r.geometry, stops = dayStops(date), idx = [];
    let from = 0;
    stops.forEach(s => {
      let best = from, bd = Infinity;
      for (let k = from; k < g.length; k++) { const d = (g[k][0] - s.lat) ** 2 + (g[k][1] - s.lng) ** 2; if (d < bd) { bd = d; best = k; } }
      idx.push(best); from = best;
    });
    legCache[ck] = idx;
  }
  const idx = legCache[ck];
  return r.geometry.slice(idx[i - 1], idx[i] + 1);
}

// --- map side
function mapHighlight(key, on) {
  hlLayer.clearLayers();
  $$('.leaflet-marker-icon.hl').forEach(e => e.classList.remove('hl'));
  if (!on) return;
  if (!map.hasLayer(hlLayer)) hlLayer.addTo(map);
  if (key.startsWith('jseg:')) {
    const [, jid, i] = key.split(':'); const j = (trip.journeys || []).find(x => x.id === jid); const s = j?.segments[+i]; if (!s) return;
    L.polyline(segGeom(s), { color: '#fff', weight: 9, opacity: .9 }).addTo(hlLayer);
    L.polyline(segGeom(s), { color: j.color, weight: 5, opacity: 1 }).addTo(hlLayer);
    return;
  }
  if (key.startsWith('leg:')) {
    const [, date, i] = key.split(':');
    const g = legGeom(date, +i); if (!g || g.length < 2) return;
    L.polyline(g, { color: '#fff', weight: 11, opacity: .9 }).addTo(hlLayer);
    L.polyline(g, { color: dayColor(date), weight: 7, opacity: 1 }).addTo(hlLayer);
    return;
  }
  const m = markerFor(key);
  if (m && map.hasLayer(m)) { m.getElement()?.classList.add('hl'); m.setZIndexOffset(2000); return; }
  const ll = keyLatLng(key);
  if (ll) L.circleMarker(ll, { radius: 16, color: '#b5402a', weight: 3, fillOpacity: .15, className: 'pulse' }).addTo(hlLayer);
}
function mapLocate(key) {
  if (key.startsWith('jseg:')) {
    const [, jid, i] = key.split(':'); const s = (trip.journeys || []).find(x => x.id === jid)?.segments[+i];
    if (s) { if (!routeMode) toggleRoute(true); map.flyToBounds(L.latLngBounds(segGeom(s)), { padding: [50, 50], duration: .7 }); }
    return;
  }
  if (key.startsWith('leg:')) {
    const [, date, i] = key.split(':'); const g = legGeom(date, +i);
    if (g?.length) map.flyToBounds(L.latLngBounds(g), { padding: [60, 60], duration: .6, maxZoom: 14 });
    return;
  }
  const ll = keyLatLng(key); if (!ll) return;
  map.flyTo(ll, Math.max(map.getZoom(), 14), { duration: .6 });
  const m = markerFor(key);
  if (m) setTimeout(() => key.startsWith('poi:') ? m.openPopup() : m.openTooltip(), 650);
}

// --- list side
function listHighlight(key, on) {
  $$('[data-hl].hl').forEach(e => e.classList.remove('hl'));
  if (!on) return;
  const els = $$(`[data-hl="${CSS.escape(key)}"]`);
  els.forEach(e => e.classList.add('hl'));
  const pane = !$('#itin').hidden ? $('#itin') : $('.tab.on');
  const vis = els.find(e => pane?.contains(e));
  if (vis) {
    const pr = pane.getBoundingClientRect(), er = vis.getBoundingClientRect();
    if (er.top < pr.top || er.bottom > pr.bottom) vis.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
}
function bindHover(marker, key) {
  marker.on('mouseover', () => { listHighlight(key, true); marker.getElement()?.classList.add('hl'); });
  marker.on('mouseout', () => { listHighlight(key, false); marker.getElement()?.classList.remove('hl'); });
}

let hoverKey = null;
document.addEventListener('mouseover', e => {
  const el = e.target.closest('[data-hl]');
  const key = el?.dataset.hl || null;
  if (key === hoverKey) return;
  hoverKey = key;
  mapHighlight(key, !!key);
  $$('[data-hl].hl').forEach(x => x.classList.remove('hl'));
  if (key) $$(`[data-hl="${CSS.escape(key)}"]`).forEach(x => x.classList.add('hl'));
});
document.addEventListener('click', e => {
  const el = e.target.closest('[data-hl]');
  if (!el || e.target.closest('a[href^="http"], input, button, select, label, textarea')) return;
  if (el.closest('.stops') && !e.target.closest('.srow')) return;
  if (el.dataset.hl.startsWith('poi:') && e.target.closest('[data-focus]')) return; // handled by focusStop
  mapLocate(el.dataset.hl);
});

// --- draggable divider between map and the right-hand panel
(function splitter() {
  const layout = $('.layout'), bar = $('#splitter');
  const MIN_SIDE = 340, MIN_MAP = 320;
  const apply = w => {
    const max = layout.clientWidth - MIN_MAP;
    w = Math.max(MIN_SIDE, Math.min(max, w));
    layout.style.setProperty('--side-w', w + 'px');
    return w;
  };
  apply(+localStorage.getItem('odisha.sideW') || 520);
  let drag = false, raf = 0;
  const move = x => {
    const w = apply(layout.getBoundingClientRect().right - x);
    localStorage.setItem('odisha.sideW', w);
    cancelAnimationFrame(raf); raf = requestAnimationFrame(() => map.invalidateSize());
  };
  const start = e => { e.preventDefault(); drag = true; document.body.classList.add('resizing'); };
  const end = () => { if (!drag) return; drag = false; document.body.classList.remove('resizing'); map.invalidateSize(); };
  bar.addEventListener('mousedown', start);
  bar.addEventListener('touchstart', start, { passive: false });
  window.addEventListener('mousemove', e => { if (drag) { e.preventDefault(); move(e.clientX); } });
  window.addEventListener('touchmove', e => { if (drag) move(e.touches[0].clientX); }, { passive: true });
  window.addEventListener('mouseup', end); window.addEventListener('touchend', end);
  bar.addEventListener('dblclick', () => { localStorage.removeItem('odisha.sideW'); apply(520); map.invalidateSize(); });
  window.addEventListener('resize', () => apply(parseInt(getComputedStyle(layout).getPropertyValue('--side-w')) || 520));
})();
