// Train / flight journeys: cards for the itinerary, one-liners for the Days panel,
// dashed lines on the map, and geometry for the route animation.
// Data lives in trip.journeys (filled from the booking emails).
const MODE_ICON = { train: '🚆', flight: '✈️' };
const journey = when => (trip.journeys || []).find(j => j.when === when);

function fmtDT(iso, withDay = true) {
  const d = new Date(iso + ':00');
  const day = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
  return `${withDay ? day + ' · ' : ''}${fmtTime(d.getHours() * 60 + d.getMinutes())}`;
}
const minsBetween = (a, b) => (new Date(b + ':00') - new Date(a + ':00')) / 60000;

function journeySummary(j) {
  if (!j) return '';
  const s0 = j.segments[0], s1 = j.segments[j.segments.length - 1];
  const nums = j.segments.map(s => s.number).join(' + ');
  return `${MODE_ICON[j.mode]} <b>${esc(nums)}</b> ${esc(s0.from.code)} ${fmtDT(s0.from.time)} → ${esc(s1.to.code)} ${fmtDT(s1.to.time, s0.from.time.slice(0, 10) !== s1.to.time.slice(0, 10))} · PNR ${esc(j.pnr)}`;
}

function journeyCard(j) {
  if (!j) return '';
  const pe = id => trip.people.find(p => p.id === id);
  const s0 = j.segments[0], sN = j.segments[j.segments.length - 1];
  let segs = '';
  j.segments.forEach((s, i) => {
    if (i > 0) {
      const lay = minsBetween(j.segments[i - 1].to.time, s.from.time);
      segs += `<div class="jlay">⏳ ${fmtDur(lay)} layover in ${esc(s.from.name)} (${esc(s.from.code)})</div>`;
    }
    const seats = Object.entries(s.seats || {}).map(([id, seat]) =>
      `<span class="jseat"><i class="pdot" style="background:${pe(id)?.color}">${esc(pe(id)?.short || id)}</i>${esc(seat)}</span>`).join('');
    segs += `<div class="jseg" data-hl="jseg:${j.id}:${i}" title="Show on map">
      <div class="jnum">${esc(s.number)}</div>
      <div class="jend"><b>${fmtDT(s.from.time, false)}</b><span>${esc(s.from.code)}${s.from.terminal ? ' · ' + esc(s.from.terminal) : ''}</span><small>${esc(s.from.name)} · ${fmtDT(s.from.time).split(' · ')[0]}</small></div>
      <div class="jline"><span>${fmtDur(minsBetween(s.from.time, s.to.time))}</span></div>
      <div class="jend r"><b>${fmtDT(s.to.time, false)}</b><span>${esc(s.to.code)}${s.to.terminal ? ' · ' + esc(s.to.terminal) : ''}</span><small>${esc(s.to.name)} · ${fmtDT(s.to.time).split(' · ')[0]}</small></div>
      ${seats ? `<div class="jseats">${j.mode === 'train' ? 'Berths' : 'Seats'}: ${seats}</div>` : ''}
    </div>`;
  });
  const facts = [['PNR', j.pnr], ['Booking', j.bookingRef], ['Class', j.class], ['Distance', j.distance], ['Baggage', j.baggage], ['Meals', j.meal], ['Fare', j.fare], ['Booked via', j.booked]]
    .filter(([, v]) => v).map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('');
  return `<section class="jcard ${j.mode}" style="--jc:${j.color}">
    <header><span class="jmode">${MODE_ICON[j.mode]} ${j.mode === 'train' ? 'Train' : 'Flight'}</span>
      <h4>${esc(j.title)}</h4><span class="jop">${esc(j.operator || '')}</span></header>
    ${segs}
    ${j.status ? `<div class="jstatus">ℹ️ ${esc(j.status)}</div>` : ''}
    <dl class="jfacts">${facts}</dl>
    <div class="jlinks no-print">${(j.links || []).map(l => `<a class="btn tiny ghost" target="_blank" rel="noopener" href="${esc(l.url)}">${esc(l.label)} ↗</a>`).join('')}</div>
  </section>`;
}

// ---- map: dashed long-distance lines, endpoints outside Odisha
const journeyLayer = L.layerGroup();
function interp(a, b, n = 60) {
  // gentle arc so train/flight lines don't sit on top of each other
  const pts = [], mx = (a.lat + b.lat) / 2, my = (a.lng + b.lng) / 2;
  const dx = b.lng - a.lng, dy = b.lat - a.lat, bend = 0.12;
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    pts.push([u * u * a.lat + 2 * u * t * (mx + dx * bend) + t * t * b.lat, u * u * a.lng + 2 * u * t * (my - dy * bend) + t * t * b.lng]);
  }
  return pts;
}
function segGeom(s) { return interp(s.from, s.to); }
function journeyGeom(j) { return j.segments.flatMap(segGeom); }

function drawJourneys() {
  journeyLayer.clearLayers();
  if (!routeMode || !trip.journeys) { map.removeLayer(journeyLayer); return; }
  journeyLayer.addTo(map);
  trip.journeys.forEach(j => j.segments.forEach((s, i) => {
    const dim = focusedDate && !((j.when === 'outbound' && focusedDate === DAYS[0]) || (j.when === 'return' && focusedDate === LAST_DAY));
    L.polyline(segGeom(s), { color: dim ? '#8d877c' : j.color, weight: 3, opacity: dim ? .35 : .8, dashArray: j.mode === 'train' ? '2 8' : '10 8', lineCap: 'round' })
      .bindTooltip(`${MODE_ICON[j.mode]} ${esc(s.number)} · ${esc(s.from.code)} ${fmtDT(s.from.time)} → ${esc(s.to.code)} ${fmtDT(s.to.time)}`, { sticky: true })
      .on('mouseover', () => listHighlight(`jseg:${j.id}:${i}`, true)).on('mouseout', () => listHighlight('', false))
      .addTo(journeyLayer);
    [s.from, s.to].forEach(p => {
      if (Math.abs(p.lat - 20.26) < .1 && Math.abs(p.lng - 85.83) < .1) return; // BBS/BBI already shown
      L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', iconSize: [44, 22], iconAnchor: [22, 11], html: `<div class="jpin" style="--jc:${j.color}">${MODE_ICON[j.mode]} ${esc(p.code)}</div>` }) })
        .bindTooltip(`${esc(p.name)}${p.terminal ? ' ' + esc(p.terminal) : ''}`).addTo(journeyLayer);
    });
  }));
}
