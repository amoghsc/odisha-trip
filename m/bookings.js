// Hotel bookings: per night, the booked hotel + confirmation details + uploaded vouchers (PDF / screenshots).
// One booking can cover several nights (check-in → check-out); it is saved straight away, for everyone.

const bookingOf = night => trip.nights[night]?.booking || null;
// the hotel a booking names — an existing option, or one typed in the form
function bookedHotel(night) {
  const n = trip.nights[night], b = n?.booking; if (!b) return null;
  // the option may be listed only on another night (a multi-night booking): use it from there
  const o = (b.optId && n.options.find(x => x.id === b.optId)) || (b.hotel && n.options.find(x => x.name === b.hotel)) || b.optId && ( NIGHTS.flatMap(k => trip.nights[k]?.options || []).find(x => x.id === b.optId));
  return o || { id: null, name: b.hotel || 'Booked hotel', link: b.link || '', image: '', lat: null, lng: null };
}
// Where a booking was made, worked out from its link, notes and voucher name: that site's "my trips" page, its Android app,
// and an address its iPhone app opens (only where the trips page itself does not open the app)
const TRIP_SITES = [
  [/makemytrip|\bMMT\b/i, 'MakeMyTrip', 'https://www.makemytrip.com/mytrips', 'com.makemytrip'],
  [/cleartrip|(^|\s)CT_\d/i, 'Cleartrip', 'https://www.cleartrip.com/accounts/trips', 'com.cleartrip.android', 'https://www.cleartrip.com/'],
  [/easemytrip/i, 'EaseMyTrip', 'https://mybookings.easemytrip.com/'],
  [/goibibo/i, 'Goibibo', 'https://www.goibibo.com/mytrips/'],
  [/agoda/i, 'Agoda', 'https://www.agoda.com/account/bookings.html'],
  [/booking\.com/i, 'Booking.com', 'https://secure.booking.com/mytrips.html'],
  [/airbnb/i, 'Airbnb', 'https://www.airbnb.co.in/trips/v1'],
];
function bookedVia(b) {
  const text = b ? [b.notes, b.conf, ...(b.files || []).map(f => f.name), b.link].join(' ') : '';
  const s = TRIP_SITES.find(([re]) => re.test(text));
  return s ? { name: s[1], url: s[2], android: s[3], ios: s[4] } : null;
}
const phonesOf = b => (b?.phone || '').split(/[,;\/]/).map(s => s.trim()).filter(s => s.replace(/\D/g, '').length >= 6);
const telHref = s => { const d = s.replace(/[^\d+]/g, ''); return 'tel:' + (/^[6-9]\d{9}$/.test(d) ? '+91' + d : d); };
function bookingPrint(b) { // the line under a booked night in the PDFs
  const via = bookedVia(b);
  return ['Booked', b.conf && 'confirmation ' + esc(b.conf), b.room && esc(b.room), b.paid && esc(b.paid),
    ...phonesOf(b).map(p => `<a href="${telHref(p)}">${esc(p)}</a>`), via && `<a href="${via.url}">my trips on ${via.name}</a>`].filter(Boolean).join(' · ');
}

const nightsBetween = (ci, co) => NIGHTS.filter(n => n >= ci && n < co);
const nightsWithBooking = id => NIGHTS.filter(n => bookingOf(n)?.id === id);
const fmtSize = b => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const BOOKING_FIELDS = [
  ['conf', 'Booking / confirmation no.', 'e.g. 1234567890'],
  ['room', 'Room', 'e.g. Deluxe double, breakfast included'],
  ['guests', 'Guests', 'e.g. 2 adults, 1 child'],
  ['paid', 'Amount', 'e.g. ₹5,200 paid · or pay at hotel'],
  ['phone', 'Hotel phone', ''],
];

// small inline marker used in the Days panel, Stays and the itinerary
function bookingTag(night) {
  const b = bookingOf(night);
  return b ? `<button class="bk-tag on" data-booking="${night}" title="Show booking details">🧾 Booked${b.conf ? ' · ' + esc(b.conf) : ''}</button>`
    : `<button class="bk-tag" data-booking="${night}" title="Add the booking for this night">+ booking</button>`;
}

function bookingDialog() {
  let d = document.getElementById('bkDialog');
  if (!d) {
    d = document.createElement('dialog'); d.id = 'bkDialog'; document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); // click outside closes
  }
  return d;
}

