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
        return say(error ? error.message : 'Check your email for a link to set a new password.');
      }
      const { data, error } = act === 'up'
        ? await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.href.split('#')[0] } })
        : await sb.auth.signInWithPassword({ email, password });
      if (error) return say(/already registered/i.test(error.message) ? 'You already have a password — use Sign in (or Forgot password).' : error.message);
      if (act === 'up' && !data.session) return say('Almost there — open the confirmation email, then come back and sign in.');
      start();
    };
  }
  async function start() {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return gate();
    const { data: m } = await sb.from('ot_members').select('email,role,person').maybeSingle();
    if (!m) { await sb.auth.signOut(); return gate(`This trip isn't shared with ${session.user.email}.`); }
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

  // ---------- the /api shim ----------
  window.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    if (!url.startsWith('/api/')) return realFetch(input, init);
    await ready;
    const path = url.split('?')[0], method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(init.body) : null;
    try {
      if (path === '/api/trip' && method === 'GET') {
        const { data, error } = await sb.from('ot_trip').select('data,rev').eq('id', 'main').single();
        if (error) throw error; return json({ ...data.data, rev: data.rev });
      }
      if (path === '/api/rev') {
        const { data, error } = await sb.from('ot_trip').select('rev').eq('id', 'main').single();
        if (error) throw error; return json({ rev: data.rev });
      }
      if (path === '/api/trip' && method === 'PUT') {
        const { data, error } = await sb.rpc('ot_editor_save', { p_base_rev: body.rev, p_data: body });
        if (error) throw error;
        if (data.conflict) return json({ error: 'stale', trip: data.trip }, 409);
        return json({ rev: data.rev });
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
