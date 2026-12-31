// Travel days and the day diary, for the phone app. Loaded before m.js, which calls into it.
// 1. The train day (31 Dec) and the flight home: live status strip, stops, directions and Uber.
// 2. Diary: what a day cost, a short note, voice notes. Kept on the phone first, then saved for everyone.
const TRAIN_DAY = '2026-12-31';
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch { return d; } };
const post = (url, b, ms = 20000) => Promise.race([
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(async r => { const v = await r.json(); if (!r.ok) throw new Error(v.error || 'failed'); return v; }),
  new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
const clock = t => t ? fmtTime(toMin(t)) : '';
const isoTime = iso => iso.slice(11, 16);

// ---------------- live status ----------------
let live = load('odisha.live', {}), openTicks = new Set();
const legs = () => { const o = journey('outbound')?.segments[0], b = journey('return')?.segments || [];
  return [...(o ? [{ key: 'train', kind: 'train', no: o.number, date: o.from.time.slice(0, 10), seg: o }] : []),
    ...b.map((s, i) => ({ key: 'f' + i, kind: 'flight', no: s.number, date: s.from.time.slice(0, 10), from: s.from.code, seg: s }))]; };
// ask only around the journey itself, and stop once it is over
const wanted = l => { const t = appNow().getTime(), a = new Date(l.seg.from.time).getTime(), b = new Date(l.seg.to.time).getTime();
  return !/^(arrived|landed)$/.test(live[l.key]?.state) && t > a - (l.kind === 'train' ? 13 : 30) * 3600e3 && t < b + 15 * 3600e3; };
let liveBusy = false;
async function pollLive() {
  if (!trip || liveBusy || document.hidden) return; liveBusy = true;
  try {
    await Promise.all(legs().filter(wanted).map(async l => {
      try { const v = await post('/api/live', { kind: l.kind, no: l.no, date: l.date, from: l.from });
        if (!/^(unknown|early)$/.test(v.state) || !live[l.key]) live[l.key] = v; } catch (e) { console.warn('live', l.key, e.message); }
    }));
    localStorage.setItem('odisha.live', JSON.stringify(live));
  } finally { liveBusy = false; }
  patchLive();
}
const lateText = m => m >= 5 ? `${fmtDur(m)} late` : 'on time';
const oldNews = v => v?.got && !/^(early|unknown)$/.test(v.state) && Date.now() - v.got > 6 * 60e3 ? [`Last update ${new Date(v.got).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}`] : [];
function trainNews() {
  const j = journey('outbound'), s = j?.segments[0]; if (!s) return [];
  const known = n => j.stops?.find(x => x.code === n?.code)?.name || n?.name;
  const v = live.train, name = s.number, to = s.to.name, plan = isoTime(s.from.time), l = legs()[0];
  if (v?.state === 'before') return [...oldNews(v), v.leaves && v.leaves !== plan ? `${name} now leaves ${s.from.name} at ${clock(v.leaves)}, not ${clock(plan)}` : `${name} leaves ${s.from.name} at ${clock(plan)}`,
    v.platform && `Platform ${v.platform} expected, check the board`, v.message].filter(Boolean);
  if (v?.state === 'running') { const n = v.next[0], end = v.next.at(-1);
    return [...oldNews(v), `${name} is ${v.late >= 5 ? `running ${lateText(v.late)}` : 'on time'}`, v.where && `${v.standing ? 'At' : 'Passed'} ${v.where}${v.whereAt && v.whereAt !== '00:00' ? ` at ${clock(v.whereAt)}` : ''}`,
      n && n !== end && `Next stop ${known(n)} ${clock(n.arr)}${n.platform ? `, platform ${n.platform}` : ''}`, end && `${to} expected ${clock(end.arr)}${end.platform ? `, platform ${end.platform}` : ''}`, v.km && v.total && `${v.km} of ${v.total} km done`].filter(Boolean); }
  if (v?.state === 'arrived') return [`${name} reached ${to}${v.at ? ` at ${clock(v.at)}` : ''}, ${lateText(v.late)}`, v.platform && `Platform ${v.platform}`].filter(Boolean);
  return [`${name} leaves ${s.from.name} ${fmtDT(s.from.time)}`, `Reaches ${to} ${fmtDT(s.to.time)}`, l && wanted(l) && v?.state !== 'early' ? 'Live status is not available right now' : 'Live status starts on the morning of the journey'];
}
function flightNews() {
  const fs = legs().filter(l => l.kind === 'flight'); if (!fs.length) return [];
  const any = fs.some(l => live[l.key] && !/^(early|unknown)$/.test(live[l.key].state));
  const out = fs.flatMap((l, i) => { const v = live[l.key], s = l.seg, last = i === fs.length - 1;
    const at = (now, plan, late) => now || (late >= 5 ? hhmm(toMin(plan) + late) : plan);
    const dep = at(v?.depNow, v?.dep || isoTime(s.from.time), v?.lateDep), arr = at(v?.arrNow, v?.arr || isoTime(s.to.time), v?.lateArr);
    if (v?.state === 'cancelled') return [`${l.no} is CANCELLED. Call IndiGo`];
    if (v?.state === 'diverted') return [`${l.no} has been diverted`];
    if (v?.state === 'landed') return [`${l.no} landed in ${s.to.name} at ${clock(arr)}, ${lateText(v.lateArr)}`, last && v.belt && `Bags on belt ${v.belt}`];
    if (v?.state === 'flying') return [`${l.no} left ${s.from.name} at ${clock(dep)}, ${lateText(v.lateDep)}`, `Lands in ${s.to.name} about ${clock(arr)}`];
    if (v?.state === 'scheduled') return [`${l.no} ${v.lateDep >= 5 ? `delayed ${fmtDur(v.lateDep)}, leaves` : 'on time, leaves'} ${s.from.name} ${clock(dep)}`, v.gate && `Gate ${v.gate}`, !i && v.terminal && `Terminal ${v.terminal}`];
    return [`${l.no} leaves ${s.from.name} ${any ? clock(isoTime(s.from.time)) : fmtDT(s.from.time)}`]; });
  return [...oldNews(fs.map(l => live[l.key]).filter(Boolean).sort((a, b) => b.got - a.got)[0]), ...out, !any && (fs.some(wanted) ? 'Live status is not available right now' : 'Live status starts the day before you fly')].filter(Boolean);
}
const isBad = kind => kind === 'train' ? live.train?.late >= 15 : ['f0', 'f1'].some(k => live[k] && (/cancelled|diverted/.test(live[k].state) || live[k].lateDep >= 15));
function tickInner(kind) { // the text runs twice so the strip loops without a gap
  const items = kind === 'train' ? trainNews() : flightNews(), run = items.map(x => `<span>${esc(x)}</span>`).join('');
  return `<i class="run" aria-hidden="true" style="--t:${Math.max(14, Math.round(items.join('').length * .2))}s"><b>${run}</b><b class="dup">${run}</b></i><span class="sr">${esc(items.join('. '))}</span>`;
}
const tick = kind => journey(kind === 'train' ? 'outbound' : 'return') ? `<button class="tick${isBad(kind) ? ' bad' : ''}${openTicks.has(kind) ? ' open' : ''}" data-tick="${kind}" aria-expanded="${openTicks.has(kind)}">${tickInner(kind)}</button>` : '';
function patchLive() { // change only what is different, so a moving strip does not jump back
  $$('[data-tick]').forEach(el => { const h = tickInner(el.dataset.tick); if (el._h !== h) { el._h = h; el.innerHTML = h; } el.classList.toggle('bad', !!isBad(el.dataset.tick)); });
  $$('[data-stops]').forEach(el => { const h = stopsInner(); if (el._h !== h) { el._h = h; el.innerHTML = h; } });
}

// ---------------- the train's stops ----------------
function stopsInner() {
  const j = journey('outbound'), v = live.train, seen = new Map([...(v?.done || []).map(s => [s.code, { ...s, past: true }]), ...(v?.next || []).map(s => [s.code, s])]);
  const list = j?.stops || []; let nextUp = v?.state === 'running';
  return list.map((s, i) => { const n = seen.get(s.code), first = !i, last = i === list.length - 1, plan = first ? s.dep : s.arr, now = n && (first ? n.dep : n.arr);
    const isNext = nextUp && n && !n.past; if (isNext) nextUp = false;
    return `<li class="${n?.past ? 'past' : ''}${isNext ? ' nx' : ''}"><time>${clock(plan)}</time><i></i><span class="tx"><b>${esc(s.name)}</b><small>${[s.date === TRAIN_DAY ? '' : '1 Jan', first ? 'Starts here' : last ? 'You get off here' : `${s.halt} min stop`, (n?.platform || s.platform) && `platform ${n?.platform || s.platform}`].filter(Boolean).join(' · ')}</small>${now && now !== '00:00' && now !== plan ? `<small class="nowt">${n.past ? 'Was' : 'Now'} ${clock(now)}</small>` : ''}</span></li>`; }).join('');
}
const stopsList = () => journey('outbound')?.stops?.length ? `<ol class="tl stops" data-stops style="--c:${journey('outbound').color}">${stopsInner()}</ol><p class="fine">Platforms are the usual ones. Go by the board at the station.</p>` : '';

// ---------------- rides ----------------
function uberTo(p, name) {
  const q = [['action', 'setPickup'], ['pickup', 'my_location'], ['dropoff[latitude]', p.lat], ['dropoff[longitude]', p.lng], ['dropoff[nickname]', name], ['dropoff[formatted_address]', name]];
  return tripsLink({ url: 'https://m.uber.com/ul/?' + q.map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&'), android: 'com.ubercab' });
}
function rideToStation() {
  const d = journey('outbound')?.drop; if (!d) return '';
  return `<div class="acts ride">${ext(gmapsTo({ lat: d.lat, lng: d.lng }), 'Directions to station', 'btn main')}${ext(uberTo(d, d.name), 'Uber to station')}</div>${d.hint ? `<p class="fine">${esc(d.hint)}</p>` : ''}`;
}
function rideToHotel() { // arrival day: from the station to wherever the first night is
  const o = stayForNight(DAYS[0]); if (!o?.lat || !o?.lng) return '';
  return `<div class="acts ride">${ext(uberTo(o, o.name), 'Uber to hotel', 'btn main')}${ext(gmapsTo({ lat: o.lat, lng: o.lng }), 'Directions to hotel')}</div><p class="fine">From the station to ${esc(o.name)}.</p>`;
}
function rideHome() {
  const h = homePin();
  return h ? `<div class="acts ride">${ext(gmapsTo(h), 'Directions home', 'btn main')}${ext(uberTo(h, 'Home'), 'Uber home')}</div><p class="fine"><button class="lk" data-home>Change where home is</button></p>`
    : `<div class="acts ride"><button class="btn main" data-home>Set home for directions and Uber</button></div>`;
}
function openHome() {
  const h = homePin(), at = h || journey('outbound')?.segments[0].from || { lat: 28.6139, lng: 77.209 };
  openDialog(dlg, `${sheetHead('', '', 'Where is home?', 'Move the map until the pin is on your home. Directions and Uber will use it on the way back.')}
    <div class="pick"><div id="hmMap"></div><span aria-hidden="true">📍</span></div>
    <div class="acts"><button class="btn" id="hmHere">I am at home now</button><button class="btn" id="hmSave">Save home</button></div><p class="fine">Only people signed in to this trip can see it.</p>`);
  const m = L.map('hmMap', { attributionControl: false, zoomControl: false }).setView([at.lat, at.lng], h ? 17 : 12);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(m); L.control.attribution({ prefix: false }).addAttribution('© OpenStreetMap').addTo(m);
  setTimeout(() => m.invalidateSize(), 60);
  dlg.addEventListener('close', () => m.remove(), { once: true });
  $('#hmHere', dlg).onclick = () => { toast('Finding you…'); navigator.geolocation?.getCurrentPosition(p => { m.setView([p.coords.latitude, p.coords.longitude], 18); toast('Check the pin, then save'); }, () => toast('Could not get your location. Allow it in your browser settings.', 4000), { enableHighAccuracy: true, timeout: 12000 }); };
  $('#hmSave', dlg).onclick = () => { const c = m.getCenter(); if (m.getZoom() < 15) return toast('Zoom in closer, so the pin is on the right building'); wait.home = { lat: +c.lat.toFixed(6), lng: +c.lng.toFixed(6) }; keepWait(); dlg.close(); renderAll(); syncDiary(true); };
}

// ---------------- the train day page ----------------
function berths(s) { // "B6 · 33 Lower" becomes coach and number large, position small
  const ps = trip.people.filter(p => s.seats?.[p.id]); if (!ps.length) return '';
  return `<div class="berths">${ps.map(p => { const v = s.seats[p.id], m = v.match(/^(.+? · \d+)\s*(.*)$/); return `<p><span>${esc(p.name)}</span><b>${esc(m ? m[1] : v)}</b>${m?.[2] ? `<small>${esc(m[2])}</small>` : ''}</p>`; }).join('')}</div>`;
}
const ticketBtns = j => (j.files || []).map(f => `<button class="btn main" data-file="${esc(f.id)}" data-name="${esc(f.name)}">${j.files.length > 1 ? esc(f.name) : 'Show ticket (PDF)'}</button>`).join('');
function trainDay() {
  const j = journey('outbound'), s = j?.segments[0]; if (!s) return '';
  return `<header class="lh" style="--c:${j.color}"><h1>${dayLabel(TRAIN_DAY, true)}</h1><p>${esc(s.number)} Duronto · ${esc(s.from.name)} ${fmtDT(s.from.time, false)}, ${esc(s.to.name)} ${fmtDT(s.to.time, false)} next day</p></header>${tick('train')}${berths(s)}
    ${rideToStation()}<div class="acts ride">${ticketBtns(j)}<button class="btn" data-go="book">Ticket details</button></div>
    <h3 class="sth">Where the train stops</h3>${stopsList()}${homePin() ? '' : '<p class="fine"><button class="lk" data-home>Set home now</button> so the ride back from the airport is one tap.</p>'}${diaryRow(TRAIN_DAY)}`;
}
function drawTrain() { // the train day on the map
  const st = journey('outbound')?.stops || []; if (!st.length) return;
  const g = st.map(s => [s.lat, s.lng]);
  L.polyline(g, { color: '#fff', weight: 7, opacity: .85, interactive: false }).addTo(lines); L.polyline(g, { color: journey('outbound').color, weight: 4, dashArray: '2 8', interactive: false }).addTo(lines);
  st.forEach((s, i) => L.marker([s.lat, s.lng], { icon: icon('hotel', i && i < st.length - 1 ? i : '🚉', '#23283a', 28), title: s.name }).on('click', () => toast(`${s.name} ${clock(i ? s.arr : s.dep)}`)).addTo(pins));
}

// ---------------- diary: spending, note, voice notes ----------------
const NONE = { days: {}, home: null, voice: [] };
let diary = load('odisha.diary', NONE);
let wait = { days: {}, home: null, voice: [], del: [], ...load('odisha.diaryq', {}) }; // not saved for everyone yet
const keepWait = () => localStorage.setItem('odisha.diaryq', JSON.stringify(wait));
const waiting = () => Object.keys(wait.days).length + wait.voice.length + wait.del.length + (wait.home ? 1 : 0);
const homePin = () => wait.home || diary.home;
const dayDiary = d => ({ ...diary.days[d], ...wait.days[d] });
const voices = d => [...diary.voice, ...wait.voice.filter(v => !diary.voice.some(x => x.id === v.id))].filter(v => v.day === d && !wait.del.includes(v.id));
const rupees = n => '₹' + Number(n).toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0 });
const mmss = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const spentAll = () => [TRAIN_DAY, ...DAYS].reduce((a, d) => a + (dayDiary(d).spent || 0), 0);
window.otDiaryOut = () => { ['odisha.diary', 'odisha.live'].forEach(k => localStorage.removeItem(k)); window.caches?.delete('odisha-voice'); }; // signed out; what was never saved stays
function diaryRow(d) {
  const x = dayDiary(d), n = voices(d).length, bits = [x.spent != null && `${rupees(x.spent)} spent`, n && `${n} voice note${n > 1 ? 's' : ''}`].filter(Boolean).join(' · ');
  return `<button class="diary" data-diary="${d}"><span class="tx"><small>Our diary${bits ? ` · ${bits}` : ''}</small>${x.note ? `<span class="dnote">${esc(x.note)}</span>` : ''}${bits || x.note ? '' : '<small>Spending, a note or a voice note</small>'}</span><u>${bits || x.note ? 'Open' : 'Add'}</u></button>`;
}
const unsent = () => window.caches.open('odisha-unsent'), saved = () => window.caches.open('odisha-voice'), vkey = id => location.origin + '/odisha-voice/' + id;
const asBase64 = blob => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1)); r.onerror = no; r.readAsDataURL(blob); });
let diaryBusy = null;
function syncDiary(tell) { // one at a time; a call made meanwhile runs after it
  const run = async () => {
    const before = JSON.stringify([diary, waiting()]); let bad = 0;
    const ask = async (op, p, ms) => { diary = await post('/api/journal', { op, p }, ms); };
    for (const [day, v] of Object.entries(wait.days)) { const sent = JSON.stringify(v);
      try { await ask('day', { day, ...v }); if (JSON.stringify(wait.days[day]) === sent) delete wait.days[day]; keepWait(); } catch (e) { bad++; console.warn('diary', e.message); } }
    if (wait.home) { const h = wait.home; try { await ask('home', h); if (wait.home === h) wait.home = null; keepWait(); } catch { bad++; } }
    for (const v of [...wait.voice]) try {
      const c = await unsent(), hit = await c.match(vkey(v.id)); if (!hit) { wait.voice = wait.voice.filter(x => x.id !== v.id); keepWait(); continue; }
      const blob = await hit.blob(); await ask('voice_add', { id: v.id, day: v.day, mime: v.mime, secs: v.secs, at: v.at, data: await asBase64(blob) }, 240000);
      await (await saved()).put(vkey(v.id), new Response(blob, { headers: { 'Content-Type': v.mime } })); await c.delete(vkey(v.id));
      wait.voice = wait.voice.filter(x => x.id !== v.id); keepWait();
    } catch (e) { bad++; console.warn('voice', e.message); }
    for (const id of [...wait.del]) try { await ask('voice_del', { id }); wait.del = wait.del.filter(x => x !== id); keepWait(); } catch { bad++; }
    if (!bad) await ask('get', {}).catch(() => { bad++; });
    if (diary !== NONE) localStorage.setItem('odisha.diary', JSON.stringify(diary));
    if (JSON.stringify([diary, waiting()]) !== before && trip) { renderAll(); drawVoices(); }
    drawDiaryState(); if (tell) toast(waiting() ? 'Kept on this phone. It saves for everyone when there is signal.' : 'Saved for everyone', waiting() ? 4000 : 2000);
  };
  return diaryBusy = (diaryBusy || Promise.resolve()).then(run, run);
}
let quiet = false; // the regular check: only when nothing is already running
const checkDiary = () => { if (quiet) return; quiet = true; syncDiary().finally(() => { quiet = false; }); };

