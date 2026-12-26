// Weather per day: live forecast once a day is within 16 days, otherwise typical weather for that date (last 10 years)
const WX = {}; // date -> { mode, max, min, code, rainChance | rainyDays, sunrise, sunset, place }
let wxKey = '';
const WX_ICON = c => c == null ? '🌤️' : c <= 1 ? '☀️' : c <= 3 ? '⛅' : c <= 48 ? '🌫️' : c <= 67 ? '🌧️' : c <= 77 ? '❄️' : c <= 82 ? '🌦️' : '⛈️';
const WX_TEXT = c => c == null ? '' : c <= 1 ? 'Clear' : c <= 3 ? 'Partly cloudy' : c <= 48 ? 'Fog / haze' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Showers' : 'Thunderstorms';
const ampm = hhmm => hhmm ? fmtTime(+hhmm.slice(0, 2) * 60 + +hhmm.slice(3, 5)) : '';

function wxSpot(date) { // where we spend most of the day: the stop nearest the middle of the day's stops, else tonight's base
  const ps = poisForDay(date);
  const base = trip.nights[date]?.base || trip.nights[NIGHTS[NIGHTS.length - 1]]?.base || { name: 'Bhubaneswar', lat: 20.2961, lng: 85.8245 };
  if (!ps.length) return { name: base.name, lat: base.lat, lng: base.lng };
  const c = { lat: ps.reduce((s, p) => s + p.lat, 0) / ps.length, lng: ps.reduce((s, p) => s + p.lng, 0) / ps.length };
  const mid = ps.reduce((a, p) => haversine(p, c) < haversine(a, c) ? p : a, ps[0]);
  // a day of sights near the base reads better as the town's name
  return haversine(mid, base) < 12000 ? { name: base.name, lat: base.lat, lng: base.lng } : { name: mid.name, lat: mid.lat, lng: mid.lng };
}
async function loadWeather() {
  const items = DAYS.map(d => { const s = wxSpot(d); return { date: d, lat: +(+s.lat).toFixed(2), lng: +(+s.lng).toFixed(2), place: s.name }; });
  const key = JSON.stringify(items);
  if (key === wxKey) return; wxKey = key;
  try {
    const r = await (await fetch('/api/weather', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ items }) })).json();
    Object.assign(WX, r);
    document.querySelectorAll('[data-wx]').forEach(el => { el.outerHTML = wxChip(el.dataset.wx, el.dataset.full === '1'); });
  } catch { wxKey = ''; }
}
function wxChip(date, full = false) {
  const w = WX[date];
  if (!w) return `<span class="wx muted" data-wx="${date}" data-full="${full ? 1 : 0}">… weather</span>`;
  const t = `${Math.round(w.max)}° / ${Math.round(w.min)}°`;
  const rain = w.mode === 'forecast' ? `${w.rainChance ?? 0}% chance of rain` : `~${w.rainyDays}% rain chance`;
  const tip = w.mode === 'forecast' ? `Forecast for ${w.place}` : `Typical for this date at ${w.place}, averaged over ${w.years}. Switches to the live forecast about 16 days before.`;
  const tag = `<span class="wxp">${w.mode === 'forecast' ? 'forecast' : 'typical'}${full ? ' · ' + esc(w.place) : ''}</span>`;
  return `<span class="wx ${w.mode}" data-wx="${date}" data-full="${full ? 1 : 0}" title="${esc(tip)}">${WX_ICON(w.code)} <b>${t}</b> · ${rain}${full
    ? `${w.mode === 'forecast' ? ' · ' + WX_TEXT(w.code) : ''} · sunrise ${ampm(w.sunrise)} · sunset ${ampm(w.sunset)}` : ''} ${tag}</span>`;
}
