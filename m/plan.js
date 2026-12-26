// What the plan means: which places, hotels and road routes make up each day.
// Shared by the planner (app.js) and the phone app (m/m.js), which own the globals `trip` and `routes`.
const BASES = [
  { name: 'Bhubaneswar', lat: 20.2961, lng: 85.8245 }, { name: 'Puri', lat: 19.8013, lng: 85.8253 },
  { name: 'Konark', lat: 19.8876, lng: 86.0945 }, { name: 'Cuttack', lat: 20.4625, lng: 85.883 },
  { name: 'Chilika (Satapada)', lat: 19.665, lng: 85.443 }, { name: 'Gopalpur', lat: 19.2647, lng: 84.862 },
];

const person = id => trip.people.find(p => p.id === id);
const poisForDay = d => trip.pois.filter(p => p.day === d).sort((a, b) => a.order - b.order);

function hotelFor(night) {
  const n = trip.nights[night];
  const c = n.booking ? bookedHotel(night) : n.options.find(o => o.id === n.chosen); // a booking always wins
  if (c) return { kind: 'hotel', name: c.name, lat: c.lat ?? n.base.lat, lng: c.lng ?? n.base.lng, link: c.link, image: c.image, tbd: false,
    night, optId: c.id, key: c.id || c.name.toLowerCase() };
  return { kind: 'hotel', name: `${n.base.name} (base)`, lat: n.base.lat, lng: n.base.lng, tbd: true, night, key: 'base:' + n.base.name };
}
const sameHotel = (a, b) => a.key === b.key;
function dayStops(date) {
  const pois = poisForDay(date).map(p => ({ kind: 'poi', poi: p, name: p.name, lat: p.lat, lng: p.lng }));
  if (date === DAYS[0]) {
    const h = hotelFor(date);
    return [{ ...trip.anchors.station, kind: 'station', role: 'start' }, { ...h, role: 'checkin' }, ...pois, { ...h, role: 'return' }];
  }
  const prevH = hotelFor(prevNight(date));
  if (date === LAST_DAY) return [{ ...prevH, role: 'checkout' }, ...pois, { ...trip.anchors.airport, kind: 'airport', role: 'end' }];
  const tonight = hotelFor(date), same = sameHotel(prevH, tonight), unknown = !same && (prevH.tbd || tonight.tbd);
  return [{ ...prevH, role: same || unknown ? 'start' : 'checkout', same }, ...pois, { ...tonight, role: same ? 'return' : 'newhotel', from: same ? null : prevH }];
}
const stopsKey = stops => stops.map(s => `${(+s.lat).toFixed(5)},${(+s.lng).toFixed(5)}`).join(';');
const routeFresh = d => routes[d] && routes[d].key === stopsKey(dayStops(d));

async function refreshRoutes() {
  const jobs = DAYS.map(async date => {
    const stops = dayStops(date), key = stopsKey(stops);
    if (routes[date]?.key === key) return;
    const coords = stops.map(s => [+s.lat, +s.lng]);
    if (new Set(coords.map(String)).size < 2) { routes[date] = { key, legs: coords.slice(1).map(() => ({ distance: 0, duration: 0 })), geometry: [] }; return; }
    const r = await fetch('/api/route', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ coords }) });
    if (!r.ok) throw new Error((await r.json()).error);
    routes[date] = { key, ...(await r.json()) };
  });
  const res = await Promise.allSettled(jobs);
  if (res.some(x => x.status === 'rejected')) toast('Some routes could not be fetched — times are estimates');
}