let openDay = null, saveT;
function openDiary(day) {
  const x = dayDiary(day); openDay = day;
  openDialog(dlg, `${sheetHead('', '', 'Our diary', dayLabel(day, true))}
    <label class="fld">Spent that day, in total<span class="money"><i>₹</i><input id="dySpent" type="text" inputmode="decimal" autocomplete="off" placeholder="0" value="${x.spent != null ? Number(x.spent).toLocaleString('en-IN') : ''}"></span></label>
    <label class="fld">Note<textarea id="dyNote" rows="3" maxlength="2000">${esc(x.note || '')}</textarea></label>
    <div class="fld">Voice notes<div id="dyVoices"></div><button class="btn rec" id="dyRec">Record a voice note</button></div>
    <p class="fine" id="dyState" role="status"></p><p class="fine" id="dySum"></p>`);
  drawVoices(); drawDiaryState();
  const amt = $('#dySpent', dlg), note = $('#dyNote', dlg);
  const amount = () => { const s = amt.value.replace(/[,\s₹]/g, ''); return s === '' ? null : /^\d{1,8}(\.\d{0,2})?$/.test(s) ? Number(s) : undefined; };
  const changed = () => { const n = amount(), old = dayDiary(day), up = {}; amt.classList.toggle('no', n === undefined);
    if (n !== undefined && n !== (old.spent ?? null)) up.spent = n; if (note.value !== (old.note || '')) up.note = note.value;
    if (Object.keys(up).length) { wait.days[day] = { ...wait.days[day], ...up }; keepWait(); }
    drawDiaryState(); clearTimeout(saveT); if (wait.days[day]) saveT = setTimeout(syncDiary, 1500); };
  amt.oninput = note.oninput = changed;
  $('#dyRec', dlg).onclick = () => rec ? rec.stop() : startRec(day);
  dlg.addEventListener('close', () => { rec?.stop(); openDay = null; clearTimeout(saveT); if (trip) renderList(); if (waiting()) syncDiary(true); }, { once: true });
}
function drawDiaryState() {
  const s = $('#dyState'); if (!s || !openDay) return;
  s.textContent = rec ? '' : $('#dySpent').classList.contains('no') ? 'Type the amount in numbers only.' : waiting() ? (navigator.onLine ? 'Saving…' : 'Kept on this phone. It saves for everyone when there is signal.') : 'Saved. Everyone on this trip can see it.';
  $('#dySum').textContent = spentAll() ? `Trip so far: ${rupees(spentAll())}` : '';
}
function drawVoices() {
  const box = $('#dyVoices'); if (!box || !openDay || box.querySelector('audio')) return; // leave one that is playing alone
  box.innerHTML = voices(openDay).map(v => `<div class="vn"><button class="btn" data-play="${v.id}">▶ ${mmss(v.secs)}</button><small>${esc(person(v.by)?.name || '')} ${new Date(v.at).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}${wait.voice.some(x => x.id === v.id) ? ' · waiting for signal' : ''}</small><button class="lk" data-vdel="${v.id}">Delete</button></div>`).join('');
}
async function voiceBlob(id) {
  for (const c of [await unsent(), await saved()]) { const hit = await c.match(vkey(id)); if (hit) return hit.blob(); }
  const v = await post('/api/journal', { op: 'voice_get', p: { id } }, 60000), blob = new Blob([Uint8Array.from(atob(v.data), c => c.charCodeAt(0))], { type: v.mime });
  await (await saved()).put(vkey(id), new Response(blob, { headers: { 'Content-Type': v.mime } })); return blob;
}
async function play(id, btn) {
  btn.disabled = true;
  try { const a = document.createElement('audio'); a.controls = true; a.src = URL.createObjectURL(await voiceBlob(id)); btn.replaceWith(a); a.play().catch(() => {}); }
  catch { btn.disabled = false; toast('Could not get this recording. Check your signal.'); }
}
let rec = null;
async function startRec(day) {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) return toast('This phone cannot record here');
  const btn = $('#dyRec'); btn.disabled = true; let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { btn.disabled = false; return toast('Allow the microphone for this app in your phone settings.', 4000); }
  btn.disabled = false; if (openDay !== day) return stream.getTracks().forEach(t => t.stop()); // closed while the phone was asking
  const mime = ['audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t)); // mp4 first: it plays on both iPhone and Android
  const r = new MediaRecorder(stream, { ...(mime && { mimeType: mime }), audioBitsPerSecond: 48000 }), parts = []; let size = 0, done = false;
  const t0 = Date.now(), lock = await navigator.wakeLock?.request('screen').catch(() => null);
  const timer = setInterval(() => { const b = $('#dyRec'); if (b) b.textContent = `Stop and save  ${mmss((Date.now() - t0) / 1000)}`; }, 500);
  const stop = () => { if (r.state !== 'inactive') r.stop(); };
  const hidden = () => { if (document.hidden) stop(); }; document.addEventListener('visibilitychange', hidden);
  r.ondataavailable = e => { if (e.data.size) { parts.push(e.data); size += e.data.size; } if (size > 6.2e6) { stop(); toast('That is the longest one recording can be. Start another to go on.', 4000); } };
  r.onstop = async () => {
    if (done) return; done = true; clearInterval(timer); document.removeEventListener('visibilitychange', hidden); stream.getTracks().forEach(t => t.stop()); lock?.release?.(); rec = null;
    const b = $('#dyRec'); if (b) { b.textContent = 'Record a voice note'; b.classList.remove('on'); }
    const secs = Math.round((Date.now() - t0) / 1000), blob = new Blob(parts, { type: r.mimeType || mime || 'audio/mp4' });
    if (!blob.size || secs < 1) return toast('Too short to keep');
    const v = { id: crypto.randomUUID(), day, secs, mime: blob.type, at: new Date().toISOString(), by: whoami };
    try { await (await unsent()).put(vkey(v.id), new Response(blob, { headers: { 'Content-Type': v.mime } })); } catch { return toast('No space left on this phone to keep the recording', 4000); }
    wait.voice.push(v); keepWait(); drawVoices(); drawDiaryState(); if (!openDay && trip) renderList(); syncDiary(true);
  };
  stream.getAudioTracks()[0].onended = stop;
  try { r.start(1000); } catch (e) { done = true; clearInterval(timer); document.removeEventListener('visibilitychange', hidden); stream.getTracks().forEach(t => t.stop()); lock?.release?.(); return toast('Recording could not start. Try again.', 4000); }
  rec = { stop }; btn.classList.add('on'); btn.textContent = 'Stop and save  0:00'; drawDiaryState();
}

document.addEventListener('click', e => {
  const t = e.target.closest('[data-tick],[data-home],[data-diary],[data-play],[data-vdel]'); if (!t || !trip) return;
  const d = t.dataset;
  if (d.tick) { const on = !openTicks.has(d.tick); openTicks[on ? 'add' : 'delete'](d.tick); $$(`[data-tick="${d.tick}"]`).forEach(x => { x.classList.toggle('open', on); x.setAttribute('aria-expanded', on); }); }
  else if ('home' in d) openHome();
  else if (d.diary) openDiary(d.diary);
  else if (d.play) play(d.play, t);
  else if (d.vdel) { if (!t._sure) { t._sure = true; t.textContent = 'Tap again to delete'; setTimeout(() => { t._sure = false; t.textContent = 'Delete'; }, 4000); return; }
    const id = d.vdel, mine = wait.voice.some(v => v.id === id); wait.voice = wait.voice.filter(v => v.id !== id); wait.del.push(id); keepWait();
    if (mine) unsent().then(c => c.delete(vkey(id))); saved().then(c => c.delete(vkey(id))); t.closest('.vn').remove(); drawDiaryState(); syncDiary(); }
});
