import { regions, publicBounds, gridBounds, recordField } from './catalog.js';
import { checkImage } from './images.js';

export const products = { topo: 'USGS Topo', aerial: 'USGS imagery' };
export const zoom = 14,
  span = 2 ** zoom;
export const keyOf = (box) => box.join(',');
export const same = (a, b) => keyOf(a) === keyOf(b);
export const mx = (x) => (x + 180) / 360;
export const my = (y) => (1 - Math.asinh(Math.tan((y * Math.PI) / 180)) / Math.PI) / 2;
export const longitude = (x) => x * 360 - 180;
export const latitude = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;
export function cellAt(lon, lat) {
  return gridBounds(Math.floor(lon * 10), Math.floor(lat * 10));
}
export function fixedCell(box) {
  if (!Array.isArray(box) || box.length !== 4 || !box.every(Number.isFinite)) return false;
  if (Object.keys(regions).some((k) => same(box, publicBounds(k)))) return true;
  try {
    return same(box, cellAt(box[0], box[1]));
  } catch {
    return false;
  }
}
export function tileKeys(boxes) {
  const keys = new Set();
  for (const box of boxes) {
    if (!fixedCell(box)) throw Error('Select fixed public cells.');
    const [w, s, e, n] = box;
    for (let x = Math.floor(mx(w) * span); x < mx(e) * span; x++)
      for (let y = Math.floor(my(n) * span); y < my(s) * span; y++) keys.add(x + '/' + y);
  }
  return keys;
}
export function tileBox(key) {
  const [x, y] = key.split('/').map(Number);
  return [longitude(x / span), latitude((y + 1) / span), longitude((x + 1) / span), latitude(y / span)];
}
export function validateOffline(p) {
  if (p.offline === undefined) return;
  if (!p.offline || typeof p.offline !== 'object' || Array.isArray(p.offline))
    throw Error('Invalid offline maps.');
  for (const [kind, set] of Object.entries(p.offline)) {
    if (
      !Object.hasOwn(products, kind) ||
      !Array.isArray(set?.cells) ||
      !set.cells.length ||
      !set.tiles ||
      typeof set.date !== 'string'
    )
      throw Error('Invalid offline map.');
    const required = tileKeys(set.cells);
    if (required.size !== Object.keys(set.tiles).length) throw Error('Incomplete offline map.');
    for (const key of required) {
      if (!Object.hasOwn(set.tiles, key)) throw Error('Missing offline tile.');
      checkImage(set.tiles[key]);
    }
  }
}
export function removeCell(set, box) {
  const cells = set.cells.filter((c) => !same(c, box));
  const keys = tileKeys(cells);
  return { ...set, cells, tiles: Object.fromEntries([...keys].map((k) => [k, set.tiles[k]])) };
}
export const missingKeys = (set, boxes) => [...tileKeys(boxes)].filter((k) => !set?.tiles[k]);

async function imageData(blob) {
  if (!['image/jpeg', 'image/png'].includes(blob.type))
    throw Error('USGS returned an unexpected tile format.');
  const image = await createImageBitmap(blob);
  const valid = image.width === 256 && image.height === 256;
  image.close();
  if (!valid) throw Error('Unexpected USGS tile dimensions.');
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}
// Build a new set off to the side. A cancelled or failed batch must never
// replace the existing cells or leave a partially filled project.
export async function downloadTiles(kind, boxes, current, signal, progress, encode = imageData) {
  if (!Object.hasOwn(products, kind) || !boxes.length) throw Error('Select a map and cells.');
  const cells = [...(current?.cells || [])];
  for (const box of boxes) if (!cells.some((c) => same(c, box))) cells.push(box);
  const tiles = { ...current?.tiles };
  const queue = missingKeys(current, boxes);
  const total = queue.length;
  const service = kind === 'aerial' ? 'USGSImageryOnly' : 'USGSTopo';
  let done = 0;
  async function run() {
    while (queue.length) {
      signal.throwIfAborted();
      const key = queue.pop(),
        [x, y] = key.split('/');
      const response = await fetch(
        `https://basemap.nationalmap.gov/arcgis/rest/services/${service}/MapServer/tile/${zoom}/${y}/${x}`,
        { credentials: 'omit', referrerPolicy: 'no-referrer', signal },
      );
      if (!response.ok) throw Error('USGS tile unavailable. Your previous cells are unchanged.');
      tiles[key] = await encode(await response.blob());
      progress(++done, total);
    }
  }
  await Promise.all(Array.from({ length: 4 }, run));
  signal.throwIfAborted();
  return { cells, tiles, date: new Date().toISOString().slice(0, 10) };
}
export function legacy(p, kind) {
  const id = kind === 'topo' ? 'USGSTopo' : 'USGSImageryOnly';
  return p.raster?.source?.startsWith(id + ' ·') ? p.raster : null;
}
export function credit(p, base = p.base) {
  const set = p.offline?.[base];
  if (!set) return '';
  return (
    products[base] +
    ' · U.S. Geological Survey, National Geospatial Program · ' +
    set.cells.length +
    (set.cells.length === 1 ? ' cell' : ' cells') +
    ' · last download ' +
    set.date +
    ' UTC'
  );
}

const shapeOf = (f) => JSON.stringify([f.points, f.polylines, f.holes]);
export function mergeLayers(old, added) {
  const layers = [...(old ? [old] : []), ...added];
  const cells = [],
    seen = new Map(),
    features = [];
  for (const l of layers) {
    if (l.service !== layers[0].service) throw Error('Incompatible data sources.');
    for (const c of l.cells || [l.bounds]) if (!cells.some((b) => same(b, c))) cells.push(c);
    // ArcGIS can return the same entire feature for adjacent cells.
    // Preserve coincident but distinct records within one response.
    // A provider can number its records anew, so the shape has to match too.
    const local = [];
    for (const f of l.features) {
      const id = f.attributes?.[recordField(l.service)] ?? f.attributes?.OBJECTID ?? f.attributes?.OBJECTID_1 ?? f.attributes?.FID;
      const key = id != null ? 'id:' + id : JSON.stringify(f);
      if (!seen.get(key)?.some((old) => shapeOf(old) === shapeOf(f))) features.push(f);
      local.push([key, f]);
    }
    for (const [key, f] of local) seen.set(key, [...(seen.get(key) || []), f]);
  }
  const limits = [...new Set(layers.flatMap((l) => l.limits || []))];
  const result = {
    ...layers[0],
    ...(limits.length && { limits }),
    cells,
    features,
    source: layers.map((l) => l.source).join('\n'),
    visible: true,
  };
  delete result.bounds;
  return result;
}
