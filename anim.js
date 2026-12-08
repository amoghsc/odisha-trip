// Day focus + route animation ("comet" that travels along the route and fades behind,
// with every other route shown greyed out). Uses globals from app.js: map, routes, routeLayer, trip.
let focusedDate = null;
let animRunning = false;
let animToken = 0;
const animLayer = L.layerGroup();

// Bounds of a day's route + stops
function dayBounds(date) {
  const pts = (routes[date]?.geometry || []).slice();
  dayStops(date).forEach(s => pts.push([+s.lat, +s.lng]));
  return pts.length ? L.latLngBounds(pts) : null;
}
function focusDay(date) {
  focusedDate = date;
  drawRoutes();
  renderMarkers();
  const b = date ? dayBounds(date) : L.latLngBounds(Object.values(routes).flatMap(r => r.geometry || []));
  if (b && b.isValid()) map.flyToBounds(b, { padding: [50, 50], duration: .7, maxZoom: 13 });
}

// cumulative distance along a polyline (metres)
function cumulative(geom) {
  const cum = [0];
  for (let i = 1; i < geom.length; i++) cum.push(cum[i - 1] + map.distance(geom[i - 1], geom[i]));
  return cum;
}
function pointAt(geom, cum, d) {
  if (d <= 0) return geom[0];
  if (d >= cum[cum.length - 1]) return geom[geom.length - 1];
  let lo = 0, hi = cum.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] < d) lo = m; else hi = m; }
  const t = (d - cum[lo]) / (cum[hi] - cum[lo] || 1);
  return [geom[lo][0] + (geom[hi][0] - geom[lo][0]) * t, geom[lo][1] + (geom[hi][1] - geom[lo][1]) * t];
}
function slice(geom, cum, a, b) {
  a = Math.max(0, a); b = Math.min(cum[cum.length - 1], b);
  if (b <= a) return [];
  const out = [pointAt(geom, cum, a)];
  for (let i = 0; i < geom.length; i++) if (cum[i] > a && cum[i] < b) out.push(geom[i]);
  out.push(pointAt(geom, cum, b));
  return out;
}

function greyAllRoutes() {
  routeLayer.clearLayers();
  DAYS.forEach(date => {
    const r = routes[date]; if (!r?.geometry?.length) return;
    L.polyline(r.geometry, { color: '#8d877c', weight: 4, opacity: .45, lineJoin: 'round' }).addTo(routeLayer);
  });
}

function animateDay(date, token, spec) {
  return new Promise(resolve => {
    const geom = spec ? spec.geom : routes[date]?.geometry;
    if (!geom || geom.length < 2) return resolve();
    const color = spec ? spec.color : dayColor(date), cum = cumulative(geom), total = cum[cum.length - 1];
    const duration = spec ? 3500 : Math.min(9000, Math.max(3000, total / 1000 * 45)); // ~45 ms per km
    const trail = Math.max(total * 0.22, 1500), N = 16;
    const passed = L.polyline([], { color, weight: 4, opacity: .35, lineJoin: 'round' }).addTo(animLayer);
    const segs = Array.from({ length: N }, (_, k) => L.polyline([], { color, weight: 7, opacity: (1 - k / N) * .95, lineCap: 'round', lineJoin: 'round' }).addTo(animLayer));
    const head = L.circleMarker(geom[0], { radius: 7, color: '#fff', weight: 3, fillColor: color, fillOpacity: 1 }).addTo(animLayer);
    const label = $('#animLabel');
    label.hidden = false; label.style.setProperty('--c', color);
    label.textContent = spec ? spec.label : `Day ${dayIndex(date) + 1} · ${dayLabel(date)}`;
    const t0 = performance.now(), fadeMs = 1400;
    function frame(now) {
      if (token !== animToken) return resolve();
      const el = now - t0, p = Math.min(1, el / duration);
      const eased = p < .5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      const d = eased * total;
      passed.setLatLngs(slice(geom, cum, 0, d));
      head.setLatLng(pointAt(geom, cum, d));
      // after arriving, keep running the tail into the head so the trail fades out
      const tail = el > duration ? trail * Math.max(0, 1 - (el - duration) / fadeMs) : trail;
      segs.forEach((s, k) => s.setLatLngs(slice(geom, cum, d - tail * (k + 1) / N, d - tail * k / N)));
      if (el < duration + fadeMs) requestAnimationFrame(frame);
      else { segs.forEach(s => animLayer.removeLayer(s)); resolve(); }
    }
    requestAnimationFrame(frame);
  });
}

async function playRoutes(dates) {
  if (!routeMode) await toggleRoute(true);
  stopAnimation();
  const token = ++animToken;
  animRunning = true; renderItinerary();
  greyAllRoutes();
  animLayer.clearLayers().addTo(map);
  const all = dates.length > 1;
  if (all) { const b = L.latLngBounds(dates.flatMap(d => routes[d]?.geometry || [])); if (b.isValid()) map.flyToBounds(b, { padding: [40, 40], duration: .6 }); }
  const jSpec = j => j && { geom: journeyGeom(j), color: j.color, label: `${MODE_ICON[j.mode]} ${j.segments.map(s => s.number).join(' + ')} · ${fmtDT(j.segments[0].from.time)}`, j };
  const seq = dates.map(d => ({ date: d }));
  if (all) { const o = jSpec(journey('outbound')), r = jSpec(journey('return')); if (o) seq.unshift({ spec: o }); if (r) seq.push({ spec: r }); }
  else if (dates[0] === DAYS[0] && journey('outbound')) seq.unshift({ spec: jSpec(journey('outbound')) });
  else if (dates[0] === LAST_DAY && journey('return')) seq.push({ spec: jSpec(journey('return')) });
  for (const step of seq) {
    if (token !== animToken) return;
    if (step.spec) {
      map.flyToBounds(L.latLngBounds(step.spec.geom), { padding: [40, 40], duration: .7 }); await new Promise(r => setTimeout(r, 800));
      await animateDay(null, token, step.spec);
      if (all || dates[0] === DAYS[0]) { const b = all ? L.latLngBounds(dates.flatMap(d => routes[d]?.geometry || [])) : dayBounds(dates[0]); if (b?.isValid()) map.flyToBounds(b, { padding: [40, 40], duration: .7, maxZoom: 13 }); await new Promise(r => setTimeout(r, 800)); }
      continue;
    }
    const date = step.date;
    if (!all) { const b = dayBounds(date); if (b) map.flyToBounds(b, { padding: [50, 50], duration: .6, maxZoom: 13 }); await new Promise(r => setTimeout(r, 700)); }
    await animateDay(date, token);
  }
  if (token !== animToken) return;
  setTimeout(() => { if (token === animToken) stopAnimation(); }, 1800);
}
function stopAnimation() {
  animToken++;
  animRunning = false;
  animLayer.clearLayers(); map.removeLayer(animLayer);
  const label = document.getElementById('animLabel'); if (label) label.hidden = true;
  drawRoutes();
  if (!$('#itin').hidden) renderItinerary();
}
