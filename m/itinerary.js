// Timeline maths + the detailed interactive itinerary view.
// Uses globals from app.js at call time: trip, routes, dayStops, routeFresh, focusStop, save, renderAll.

function roundUp5(min) { return Math.max(5, Math.ceil(min / 5) * 5); }

// Build the timed sequence of a day from its stops and (if fresh) its road route.
function computeTimeline(date) {
  const stops = dayStops(date);
  const r = routeFresh(date) ? routes[date] : null;
  const factor = trip.roadFactor || 1.25;
  let t = toMin(trip.days[date]?.start);
  let km = 0, drive = 0, estimated = !r;
  const events = stops.map((s, i) => {
    let legIn = null;
    if (i > 0) {
      const prev = stops[i - 1];
      let dist, durMin;
      if (r) { dist = r.legs[i - 1].distance; durMin = r.legs[i - 1].duration * factor / 60; }
      else { dist = haversine(prev, s) * 1.35; durMin = dist / 1000 / 32 * 60; }
      const d = dist < 150 ? 0 : roundUp5(durMin);
      legIn = { distance: dist, drive: d, from: prev };
      t += d; km += dist; drive += d;
    }
    const arrive = t;
    const stay = s.kind === 'poi' ? (+s.poi.durationMin || 0) : s.role === 'checkin' ? 30 : 0;
    t += stay;
    return { stop: s, legIn, arrive, depart: t, stay };
  });
  const warnings = [];
  if (date === LAST_DAY) {
    const ap = events[events.length - 1];
    const by = toMin(trip.travel.inbound.reachAirportBy || '08:15');
    if (ap && ap.arrive > by) warnings.push(`Reaches the airport at ${fmtTime(ap.arrive)} — later than ${fmtTime(by)} for the 10 am flight.`);
  } else if (t > 21 * 60) warnings.push(`Day ends around ${fmtTime(t)} — that's late with Saee.`);
  if (drive > 300) warnings.push(`${fmtDur(drive)} in the car today.`);
  return { date, events, endMin: t, km, drive, estimated, warnings };
}

function nightSummary(night) {
  const n = trip.nights[night]; if (!n) return null;
  const chosen = n.booking ? bookedHotel(night) : n.options.find(o => o.id === n.chosen);
  return { base: n.base, chosen, count: n.options.length };
}

let itinDay = null; // null = all days, else index into DAYS

