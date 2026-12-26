// Stays: one shared list of hotels for the whole trip (like Places). Any stay can be picked for any night.
// Stored once as trip.stays; every night's `options` is the same list, so older copies of the page keep working.

const stayName = o => (o.name || '').trim().toLowerCase().replace(/\s+/g, ' ');

// Fills in missing days/nights and folds the old per-night hotel lists into one. Returns the same trip.
function normTrip(t) {
  for (const d of DAYS) t.days[d] ||= { start: '08:30', note: '' };
  for (const n of NIGHTS) { t.nights[n] ||= { base: BASES[0], chosen: null }; t.nights[n].options ||= []; }
  normTrip.migrated = !t.stays;
  const pool = t.stays ||= [], ids = {};
  const savedVotes = new Map(pool.map(s => [s.id, { ...s.votes }]));
  for (const n of NIGHTS) for (const o of t.nights[n].options) {
    if (!o) continue;
    const s = pool.find(x => x.id === o.id);
    if (s) { // same stay: a vote that differs from the list was cast on one night's copy — take it
      const was = savedVotes.get(s.id); if (!was) continue;
      for (const pp of t.people) if (!!o.votes?.[pp.id] !== !!was[pp.id]) (s.votes ||= {})[pp.id] = !!o.votes?.[pp.id];
      continue;
    }
    const dup = pool.find(x => (o.link && x.link === o.link) || stayName(x) === stayName(o));
    if (!dup) { pool.push(structuredClone(o)); continue; }
    ids[o.id] = dup.id; // the same hotel, added under another night
    for (const [k, v] of Object.entries(o)) if (k !== 'id' && k !== 'votes' && (dup[k] == null || dup[k] === '')) dup[k] = v;
    if (o.price) { dup.price = o.price; dup.priceNote = o.priceNote || ''; } // the later night has the later price
    if (o.notes && !(dup.notes || '').includes(o.notes)) dup.notes = [dup.notes, o.notes].filter(Boolean).join('\n');
    for (const [k, v] of Object.entries(o.votes || {})) if (v) (dup.votes ||= {})[k] = true;
  }
  for (const n of NIGHTS) {
    const nn = t.nights[n]; nn.options = pool;
    if (ids[nn.chosen]) nn.chosen = ids[nn.chosen];
    if (ids[nn.booking?.optId]) nn.booking.optId = ids[nn.booking.optId];
  }
  for (const v of t.versions || []) for (const n of NIGHTS) if (ids[v.plan?.nights?.[n]]) v.plan.nights[n] = ids[v.plan.nights[n]];
  return t;
}

const stayById = id => trip.stays.find(s => s.id === id);
const stayForNight = n => trip.nights[n].booking ? bookedHotel(n) : stayById(trip.nights[n].chosen);
const nightsAt = id => NIGHTS.filter(n => stayForNight(n)?.id === id);

function pickStay(night, id) {
  const n = trip.nights[night], i = NIGHTS.indexOf(night) + 1;
  if (n.booking) { toast(`Night ${i} is booked at ${bookedHotel(night).name} — change the booking to switch`, 4000); return openBooking(night); }
  n.chosen = n.chosen === id ? null : id;
  commit();
  toast(n.chosen ? `Night ${i} → ${stayById(id).name}` : `Night ${i}: no stay chosen`);
}

// how a stay sits between the day's last stop and the next morning's first
function stayDistances(o, night) {
  if (o?.lat == null) return { sum: Infinity, text: '<span class="warnc">no location yet</span>' };
  const today = poisForDay(night), a = today[today.length - 1], b = poisForDay(nextDay(night))[0];
  const da = a ? haversine(o, a) * 1.3 : 0, db = b ? haversine(o, b) * 1.3 : 0;
  return { sum: da + db, text: [a && `~${fmtKm(da)} from ${esc(a.name)}`, b && `~${fmtKm(db)} to ${esc(b.name)}`].filter(Boolean).join(' · ') };
}

let pickingNight = null; // the night whose list of stays is open
const voteChips = o => trip.people.filter(pp => o.votes?.[pp.id]).map(v => `<i style="color:${v.color}">${esc(v.short)}</i>`).join(' ');

