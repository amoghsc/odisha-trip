// Shared (hosted) edition: loaded before the app only in the GitHub Pages build.
// Answers the app's /api/* calls from Supabase (login required), OSRM and Open-Meteo, so the planner runs
// without the Mac server. Editors can rearrange days, set start times/notes, tick "done", and like/vote for
// themselves; adding or editing places and hotels stays on Amogh's Mac. The database enforces the same rules.
(() => {
  const CFG = { url: 'https://efxadlmhjzlejsacjwkf.supabase.co', key: 'sb_publishable_JDHtDcOHsuae0vy2GynNJA_n90cjpYc' };
  const sb = window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, storageKey: 'odisha-trip-auth' } });
  window.OT_SHARED = true;
  document.documentElement.classList.add('shared');
  let me = null, resolveReady; const ready = new Promise(r => (resolveReady = r));
  const realFetch = window.fetch.bind(window);
  const json = (v, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'Content-Type': 'application/json' } });

  // ---------- login ----------
  function gate(msg = '') {
    let g = document.getElementById('otGate');
    if (!g) { g = document.createElement('div'); g.id = 'otGate'; document.body.appendChild(g); }
    g.innerHTML = `<form class="gate-card" autocomplete="on">
      <h2>Odisha · New Year 2027</h2>
      <p class="muted">Our family trip planner. Sign in to see and arrange the plan.</p>
      <input name="email" type="email" placeholder="Email" autocomplete="username" required>
      <input name="password" type="password" placeholder="Password" autocomplete="current-password" required minlength="6">
      <button class="btn primary" name="act" value="in">Sign in</button>
      <button class="lnk" name="act" value="up" type="submit">First time here? Create your password</button>
      <button class="lnk" name="act" value="reset" type="submit">Forgot password?</button>
      <div class="gate-msg">${msg}</div></form>`;
    const f = g.querySelector('form');
    f.onsubmit = async e => {
      e.preventDefault();
      const act = e.submitter?.value || 'in', email = f.email.value.trim().toLowerCase(), password = f.password.value;
      const say = t => (g.querySelector('.gate-msg').textContent = t);
      say('…');
      if (act === 'reset') {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.href.split('#')[0] });
        return say(error ? error.message : 'If you already have a password here, a reset link is on its way to your email. Never set one on this page? Use "First time here? Create your password" instead.');
      }
      const { data, error } = act === 'up'
        ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } })
        : await sb.auth.signInWithPassword({ email, password });
      if (error) return say(/already registered/i.test(error.message) ? 'You already have a password — use Sign in (or Forgot password).'
        : /database error saving new user|not been invited/i.test(error.message) ? 'This email isn\'t invited yet — ask Amogh to add it.'
        : /invalid login credentials/i.test(error.message) ? 'Wrong email or password. First time here? Use "Create your password".' : error.message);
      if (act === 'up' && !data.session) return say('Almost there — open the confirmation email, then come back and sign in.');
      start();
    };
  }
  async function start() {
    const { data: { session }, error: authError } = await sb.auth.getSession();
    const noSignal = !navigator.onLine || /fetch|network|timeout/i.test(authError?.message || '');
    if (!session) { if (noSignal) return retryStart(); window.otSignedOut?.(); return gate(); }
    const { data: m, error } = await sb.from('ot_members').select('email,role,person').maybeSingle();
    if (error) return retryStart(); // could not ask (no signal): stay signed in and try again
    if (!m) { window.otSignedOut?.(); await sb.auth.signOut(); return gate(`This trip isn't shared with ${session.user.email}.`); }
    me = m;
    localStorage.setItem('odisha.whoami', m.person);
    try { whoami = m.person; } catch {} // app.js global
    const st = document.createElement('style'); // only your own likes are yours to change
    st.textContent = `html.shared [data-tog]:not([data-tog$=":${m.person}"]), html.shared .pop-row.people [data-person]:not([data-person="${m.person}"]) { pointer-events: none; opacity: .55; }`;
    document.head.appendChild(st);
    document.getElementById('otGate')?.remove();
    addAccountChip(session.user.email);
    resolveReady();
  }
  let retryT;
  function retryStart() { window.otNoSignal?.(); clearTimeout(retryT); retryT = setTimeout(start, 8000); }
  window.addEventListener('online', () => { if (!me && retryT) { clearTimeout(retryT); start(); } });
  window.otSignOut = async () => { await sb.auth.signOut({ scope: 'local' }); window.otSignedOut?.(); location.reload(); };
  window.otSaveStarts = async days => { // the phone app's only edit: when a day starts. Saves at once, for everyone
    await ready;
    const { data, error } = await sb.rpc('ot_editor_save', { p_base_rev: 0, p_data: { days }, p_force: true });
    if (error) throw error;
    return { ...data.trip, rev: data.rev };
  };
  function addAccountChip(email) {
    const a = document.querySelector('.top-actions'); if (!a || document.getElementById('otAcct')) return;
    const b = document.createElement('button'); b.id = 'otAcct'; b.className = 'btn small ghost'; b.title = email;
    b.textContent = `${me.person[0].toUpperCase() + me.person.slice(1)} · sign out`;
    b.onclick = async () => { await sb.auth.signOut(); location.reload(); };
    a.appendChild(b);
  }
  sb.auth.onAuthStateChange(ev => { if (ev === 'PASSWORD_RECOVERY') recover(); });
  async function recover() {
    const p = prompt('Choose a new password (at least 6 characters)'); if (!p) return;
    const { error } = await sb.auth.updateUser({ password: p });
    alert(error ? error.message : 'Password updated.'); location.reload();
  }
  document.addEventListener('DOMContentLoaded', start);

  // ---------- routing (OSRM) with the shared route cache ----------
  const routeMem = {};
  async function route(coords) {
    const key = coords.map(c => (+c[1]).toFixed(5) + ',' + (+c[0]).toFixed(5)).join(';');
    if (routeMem[key]) return routeMem[key];
    const { data: hit } = await sb.from('ot_routes').select('data').eq('key', key).maybeSingle();
    if (hit) return (routeMem[key] = hit.data);
    const d = await (await realFetch(`https://router.project-osrm.org/route/v1/driving/${key}?overview=full&geometries=geojson&steps=false`)).json();
    if (d.code !== 'Ok') throw new Error('routing failed');
    const rt = d.routes[0];
    const out = { legs: rt.legs.map(l => ({ distance: l.distance, duration: l.duration })),
      geometry: rt.geometry.coordinates.map(([lng, lat]) => [+lat.toFixed(5), +lng.toFixed(5)]) };
    sb.from('ot_routes').insert({ key, data: out }).then(() => {});
    return (routeMem[key] = out);
  }

  // ---------- weather (same rules as the Mac server) ----------
  const wxStore = JSON.parse(localStorage.getItem('odisha.wx') || '{}');
  const saveWx = () => localStorage.setItem('odisha.wx', JSON.stringify(wxStore));
  const istToday = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const getJSON = async u => { const r = await realFetch(u); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };
  async function weatherFor(date, lat, lng) {
    lat = (+lat).toFixed(2); lng = (+lng).toFixed(2);
    const days = (new Date(date) - new Date(istToday())) / 864e5;
    if (days >= 0 && days <= 15) {
      const key = `f|${date}|${lat}|${lng}`, c = wxStore[key];
      if (c && Date.now() - c.at < 3 * 3600e3) return c.v;
      const d = (await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&timezone=Asia%2FKolkata&start_date=${date}&end_date=${date}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset,wind_speed_10m_max`)).daily;
      const v = { mode: 'forecast', code: d.weather_code[0], max: d.temperature_2m_max[0], min: d.temperature_2m_min[0], rainChance: d.precipitation_probability_max[0],
        sunrise: d.sunrise[0]?.slice(11), sunset: d.sunset[0]?.slice(11), wind: d.wind_speed_10m_max[0] };
      wxStore[key] = { at: Date.now(), v }; saveWx(); return v;
    }
    const key = `n|${date.slice(5)}|${lat}|${lng}`;
    if (wxStore[key]) return wxStore[key].v;
    const md = date.slice(5), years = Array.from({ length: 10 }, (_, i) => new Date().getFullYear() - 1 - i);
    const rows = [];
    await Promise.all(years.map(async y => {
      const c = new Date(`${y}-${md}T12:00:00Z`), a = new Date(c - 864e5).toISOString().slice(0, 10), b = new Date(+c + 864e5).toISOString().slice(0, 10);
      const d = (await getJSON(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat}&longitude=${lng}&timezone=Asia%2FKolkata&start_date=${a}&end_date=${b}&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,sunrise,sunset`)).daily;
      d.time.forEach((t, i) => rows.push({ max: d.temperature_2m_max[i], min: d.temperature_2m_min[i], rain: d.precipitation_sum[i], sunrise: d.sunrise[i], sunset: d.sunset[i], mid: t.endsWith(md) }));
    }));
    const ok = rows.filter(r => r.max != null), avg = k => Math.round(ok.reduce((s, r) => s + r[k], 0) / ok.length * 10) / 10;
    const mid = ok.find(r => r.mid) || ok[0];
    const v = { mode: 'typical', max: avg('max'), min: avg('min'), rainyDays: Math.round(ok.filter(r => r.rain >= 1).length / ok.length * 100),
      sunrise: mid?.sunrise?.slice(11), sunset: mid?.sunset?.slice(11), years: `${years.at(-1)}–${years[0]}` };
    v.code = v.rainyDays >= 30 ? 61 : v.rainyDays >= 15 ? 2 : 1;
    wxStore[key] = { at: Date.now(), v }; saveWx(); return v;
  }

  // ---------- draft + Save: what she saves becomes the version everyone sees ----------
  let base = null, draft = null, latest = null, saving = false;
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  function diff(a, b) { // only what changed, in the fields an editor may change
    const out = {};
    const byId = new Map((a.pois || []).map(p => [p.id, p]));
    const pois = (b.pois || []).filter(p => { const o = byId.get(p.id); return o && ['day', 'order', 'done', 'people'].some(k => !same(o[k], p[k])); })
      .map(p => ({ id: p.id, day: p.day ?? null, order: p.order, done: !!p.done, people: p.people || [] }));
    if (pois.length) out.pois = pois;
    const days = {};
    for (const d of Object.keys(b.days || {})) { const o = a.days?.[d] || {}, n = b.days[d];
      if (!same(o.start, n.start) || !same(o.note, n.note)) days[d] = { start: n.start, note: n.note ?? '' }; }
    if (Object.keys(days).length) out.days = days;
    const nights = {};
    for (const nk of Object.keys(b.nights || {})) {
      const o = a.nights?.[nk] || {}, n = b.nights[nk], e = {};
      if (!same(o.chosen, n.chosen)) e.chosen = n.chosen ?? null;
      const ov = new Map((o.options || []).map(x => [x.id, x]));
      const opts = (b.stays && nk !== Object.keys(b.nights)[0] ? [] : n.options || []).filter( // one shared list: send a vote once
        x => ov.has(x.id) && !same(ov.get(x.id).votes, x.votes)).map(x => ({ id: x.id, votes: x.votes || {} }));
      if (opts.length) e.options = opts;
      if (Object.keys(e).length) nights[nk] = e;
    }
    if (Object.keys(nights).length) out.nights = nights;
    return out;
  }
  const changeCount = ch => (ch.pois?.length || 0) + Object.keys(ch.days || {}).length + Object.values(ch.nights || {}).reduce((s, n) => s + ('chosen' in n ? 1 : 0) + (n.options?.length || 0), 0);
  function drawBar() {
    let bar = document.getElementById('otSave');
    if (!draft) { bar?.remove(); return; }
    if (!bar) { bar = document.createElement('div'); bar.id = 'otSave'; document.body.appendChild(bar); }
    const n = changeCount(diff(base, draft));
    const newer = latest && base && latest.rev !== base.rev
      ? `<span class="otnote">${latest.by === 'owner' || latest.by === 'amogh' ? 'Amogh' : 'Someone'} updated the plan meanwhile — your changes go on top.</span>` : '';
    bar.innerHTML = `<b>${n} unsaved change${n === 1 ? '' : 's'}</b>${newer}
      <button class="btn small ghost" data-ot="discard">Discard</button><button class="btn small primary" data-ot="save">${saving ? 'Saving…' : 'Save for everyone'}</button>`;
  }
  async function saveDraft() {
    if (!draft || saving) return;
    saving = true; drawBar();
    const { data, error } = await sb.rpc('ot_editor_save', { p_base_rev: base.rev, p_data: diff(base, draft), p_force: true });
    saving = false;
    if (error) { drawBar(); return toast('Could not save — ' + error.message); }
    const t = { ...data.trip, rev: data.rev };
    base = structuredClone(t); draft = null; latest = { rev: data.rev, by: me.person };
    trip = normTrip(t); renderAll(); drawBar();
    toast('Saved — everyone now sees this version');
  }
  async function discardDraft() {
    if (!draft) return;
    draft = null; drawBar();
    trip = normTrip(await (await window.fetch('/api/trip')).json()); renderAll();
    toast('Changes discarded');
  }
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-ot]'); if (!b) return;
    if (b.dataset.ot === 'save') saveDraft();
    if (b.dataset.ot === 'discard') discardDraft();
  });
  window.addEventListener('beforeunload', e => { if (draft) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- the /api shim ----------
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, init);
    await ready;
    const path = url.split('?')[0], method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    try {
      if (path === '/api/trip' && method === 'GET') {
        const { data, error } = await sb.from('ot_trip').select('data,rev,updated_by').eq('id', 'main').single();
        if (error) throw error;
        const t = { ...data.data, rev: data.rev };
        base = structuredClone(t); latest = { rev: data.rev, by: data.updated_by };
        return json(t);
      }
      if (path === '/api/rev') {
        const { data, error } = await sb.from('ot_trip').select('rev,updated_by').eq('id', 'main').single();
        if (error) throw error;
        latest = { rev: data.rev, by: data.updated_by };
        if (draft) { drawBar(); return json({ rev: draft.rev }); } // keep her unsaved changes on screen
        return json({ rev: data.rev });
      }
      if (path === '/api/trip' && method === 'PUT') { // edits become a draft until she presses Save
        draft = body;
        if (!Object.keys(diff(base, draft)).length) { draft = null; drawBar(); return json({ rev: body.rev }); }
        drawBar(); return json({ rev: body.rev });
      }
      if (path === '/api/booking' && method === 'POST') { // bookings save at once, for everyone (no draft)
        const { data, error } = await sb.rpc('ot_booking_save', { p_nights: body.nights, p_booking: body.booking });
        if (error) throw error;
        const t = { ...data.trip, rev: data.rev };
        if (draft) { // keep her unsaved itinerary changes, but take the booking (and the hotel it picks) as saved
          for (const nk of body.nights) if (t.nights[nk] && draft.nights?.[nk]) {
            if (t.nights[nk].booking) draft.nights[nk].booking = t.nights[nk].booking; else delete draft.nights[nk].booking;
            draft.nights[nk].chosen = t.nights[nk].chosen;
          }
          base = structuredClone(t); draft.rev = t.rev; latest = { rev: t.rev, by: data.trip.updated_by };
          drawBar(); return json({ rev: t.rev, trip: structuredClone(draft) });
        }
        base = structuredClone(t); latest = { rev: t.rev };
        return json({ rev: t.rev, trip: t });
      }
      if (path === '/api/file' && method === 'POST') {
        const { data, error } = await sb.rpc('ot_file_put', { p_name: body.name, p_mime: body.mime, p_data: body.data });
        if (error) throw error;
        return json({ id: data });
      }
      if (path.startsWith('/api/file/') && method === 'GET') {
        const { data, error } = await sb.rpc('ot_file_get', { p_id: path.slice(10) });
        if (error) throw error;
        if (!data) return json({ error: 'not found' }, 404);
        const bin = Uint8Array.from(atob(data.data), c => c.charCodeAt(0));
        return new Response(new Blob([bin], { type: data.mime || 'application/octet-stream' }), { status: 200 });
      }
      if (path === '/api/journal') { // phone diary: spending, notes, voice notes, home
        const { data, error } = await sb.rpc('ot_journal_rpc', { p_op: body.op, p: body.p || {} });
        if (error) throw error;
        return json(data);
      }
      if (path === '/api/live') { // train and flight status
        const { data: { session } } = await sb.auth.getSession();
        return realFetch(`${CFG.url}/functions/v1/ot-live`, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: CFG.key, Authorization: `Bearer ${session?.access_token}` }, body: JSON.stringify(body) });
      }
      if (path === '/api/route') return json(await route(body.coords));
      if (path === '/api/weather') {
        const out = {};
        await Promise.all((body.items || []).map(async it => { try { out[it.date] = { ...(await weatherFor(it.date, it.lat, it.lng)), place: it.place }; } catch {} }));
        return json(out);
      }
      return json({ error: 'Only Amogh can add or edit places and hotels.' }, 403);
    } catch (e) {
      console.error('shared api', path, e);
      return json({ error: e.message || String(e) }, 500);
    }
  };
})();