function openBooking(night, edit = false) {
  const b = bookingOf(night);
  if (!b || edit) return bookingForm(night, b);
  const h = bookedHotel(night), i = NIGHTS.indexOf(night);
  const span = nightsWithBooking(b.id);
  const d = bookingDialog();
  const row = (label, v) => v ? `<div class="bk-row"><span>${label}</span><b>${esc(v)}</b></div>` : '';
  d.innerHTML = `<div class="bk" style="--c:${dayColor(night)}">
    <header><span class="dbadge">Night ${NIGHTS.indexOf(span[0]) + 1}${span.length > 1 ? `–${NIGHTS.indexOf(span[span.length - 1]) + 1}` : ''}</span>
      <h3>${h.link ? `<a target="_blank" rel="noopener" href="${esc(h.link)}">${esc(h.name)} ↗</a>` : esc(h.name)}</h3>
      <button class="x" data-bk="close" title="Close">✕</button></header>
    ${h.image ? `<img class="bk-img" src="${esc(h.image)}" alt="" referrerpolicy="no-referrer">` : ''}
    ${h.address ? `<p class="muted">${esc(h.address)}</p>` : ''}
    ${row('Check-in', b.checkIn && dayLabel(b.checkIn, true))}
    ${row('Check-out', b.checkOut && dayLabel(b.checkOut, true))}
    ${BOOKING_FIELDS.map(([k, label]) => row(label, b[k])).join('')}
    ${b.notes ? `<div class="bk-notes">${esc(b.notes)}</div>` : ''}
    ${b.files?.length ? `<div class="bk-files"><span>Booking documents</span>${b.files.map(f =>
      `<button class="bk-file" data-file="${f.id}" data-mime="${esc(f.mime)}">${/pdf/.test(f.mime) ? '📄' : '🖼️'} ${esc(f.name)} <small>${fmtSize(f.size)}</small></button>`).join('')}</div>` : ''}
    <footer><span class="muted">Added by ${esc(person(b.by)?.name || b.by || '—')}${b.at ? ' · ' + esc(b.at) : ''}</span>
      <span><button class="lnk danger" data-bk="remove">remove</button> <button class="btn small" data-bk="edit">Edit</button></span></footer>
  </div>`;
  d.onclick = async e => {
    if (e.target === d) return d.close();
    const f = e.target.closest('[data-file]'); if (f) return viewFile(f.dataset.file);
    const a = e.target.closest('[data-bk]')?.dataset.bk;
    if (a === 'close') d.close();
    if (a === 'edit') bookingForm(night, b);
    if (a === 'remove' && confirm(`Remove the booking for ${span.length > 1 ? span.length + ' nights' : 'this night'}? The hotel stays chosen.`)) {
      await postBooking(span, null); d.close(); toast('Booking removed');
    }
  };
  if (!d.open) d.showModal();
}