function nightPicker(night, i) {
  const n = trip.nights[night], c = stayForNight(night), open = pickingNight === night;
  const thumb = o => o?.image ? `<img class="nthumb" src="${esc(o.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : '<span class="nthumb ph">🛏</span>';
  const current = `<div class="npick" ${c?.id ? `data-hl="hotel:${c.id}"` : ''}>${thumb(c)}<div class="nbody">${c ? `<b>${esc(c.name)}</b>${c.price ? ` <span class="price">${esc(c.price)}</span>` : ''}<div class="odist">${stayDistances(c, night).text}</div>` : '<span class="warnc">No stay chosen yet</span>'}</div>
    ${n.booking ? '' : `<button class="btn small ghost" data-picknight="${night}" aria-expanded="${open}">${open ? 'Close' : c ? 'Change' : 'Choose'} ${open ? '▴' : '▾'}</button>`}</div>`;
  let list = '';
  if (open && !n.booking) {
    const rows = trip.stays.map(o => ({ o, d: stayDistances(o, night) })).sort((x, y) => x.d.sum - y.d.sum);
    list = `<div class="nlist"><div class="odist">All ${rows.length} stays, nearest to this day's stops first</div>${rows.map(({ o, d }) => `
      <label class="nopt ${n.chosen === o.id ? 'on' : ''}" data-hl="hotel:${o.id}"><input type="radio" name="ch-${night}" data-choose="${night}:${o.id}" ${n.chosen === o.id ? 'checked' : ''}>
        ${thumb(o)}<span class="nbody"><b>${esc(o.name)}</b>${o.price ? ` <span class="price">${esc(o.price)}</span>` : ''} ${voteChips(o) ? `<span class="nv">♥ ${voteChips(o)}</span>` : ''}<span class="odist">${d.text}</span></span></label>`).join('') || '<p class="muted">Add a stay above first.</p>'}
      ${n.chosen ? `<button class="lnk" data-clearnight="${night}">leave this night open</button>` : ''}</div>`;
  }
  return `<div class="night-card card" id="night-${night}" style="--c:${dayColor(night)}">
    <div class="card-h"><h3><span class="dbadge">Night ${i + 1}</span> ${dayLabel(night)} → ${dayLabel(nextDay(night))}</h3>
      <select data-base="${night}" title="Area for this night">${BASES.map(b => `<option ${b.name === n.base.name ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></div>
    ${current}${list}
    <div class="bk-line">${n.booking ? `<span>${dayLabel(n.booking.checkIn)} → ${dayLabel(n.booking.checkOut)}${n.booking.files?.length ? ` · ${n.booking.files.length} document${n.booking.files.length > 1 ? 's' : ''}` : ''}</span>` : '<span class="muted">Not booked yet</span>'} ${bookingTag(night)}</div>
  </div>`;
}

function stayCard(o) {
  const at = nightsAt(o.id);
  return `<li class="opt ${at.length ? 'chosen' : ''} ${o.loading ? 'loading' : ''}" data-opt="${o.id}" data-hl="hotel:${o.id}">
    ${o.image ? `<img class="othumb" src="${esc(o.image)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : o.loading ? '<div class="othumb skel"></div>' : ''}
    <div class="obody">
      <div class="oname">${o.link ? `<a target="_blank" rel="noopener" href="${esc(o.link)}">${esc(o.name)} ↗</a>` : esc(o.name)}
        ${o.link ? `<span class="host">${esc(hostOf(o.link))}</span>` : ''}${o.price ? `<span class="price" title="${esc(o.priceNote || '')}">${esc(o.price)}${o.priceNote ? '*' : ''}</span>` : ''}</div>
      ${o.loading ? '<div class="odist fetching">Fetching photo, price & location…</div>' : ''}
      ${o.address ? `<div class="odist">${esc(o.address)}</div>` : ''}
      ${o.priceNote ? `<div class="odist">*${esc(o.priceNote)} — check your dates${o.googleHotels ? ` on <a target="_blank" rel="noopener" href="${esc(o.googleHotels)}">Google Hotels</a>` : ''}</div>` : ''}
      ${o.lat == null && !o.loading ? '<div class="odist warnc">no location yet</div>' : ''}
      ${o.website ? `<div class="odist"><a target="_blank" rel="noopener" href="${esc(o.website)}">hotel site</a></div>` : ''}
      ${o.notes ? `<div class="onotes">${esc(o.notes)}</div>` : ''}
      <div class="onights"><span>Stay here on night</span>${NIGHTS.map((n, i) => `<button class="nchip ${at.includes(n) ? 'on' : ''}" style="--c:${dayColor(n)}" data-staynight="${n}:${o.id}" aria-pressed="${at.includes(n)}" title="${dayLabel(n)}${trip.nights[n].booking ? ' · booked' : ''}">${i + 1}</button>`).join('')}</div>
      <div class="oacts">
        <button class="vote ${o.votes?.[whoami] ? 'on' : ''}" data-vote="${o.id}">♥ ${voteChips(o)}</button>
        <button class="lnk" data-loc="${o.id}">📍 ${o.lat != null ? 'move' : 'set location'}</button>
        <button class="lnk" data-edit="${o.id}">edit</button>
        ${o.link ? `<button class="lnk" data-refresh="${o.id}">↻ details</button>` : ''}
        <button class="lnk danger" data-rm="${o.id}">remove</button>
      </div>
    </div></li>`;
}

function renderStays() {
  $('#tab-stays').innerHTML = `
    <form class="addopt addbox" data-add="1">
      <input name="link" placeholder="Paste a hotel link: name, photo, price & location fill in">
      <div class="row"><input name="name" placeholder="Name (only if the link has none)"><input name="price" placeholder="₹ / night (auto)" class="price-in"></div>
      <div class="row"><select name="area" title="Helps find the right hotel">
        <option value="">Anywhere in Odisha</option>${BASES.map(b => `<option>${esc(b.name)}</option>`).join('')}</select>
        <input name="notes" placeholder="Notes (pool, breakfast…)"><button class="btn small">Add stay</button></div>
    </form>
    <h3 class="stays-h">Where you sleep each night</h3>
    ${NIGHTS.map(nightPicker).join('')}
    <h3 class="stays-h">All stays <small>${trip.stays.length}</small></h3>
    <ul class="opts">${[...trip.stays].sort((a, b) => (nightsAt(a.id)[0] || 'z').localeCompare(nightsAt(b.id)[0] || 'z')).map(stayCard).join('') || '<li class="muted empty">No stays yet. Add the first one above.</li>'}</ul>`;
}

async function addHotel(form) {
  const fd = Object.fromEntries(new FormData(form)), link = fd.link.trim(), name = fd.name.trim();
  const have = trip.stays.find(s => (link && s.link === link) || (name && stayName(s) === stayName({ name })));
  if (have) { form.reset(); toast(`${have.name} is already in the list`); return $(`[data-opt="${have.id}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }
  const o = { id: uid('h'), name, userNamed: !!name, link, price: fd.price.trim(), notes: fd.notes.trim(), area: fd.area || '',
    lat: null, lng: null, votes: { [whoami]: true }, loading: !!link };
  if (!o.name) o.name = hostOf(link) ? `Hotel from ${hostOf(link)}` : 'Hotel';
  trip.stays.push(o); // every night shares this list
  form.reset(); commit();
  if (!link) return toast(`Added ${o.name}`);
  await refreshHotel(o.id, true);
  const s = stayById(o.id); if (!s) return; delete s.loading; commit();
  toast(s.lat == null ? `Added ${s.name} — couldn’t place it on the map, click 📍` : `Added ${s.name}${s.price ? ' · ' + s.price : ''}`);
}
async function refreshHotel(id, quiet) {
  const q = stayById(id); if (!q) return;
  const near = BASES.find(b => b.name === q.area) || (q.lat != null ? BASES.reduce((a, b) => haversine(b, q) < haversine(a, q) ? b : a) : undefined);
  try {
    const r = await (await fetch('/api/enrich', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: q.link, name: q.userNamed === true ? q.name : '', kind: 'hotel', near }) })).json();
    const o = stayById(id); if (!o) return; // the plan may have been reloaded meanwhile
    if (r.name && o.userNamed !== true) o.name = r.name;
    if (r.price && (!o.price || o.priceNote)) { o.price = r.price; o.priceNote = r.priceNote || ''; }
    for (const k of ['image', 'address', 'website', 'googleHotels']) if (r[k]) o[k] = r[k];
    if (r.lat != null && haversine(BASES[0], { lat: +r.lat, lng: +r.lng }) < 5e5) { o.lat = +r.lat; o.lng = +r.lng; } // ignore a namesake elsewhere in India
    o.enriched = true;
  } catch { if (!quiet) toast('Could not fetch details'); }
}
async function backfillHotels() {
  let n = 0;
  for (const { id } of [...trip.stays]) { const o = stayById(id);
    if (o && !o.enriched && o.link && (!o.image || o.lat == null || /^option from/i.test(o.name))) { await refreshHotel(id, true); n++; } }
  if (n) commit();
}
function removeStay(o) {
  const at = NIGHTS.filter(n => trip.nights[n].chosen === o.id);
  if (NIGHTS.some(n => trip.nights[n].booking?.optId === o.id)) return toast(`${o.name} is booked — remove the booking first`, 4000);
  if (!confirm(`Remove ${o.name} from the list?${at.length ? ` Night ${at.map(n => NIGHTS.indexOf(n) + 1).join(', ')} will have no stay chosen.` : ''}`)) return;
  trip.stays.splice(trip.stays.indexOf(o), 1);
  at.forEach(n => trip.nights[n].chosen = null);
  commit();
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-picknight],[data-staynight],[data-clearnight]'); if (!t) return;
  const d = t.dataset;
  if (d.picknight) { pickingNight = pickingNight === d.picknight ? null : d.picknight; renderStays(); }
  if (d.staynight) pickStay(...d.staynight.split(':'));
  if (d.clearnight) { pickingNight = null; pickStay(d.clearnight, trip.nights[d.clearnight].chosen); }
});
