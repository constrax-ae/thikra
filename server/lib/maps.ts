// The map behind "Send location" (WhatsApp shows one, with the places nearby). Both come from OpenStreetMap, which
// needs no key: map pictures from its tile server, and places from Photon (komoot's OpenStreetMap search), with the
// Overpass API when Photon does not answer. The phone asks only this server,
// so OpenStreetMap never sees who is asking; what it sees is this server, a few times, for a small area.
//
// Kept light, as OpenStreetMap's usage policy asks: every tile and every answer is kept here for a day, each person is
// limited (routes/sharing.ts), and the requests say who we are.

export interface Place { name: string; kind: string; address: string; lat: number; lng: number; distance: number }
export interface MapFetcher { get: (url: string, accept: string) => Promise<{ type: string; body: Buffer } | null> }

const UA = 'Tamtim/1.0 (+https://tamtim.com; family messaging)';
const TILE_MAX = 200_000, PLACES_MAX = 600_000;

const real: MapFetcher = {
  async get(url, accept) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': UA, accept }, signal: AbortSignal.timeout(8000), redirect: 'error' });
      if (!res.ok) return null;
      const body = Buffer.from(await res.arrayBuffer());
      return body.length > PLACES_MAX ? null : { type: (res.headers.get('content-type') ?? '').toLowerCase(), body };
    } catch { return null; }
  },
};
let fetcher: MapFetcher = real;
/** Tests: answers without the network. */
export function setMapFetcher(f: MapFetcher | null) { fetcher = f ?? real; tiles.clear(); places.clear(); }

// A day of each, at most a few thousand entries, oldest out first.
const DAY = 24 * 3600_000;
const tiles = new Map<string, { at: number; body: Buffer }>();
const places = new Map<string, { at: number; list: Place[] }>();
function keep<V extends { at: number }>(m: Map<string, V>, k: string, v: V, max: number) {
  m.delete(k); m.set(k, v);
  while (m.size > max) m.delete(m.keys().next().value as string);
}

/** One map square (256 px PNG). Zoom 3 to 19, as the tile server has them. */
export async function mapTile(z: number, x: number, y: number): Promise<Buffer | null> {
  if (!Number.isInteger(z) || z < 3 || z > 19) return null;
  const n = 2 ** z;
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= n || y >= n) return null;
  const k = `${z}/${x}/${y}`;
  const had = tiles.get(k);
  if (had && Date.now() - had.at < DAY) return had.body;
  const got = await fetcher.get(`https://tile.openstreetmap.org/${k}.png`, 'image/png');
  if (!got || !got.type.startsWith('image/png') || got.body.length > TILE_MAX || got.body.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return null;
  keep(tiles, k, { at: Date.now(), body: got.body }, 4000);
  return got.body;
}

const metres = (a: number, b: number, c: number, d: number) => {
  const R = 6371000, r = Math.PI / 180;
  const x = (d - b) * r * Math.cos(((a + c) / 2) * r), y = (c - a) * r;
  return Math.round(Math.sqrt(x * x + y * y) * R);
};

/**
 * Named places within about 300 m: shops, cafés, mosques, schools, parks… nearest first, twenty at most. The point is
 * rounded to about 50 m before it is asked about (and that is also what is kept), so nobody's exact spot is stored.
 */
export async function nearbyPlaces(lat: number, lng: number): Promise<Place[] | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85 || Math.abs(lng) > 180) return null;
  const rl = Math.round(lat * 2000) / 2000, rg = Math.round(lng * 2000) / 2000;
  const k = `${rl},${rg}`;
  const had = places.get(k);
  let list = had && Date.now() - had.at < DAY ? had.list : null;
  if (!list) {
    list = await fromPhoton(rl, rg) ?? await fromOverpass(rl, rg);
    if (!list) return null;
    keep(places, k, { at: Date.now(), list }, 2000);
  }
  // Distances from where the person really is (not the rounded point), nearest first.
  return list.map(p => ({ ...p, distance: metres(lat, lng, p.lat, p.lng) })).sort((a, b) => a.distance - b.distance).slice(0, 20);
}

const KINDS = new Set(['amenity', 'shop', 'tourism', 'leisure', 'office', 'healthcare', 'historic', 'building']);
const once = (list: Place[]) => { const seen = new Set<string>(); return list.filter(p => !seen.has(p.name) && !!seen.add(p.name)); };

async function fromPhoton(lat: number, lng: number): Promise<Place[] | null> {
  const tags = ['amenity', 'shop', 'tourism', 'leisure', 'office', 'healthcare', 'historic'].map(t => `&osm_tag=${t}`).join('');
  const got = await fetcher.get(`https://photon.komoot.io/reverse?lat=${lat}&lon=${lng}&limit=40&radius=0.4${tags}`, 'application/json');
  if (!got || !got.type.includes('json')) return null;
  let feats: any[];
  try { feats = JSON.parse(got.body.toString('utf8')).features; } catch { return null; }
  if (!Array.isArray(feats)) return null;
  const out: Place[] = [];
  for (const f of feats) {
    const pr = f?.properties ?? {};
    const [plng, plat] = Array.isArray(f?.geometry?.coordinates) ? f.geometry.coordinates.map(Number) : [NaN, NaN];
    const name = String(pr.name ?? '').trim().slice(0, 80);
    if (!name || !Number.isFinite(plat) || !Number.isFinite(plng) || !KINDS.has(String(pr.osm_key))) continue;
    const address = [pr.housenumber && pr.street ? `${pr.housenumber} ${pr.street}` : pr.street, pr.district ?? pr.locality, pr.city].filter(Boolean).map(String).join(', ').slice(0, 120);
    out.push({ name, kind: String(pr.osm_value ?? '').replace(/_/g, ' ').slice(0, 40), address, lat: plat, lng: plng, distance: 0 });
  }
  return once(out);
}

async function fromOverpass(lat: number, lng: number): Promise<Place[] | null> {
  const q = `[out:json][timeout:8];(nwr(around:300,${lat},${lng})[name][~"^(amenity|shop|tourism|leisure|office|healthcare|historic)$"~"."];);out center 60;`;
  const got = await fetcher.get(`https://overpass-api.de/api/interpreter?data=${encodeURIComponent(q)}`, 'application/json');
  if (!got || !got.type.includes('json')) return null;
  let els: any[];
  try { els = JSON.parse(got.body.toString('utf8')).elements; } catch { return null; }
  if (!Array.isArray(els)) return null;
  const out: Place[] = [];
  for (const e of els) {
    const t = e?.tags ?? {};
    const name = String(t['name'] ?? '').trim().slice(0, 80);
    const plat = Number(e.lat ?? e.center?.lat), plng = Number(e.lon ?? e.center?.lon);
    if (!name || !Number.isFinite(plat) || !Number.isFinite(plng)) continue;
    const kind = String(t.amenity ?? t.shop ?? t.tourism ?? t.leisure ?? t.office ?? t.healthcare ?? t.historic ?? '').replace(/_/g, ' ').slice(0, 40);
    const address = [t['addr:housenumber'] && t['addr:street'] ? `${t['addr:housenumber']} ${t['addr:street']}` : t['addr:street'], t['addr:city']].filter(Boolean).map(String).join(', ').slice(0, 120);
    out.push({ name, kind, address, lat: plat, lng: plng, distance: 0 });
  }
  return once(out);
}