function bookingForm(night, b) {
  const n = trip.nights[night], d = bookingDialog(), i = NIGHTS.indexOf(night);
  const keep = [...(b?.files || [])]; let fresh = [];
  const ci = b?.checkIn || night, co = b?.checkOut || nextDay(night);
  const optSel = b ? (b.optId || (b.hotel ? '__other' : '')) : (n.chosen || '');
  const choices = [...n.options]; if (b?.optId && !choices.some(o => o.id === b.optId)) choices.unshift(bookedHotel(night));
  d.innerHTML = `<form class="bk" style="--c:${dayColor(night)}" method="dialog">
    <header><span class="dbadge">Night ${i + 1}</span><h3>${b ? 'Edit booking' : 'Add booking'} · ${esc(n.base.name)}</h3>
      <button type="button" class="x" data-bk="close" title="Close">✕</button></header>
    <label class="bk-f">Hotel
      <select name="optId">${choices.map(o => `<option value="${o.id}" ${o.id === optSel ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}
        <option value="__other" ${optSel === '__other' || !choices.length ? 'selected' : ''}>Another hotel…</option></select></label>
    <div class="bk-other" ${optSel === '__other' || !choices.length ? '' : 'hidden'}>
      <label class="bk-f">Hotel name<input name="hotel" value="${esc(b?.hotel || '')}" placeholder="Name of the hotel you booked"></label>
      <label class="bk-f">Link<input name="link" value="${esc(b?.link || '')}" placeholder="Booking / Google Maps link (optional)"></label></div>
    <div class="bk-2"><label class="bk-f">Check-in<input type="date" name="checkIn" value="${ci}" min="${NIGHTS[0]}" max="${NIGHTS[NIGHTS.length - 1]}" required></label>
      <label class="bk-f">Check-out<input type="date" name="checkOut" value="${co}" min="${nextDay(NIGHTS[0])}" max="${nextDay(NIGHTS[NIGHTS.length - 1])}" required></label></div>
    <p class="muted bk-span"></p>
    ${BOOKING_FIELDS.map(([k, label, ph]) => `<label class="bk-f">${label}<input name="${k}" value="${esc(b?.[k] || '')}" placeholder="${esc(ph)}"></label>`).join('')}
    <label class="bk-f">Notes<textarea name="notes" rows="3" placeholder="Paste the booking email text, check-in time, cancellation terms…">${esc(b?.notes || '')}</textarea></label>
    <div class="bk-f">Booking documents <span class="muted">(PDF or screenshot, up to 6 MB each)</span>
      <div class="bk-flist"></div>
      <label class="bk-drop"><input type="file" name="files" accept="application/pdf,image/*" multiple hidden>📎 Upload voucher / screenshot — or drop files here</label></div>
    <footer><span class="muted bk-status"></span><span><button type="button" class="lnk" data-bk="close">cancel</button> <button class="btn small" type="submit">Save booking</button></span></footer>
  </form>`;
  const f = d.querySelector('form');
  const drawFiles = () => {
    f.querySelector('.bk-flist').innerHTML = [...keep.map((x, k) => ['k', k, x]), ...fresh.map((x, k) => ['n', k, x])]
      .map(([t, k, x]) => `<span class="bk-chip">${/pdf/.test(x.mime || x.type) ? '📄' : '🖼️'} ${esc(x.name)} <small>${fmtSize(x.size)}</small><button type="button" data-drop="${t}${k}" title="Remove">✕</button></span>`).join('');
  };
  const drawSpan = () => {
    const ns = nightsBetween(f.checkIn.value, f.checkOut.value);
    f.querySelector('.bk-span').textContent = !ns.length ? 'Check-out must be after check-in.'
      : ns.length === 1 ? `Covers night ${NIGHTS.indexOf(ns[0]) + 1} (${dayLabel(ns[0])}).`
      : `Covers ${ns.length} nights: ${ns.map(x => NIGHTS.indexOf(x) + 1).join(', ')} — the booking shows on each of them.`;
  };
  const addFiles = list => {
    for (const x of list) { if (x.size > 6.5e6) { toast(`${x.name} is over 6 MB`); continue; } fresh.push(x); }
    drawFiles();
  };
  drawFiles(); drawSpan();
  f.optId.onchange = () => { f.querySelector('.bk-other').hidden = f.optId.value !== '__other'; };
  f.checkIn.onchange = () => { if (f.checkOut.value <= f.checkIn.value) f.checkOut.value = nextDay(f.checkIn.value); drawSpan(); };
  f.checkOut.onchange = drawSpan;
  f.files.onchange = () => { addFiles(f.files.files); f.files.value = ''; };
  const drop = f.querySelector('.bk-drop');
  drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); };
  drop.ondragleave = () => drop.classList.remove('over');
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); addFiles(e.dataTransfer.files); };
  d.onclick = e => {
    if (e.target === d) return d.close();
    const x = e.target.closest('[data-drop]')?.dataset.drop;
    if (x) { (x[0] === 'k' ? keep : fresh).splice(+x.slice(1), 1); drawFiles(); }
    if (e.target.closest('[data-bk="close"]')) d.close();
  };
  f.onsubmit = async e => {
    e.preventDefault();
    const ns = nightsBetween(f.checkIn.value, f.checkOut.value);
    if (!ns.length) return toast('Check-out must be after check-in');
    const other = f.optId.value === '__other';
    if (other && !f.hotel.value.trim()) return toast('Type the hotel name');
    const status = f.querySelector('.bk-status'), btn = f.querySelector('[type=submit]');
    btn.disabled = true;
    try {
      const files = [...keep];
      for (const [k, x] of fresh.entries()) {
        status.textContent = `Uploading ${k + 1} of ${fresh.length}…`;
        const r = await fetch('/api/file', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: x.name, mime: x.type || 'application/octet-stream', data: await toBase64(x) }) });
        const j = await r.json(); if (!r.ok) throw new Error(j.error || 'upload failed');
        files.push({ id: j.id, name: x.name, mime: x.type || '', size: x.size });
      }
      status.textContent = 'Saving…';
      const picked = choices.find(o => o.id === f.optId.value); // keep the name too, for nights that don't list this option
      const nb = { id: b?.id || uid('bk'), optId: other ? '' : f.optId.value, hotel: other ? f.hotel.value.trim() : picked.name, link: other ? f.link.value.trim() : (picked.link || ''),
        checkIn: f.checkIn.value, checkOut: f.checkOut.value, notes: f.notes.value.trim(), files };
      for (const [k] of BOOKING_FIELDS) nb[k] = f[k].value.trim();
      const dropped = b ? nightsWithBooking(b.id).filter(x => !ns.includes(x)) : [];
      if (dropped.length) await postBooking(dropped, null, true);
      await postBooking(ns, nb);
      toast(`Booking saved for ${ns.length > 1 ? ns.length + ' nights' : 'night ' + (NIGHTS.indexOf(ns[0]) + 1)}`);
      openBooking(ns.includes(night) ? night : ns[0]);
    } catch (err) { status.textContent = ''; toast('Could not save: ' + err.message, 5000); }
    btn.disabled = false;
  };
  if (!d.open) d.showModal();
}

const toBase64 = file => new Promise((ok, bad) => {
  const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = () => bad(r.error); r.readAsDataURL(file);
});

async function postBooking(nights, booking, quiet) {
  const r = await fetch('/api/booking', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nights, booking }) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || 'not saved');
  trip = normTrip(j.trip); // saved for everyone straight away
  if (!quiet) { renderAll(); if (routeMode) scheduleRoutes(); }
}

async function viewFile(id) {
  const w = window.open('', '_blank'); // open now, so the popup isn't blocked while the file loads
  if (w) w.document.write('<p style="font:14px system-ui;padding:20px">Opening the booking document…</p>');
  try {
    const r = await fetch('/api/file/' + id); if (!r.ok) throw new Error('not found');
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url; else location.href = url;
  } catch (e) { if (w) w.close(); toast('Could not open the document: ' + e.message); }
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-booking]'); if (!t) return;
  e.preventDefault(); e.stopPropagation();
  openBooking(t.dataset.booking);
}, true);