function renderItinerary() {
  const el = $('#itin');
  const tl = DAYS.map(computeTimeline);
  const unplaced = trip.pois.filter(p => !p.day);
  const noHotel = NIGHTS.filter(n => !trip.nights[n]?.chosen);
  const totalKm = tl.reduce((a, d) => a + d.km, 0), totalDrive = tl.reduce((a, d) => a + d.drive, 0);
  const pe = id => trip.people.find(p => p.id === id);
  const dots = p => (p.people || []).map(id => `<i class="pdot" style="background:${pe(id)?.color}" title="${esc(pe(id)?.name)}">${esc(pe(id)?.short)}</i>`).join('');
  const ob = trip.travel.outbound, ib = trip.travel.inbound;
  const single = itinDay != null;
  const cur = single ? DAYS[itinDay] : null;

  let html = `
  <div class="itin-head">
    <div>
      <div class="eyebrow">Full itinerary</div>
      <h2>${esc(trip.title)}</h2>
      <p class="muted">${DAYS.length} days · ${NIGHTS.length} nights in Odisha · ~${Math.round(totalKm / 1000)} km by road · ${fmtDur(totalDrive)} driving</p>
    </div>
    <div class="itin-actions no-print">
      <button class="btn small" data-act="download">Download PDF</button>
      <button class="btn small" data-act="copy">Copy for WhatsApp</button>
      <button class="btn small" data-act="ics">Add to calendar</button>
      <button class="btn small ghost" data-act="close">✕ Back to planning</button>
    </div>
    <div class="daynav no-print">
      <button class="btn small ${single ? 'ghost' : 'on'}" data-act="all">All days</button>
      <button class="btn small ghost" data-act="prev" ${single && itinDay === 0 ? 'disabled' : ''} title="Previous day">◀</button>
      <span class="dn-label" ${single ? `style="--c:${dayColor(cur)}"` : ''}>${single ? `Day ${itinDay + 1} · ${dayLabel(cur)}` : 'Day by day'}</span>
      <button class="btn small ghost" data-act="next" ${single && itinDay === DAYS.length - 1 ? 'disabled' : ''} title="Next day">▶</button>
      <button class="btn small primary" data-act="play">${typeof animRunning !== 'undefined' && animRunning ? '■ Stop' : `▶ Play ${single ? 'this day' : 'all routes'}`}</button>
    </div>
  </div>`;
  if (!single && (noHotel.length || unplaced.length || tl.some(d => d.estimated))) {
    html += `<div class="checklist no-print"><b>Before you finalise</b><ul>
      ${noHotel.length ? `<li>No hotel picked for ${noHotel.map(n => dayLabel(n)).join(', ')} — <a href="#" data-act="stays">open Stays</a></li>` : ''}
      ${unplaced.length ? `<li>${unplaced.length} place(s) not in any day: ${unplaced.map(p => esc(p.name)).join(', ')}</li>` : ''}
      ${tl.some(d => d.estimated) ? `<li>Some times are straight-line estimates — press <b>Show route</b> for road distances.</li>` : ''}
    </ul></div>`;
  }
  if (!single || itinDay === 0) html += journey('outbound') ? journeyCard(journey('outbound')) : `<div class="travel-blk"><span class="t">31 Dec</span><div>🚆 ${esc(ob.from)} → ${esc(ob.to)}</div></div>`;

  tl.forEach((d, di) => {
    if (single && di !== itinDay) return;
    const date = d.date, color = dayColor(date), day = trip.days[date] || {};
    html += `<article class="iday" id="day-${di + 1}" style="--c:${color}">
      <header><div class="dnum">Day ${di + 1}</div><div><h3>${dayLabel(date, true)}</h3>
      <div class="muted">${fmtKm(d.km)} · ${fmtDur(d.drive)} on the road · ${fmtTime(d.events[0]?.arrive ?? 0)} – ${fmtTime(d.endMin)}${d.estimated ? ' · <i>estimated</i>' : ''}</div>
      <div class="dwx">${wxChip(date, true)}</div></div></header>`;
    d.warnings.forEach(w => html += `<div class="warn">⚠ ${esc(w)}</div>`);
    html += '<ol class="timeline">';
    d.events.forEach((ev, ei) => {
      const s = ev.stop;
      if (ev.legIn && ev.legIn.drive) {
        html += `<li class="leg" data-hl="leg:${date}:${ei}" title="Click to zoom to this drive"><span class="t"></span><span class="rail"></span><div class="body">🚗 ${fmtKm(ev.legIn.distance)} · ${fmtDur(ev.legIn.drive)} <a target="_blank" rel="noopener" href="${gmapsDir(ev.legIn.from, s)}">directions ↗</a></div></li>`;
      }
      if (s.kind === 'poi') {
        const p = s.poi, c = CATS[p.category] || CATS.other;
        html += `<li class="stop ${p.done ? 'done' : ''}" data-focus="${p.id}" data-hl="poi:${p.id}">
          <span class="t">${fmtTime(ev.arrive)}</span><span class="rail"><i></i></span>
          <div class="body">${p.image ? `<img class="tthumb" src="${esc(p.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : `<div class="tthumb ph">${c.icon}</div>`}
          <div class="tcol"><div class="nm"><a href="${esc(gmapsPlace(p))}" target="_blank" rel="noopener" data-focus="${p.id}">${esc(p.name)}</a> ${dots(p)}</div>
          <div class="meta">${c.icon} ${c.label} · ${fmtDur(ev.stay)} · until ${fmtTime(ev.depart)}<span class="mlink"> · <a target="_blank" rel="noopener" href="${esc(gmapsPlace(p))}">map ↗</a></span>
          <label class="no-print done-t"><input type="checkbox" data-done="${p.id}" ${p.done ? 'checked' : ''}> done</label>${mvButton('poi:' + p.id, '⇄ move')}</div>
          ${p.notes ? `<div class="notes">${esc(p.notes)}</div>` : ''}</div></div></li>`;
      } else {
        const label = anchorLabel(s, date);
        const icon = s.kind === 'airport' ? '✈️' : s.kind === 'station' ? '🚉' : '🛏️';
        html += `<li class="anchor ${s.kind === 'hotel' ? 'hotel' : ''}" data-hl="${hlKey(s)}" title="Show on map"><span class="t">${fmtTime(ev.arrive)}</span><span class="rail"><i></i></span><div class="body">
          ${s.kind === 'hotel' && s.image && (s.role === 'checkin' || s.role === 'newhotel') ? `<img class="tthumb sm" src="${esc(s.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
          <div class="tcol"><div class="nm">${icon} ${label.text} ${s.link ? `<a target="_blank" rel="noopener" href="${esc(s.link)}">${esc(s.name)} ↗</a>` : esc(s.name)}${s.tbd ? ' <span class="tag">hotel TBD</span>' : ''}${label.tag ? ` <span class="tag ${label.cls}">${label.tag}</span>` : ''}</div>
          ${label.sub ? `<div class="meta">${label.sub}</div>` : ''}</div></div></li>`;
      }
    });
    html += '</ol>';
    if (date !== LAST_DAY) {
      const ns = nightSummary(date), h = ns.chosen;
      const tonight = hotelFor(date), prevH = di > 0 ? hotelFor(prevNight(date)) : null;
      const cont = !h ? '' : di === 0 ? 'First night' : sameHotel(prevH, tonight) ? 'Same hotel as last night' : prevH.tbd ? 'Check-in night' : `New hotel — moved from ${esc(prevH.name)}`;
      html += `<div class="night" data-hl="${hlKey(tonight)}" title="Show on map">${h?.image ? `<img src="${esc(h.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}<div>
        <div class="nlabel">🌙 Night ${di + 1} · ${esc(ns.base.name)}${cont ? ` · <span class="cont">${cont}</span>` : ''}</div>
        ${h ? `<b>${h.link ? `<a target="_blank" rel="noopener" href="${esc(h.link)}">${esc(h.name)} ↗</a>` : esc(h.name)}</b>${h.price ? ` · ${esc(h.price)}` : ''}${h.address ? `<div class="naddr">${esc(h.address)}</div>` : ''}`
        : `<span class="tag warnc">not chosen</span> (${ns.count} stay${ns.count === 1 ? '' : 's'} to choose from)`}
        ${trip.nights[date].booking ? `<div class="naddr bk-print">${bookingPrint(trip.nights[date].booking)}</div>` : ''}
        <div class="no-print">${bookingTag(date)}</div></div></div>`;
    } else {
      html += journey('return') ? journeyCard(journey('return')) : `<div class="travel-blk"><span class="t">7 Jan</span><div>✈️ ${esc(ib.from)} → ${esc(ib.to)}</div></div>`;
    }
    html += `<div class="dnote-end"><textarea class="dnote-in no-print" data-note="${date}" rows="1" placeholder="Note for the day…">${esc(day.note || '')}</textarea>
      <p class="dnote dnote-print" data-for="${date}" ${day.note?.trim() ? '' : 'hidden'}>${esc(day.note || '')}</p></div>`;
    html += '</article>';
  });
  el.innerHTML = html;
  growAllNotes();
}

// Wording for hotel / station / airport rows, incl. same-vs-new hotel
function anchorLabel(s, date) {
  if (s.kind === 'station') return { text: 'Arrive at' };
  if (s.kind === 'airport') return { text: 'Airport:', sub: (() => { const tr = (trip.travel || {}).inbound || {}; const j = typeof journey === 'function' ? journey('return') : null; const s0 = j && j.segments && j.segments[0]; return (s0 ? (s0.number || s0.no || '') + ' ' : '') + 'flight ' + fmtTime(+(tr.depart || 'T10:25').split('T')[1].split(':')[0] * 60 + +(tr.depart || 'T10:25').split('T')[1].split(':')[1]) + ' — be at the airport by ' + fmtTime(+(tr.reachAirportBy || '08:25').split(':')[0] * 60 + +(tr.reachAirportBy || '08:25').split(':')[1]); })() };
  if (s.tbd) return { text: s.role === 'start' || s.role === 'checkout' ? 'Start from' : 'Night in' };
  switch (s.role) {
    case 'checkin': return { text: 'Check in:' };
    case 'start': return s.same ? { text: 'Start from', tag: 'same hotel', cls: 'sameh' } : { text: 'Start from', sub: 'Tonight’s hotel not chosen yet' };
    case 'checkout': return { text: 'Check out of', tag: date === LAST_DAY ? 'last morning' : 'moving hotel', cls: 'newh', sub: 'Pack the bags into the car' };
    case 'return': return date === DAYS[0] ? { text: 'Back to' } : { text: 'Back to', tag: 'same hotel as last night', cls: 'sameh' };
    case 'newhotel': return { text: 'Check in:', tag: 'new hotel', cls: 'newh', sub: s.from && !s.from.tbd ? `Changed from ${esc(s.from.name)}` : '' };
  }
  return { text: '' };
}

function setItinDay(i) {
  itinDay = i;
  if (typeof stopAnimation === 'function') stopAnimation();
  renderItinerary();
  $('#itin').scrollTop = 0;
  focusDay(i == null ? null : DAYS[i]);
}

function itineraryText() {
  const jText = j => j ? [`${MODE_ICON[j.mode]} ${j.title} · PNR ${j.pnr}${j.class ? ' · ' + j.class : ''}`,
    ...j.segments.map(s => `   ${s.number}: ${s.from.code} ${fmtDT(s.from.time)} → ${s.to.code} ${fmtDT(s.to.time)}${s.seats ? ' · ' + Object.entries(s.seats).map(([k, v]) => `${trip.people.find(p => p.id === k)?.name || k} ${v}`).join(', ') : ''}`)] : [];
  const lines = [`*${trip.title}*`, '', ...jText(journey('outbound'))];
  DAYS.forEach((date, i) => {
    const d = computeTimeline(date);
    lines.push('', `*Day ${i + 1} · ${dayLabel(date, true)}*`);
    d.events.forEach(ev => {
      const s = ev.stop;
      const drive = ev.legIn?.drive ? ` (🚗 ${fmtKm(ev.legIn.distance)}, ${fmtDur(ev.legIn.drive)})` : '';
      lines.push(`${fmtTime(ev.arrive)} ${s.kind === 'poi' ? s.poi.name : s.name}${drive}`);
    });
    if (date !== LAST_DAY) { const ns = nightSummary(date); lines.push(`🌙 ${ns.chosen ? ns.chosen.name + (ns.chosen.link ? ' ' + ns.chosen.link : '') : ns.base.name + ' (hotel TBD)'}`); }
  });
  lines.push('', ...jText(journey('return')));
  return lines.join('\n');
}

function itineraryICS() {
  const pad = n => String(n).padStart(2, '0');
  const stamp = (date, min) => { // IST → UTC
    const dt = new Date(`${date}T00:00:00+05:30`); dt.setMinutes(dt.getMinutes() + Math.round(min));
    return `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}T${pad(dt.getUTCHours())}${pad(dt.getUTCMinutes())}00Z`;
  };
  const icsEsc = s => String(s).replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
  const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//odisha-trip//planner//EN'];
  const ev = (uid, date, a, b, title, loc, desc) => out.push('BEGIN:VEVENT', `UID:${uid}@odisha-trip`, `DTSTAMP:${stamp('2026-12-01', 0)}`,
    `DTSTART:${stamp(date, a)}`, `DTEND:${stamp(date, Math.max(b, a + 15))}`, `SUMMARY:${icsEsc(title)}`, loc ? `LOCATION:${icsEsc(loc)}` : '', desc ? `DESCRIPTION:${icsEsc(desc)}` : '', 'END:VEVENT');
  (trip.journeys || []).forEach(j => j.segments.forEach((s, i) => {
    const d0 = s.from.time.slice(0, 10), m = t => { const [h, mi] = t.slice(11, 16).split(':').map(Number); return h * 60 + mi; };
    const end = m(s.to.time) + (s.to.time.slice(0, 10) !== d0 ? 1440 : 0);
    const seats = s.seats ? Object.entries(s.seats).map(([k, v]) => `${trip.people.find(p => p.id === k)?.name || k}: ${v}`).join(', ') : '';
    ev(`${j.id}-${i}`, d0, m(s.from.time), end, `${MODE_ICON[j.mode]} ${s.number} ${s.from.code}→${s.to.code} (PNR ${j.pnr})`, s.from.name,
      [j.title, j.class, seats, j.status, ...(j.links || []).slice(0, 2).map(l => `${l.label}: ${l.url}`)].filter(Boolean).join('\n'));
  }));
  DAYS.forEach(date => computeTimeline(date).events.forEach((e, i) => {
    if (e.stop.kind !== 'poi') return;
    const p = e.stop.poi;
    ev(`${date}-${p.id}`, date, e.arrive, e.depart, `${(CATS[p.category] || CATS.other).icon} ${p.name}`, `${p.lat},${p.lng}`, [p.notes, gmapsPlace(p)].filter(Boolean).join('\n'));
  }));
  out.push('END:VCALENDAR');
  return out.filter(Boolean).join('\r\n');
}

function wireItinerary() {
  $('#itin').addEventListener('click', e => {
    const a = e.target.closest('[data-act],[data-focus]');
    if (!a) return;
    if (a.dataset.focus && !e.target.closest('input')) { e.preventDefault(); focusStop(a.dataset.focus); return; }
    const act = a.dataset.act; if (!act) return;
    e.preventDefault();
    if (act === 'download') openExport();
    if (act === 'close') { setItinDay(null); showItinerary(false); }
    if (act === 'all') setItinDay(null);
    if (act === 'prev') setItinDay(itinDay == null ? 0 : Math.max(0, itinDay - 1));
    if (act === 'next') setItinDay(itinDay == null ? 0 : Math.min(DAYS.length - 1, itinDay + 1));
    if (act === 'play') { if (animRunning) stopAnimation(); else playRoutes(itinDay == null ? DAYS : [DAYS[itinDay]]); }
    if (act === 'stays') { showItinerary(false); switchTab('stays'); }
    if (act === 'copy') navigator.clipboard.writeText(itineraryText()).then(() => toast('Itinerary copied — paste it in WhatsApp'));
    if (act === 'ics') {
      const blob = new Blob([itineraryICS()], { type: 'text/calendar' });
      const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'odisha-trip-2027.ics'; link.click();
    }
  });
  $('#itin').addEventListener('change', e => {
    const id = e.target.dataset.done; if (!id) return;
    const p = trip.pois.find(x => x.id === id); p.done = e.target.checked; save(); renderItinerary();
  });
}
