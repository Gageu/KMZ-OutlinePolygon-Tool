import { parseKmlDocuments, parseKmlText } from './kmlParser.js';
import { services, guessCategory, originOf, outlineOf, recordField, rectanglesOf } from './catalog.js';
import { mergeLayers } from './cells.js';
export { services };
import { csvData, gpxData, shapes } from './gis.js';
import { decodeXml, extractKmz, isZipBytes, parseZipDirectory } from './zip.js';
import { LocalProjection, ringList } from './geo.js';
import { lookOf, mixedSample, sample } from './symbols.js';
import { byKind, fieldOf, kindOf, kindStyles, skipped } from './layerKinds.js';
import { SpatialIndex, buildPolyYSlabIndex, pointInPolyFast, pointInPolygon } from './geometry.js';

export const colors = {
  wetland: '#008b86',
  habitat: '#8158b4',
  flood: '#347ccb',
  land: '#67842b',
  federal: '#976407',
  cleanup: '#ba3d5b',
  historic: '#7e5340',
  wilderness: '#457729',
  river: '#1475ad',
  other: '#b56b10',
};

// Final and proposed habitat are separate layers in one category.
const serviceColors = { proposed: '#b5487f' };
// A layer keeps its original color unless the user picks another one.
export const originalColor = (l) => serviceColors[l.service] || colors[l.kind];
export const layerColor = (l) => l.color || originalColor(l);
export const layerLook = (l) => lookOf('layer', { color: layerColor(l) }, l.style);
// Gives the look of each feature. Features that look the same share one object.
export function looksOf(l) {
  const base = layerLook(l);
  const styles = kindStyles(l);
  if (!styles.size) return () => base;
  const by = fieldOf(l);
  const looks = new Map([...styles].map(([value, style]) => [value, { ...base, ...style }]));
  return (f) => looks.get(kindOf(f, by)) || base;
}
// The symbol beside a layer's name. It shows several colors if the layer does.
export function layerSample(l) {
  const looks = [...new Set((l.kindStyles ? byKind(l).on : []).map(looksOf(l)))];
  const colors = [...new Set(looks.map((look) => look.color))];
  return colors.length > 1 ? mixedSample(colors) : sample(l.features.length ? symbolOf(l.features) : 'area', { ...layerLook(l), ...(colors[0] && { color: colors[0] }) });
}
// Which legend symbol describes a set of features.
export function symbolOf(features) {
  const has = (...types) => features.some((f) => types.includes(f.type));
  if (has('polygon', 'overlay')) return 'area';
  if (has('line')) return has('point') ? 'route' : 'line';
  return 'point';
}

export function point(coords, name) {
  return {
    name,
    type: 'point',
    visible: true,
    folderId: 'Root',
    points: [coords],
    polylines: [],
    vertexCount: 1,
  };
}

function checkPath(path, min) {
  if (
    !Array.isArray(path) ||
    path.length < min ||
    path.some(
      (p) =>
        !Array.isArray(p) ||
        !Number.isFinite(p[0]) ||
        !Number.isFinite(p[1]) ||
        Math.abs(p[0]) > 180 ||
        Math.abs(p[1]) > 85.05112878,
    )
  ) {
    throw Error('Invalid geometry. Use WGS 84 longitude, latitude in the Web Mercator coverage area.');
  }
}
export function validateFeature(f) {
  if (!['point', 'line', 'polygon', 'overlay'].includes(f.type) || !Array.isArray(f.polylines))
    throw Error('Unsupported geometry.');
  checkPath(f.points, f.type === 'point' ? 1 : 0);
  if (f.type !== 'point' && !f.polylines.length) throw Error('Missing coordinates.');
  f.polylines.forEach((p, i) => {
    checkPath(p, f.type === 'line' ? 2 : 3);
    f.holes?.[i]?.forEach((h) => checkPath(h, 3));
  });
  return f;
}

const empty = (c) => !Array.isArray(c) || !c.length || c.every((x) => Array.isArray(x) && empty(x));
const labels = ['name', 'title', 'label', 'site_name', 'site name', 'sitename', 'site', 'station', 'id'];
// Records without a location cannot be mapped. The count is added to `limits`.
export function geoFeatures(data, limits) {
  if (data?.error) throw Error(data.error.message || 'The service returned an error.');
  if (data?.exceededTransferLimit || data?.properties?.exceededTransferLimit)
    throw Error('Server result truncated. Use a smaller local export.');
  if (data?.crs && !/(?:EPSG(?::+|\/0\/)4326|CRS84)$/i.test(data.crs.properties?.name || ''))
    throw Error('Reproject this layer to WGS 84 longitude and latitude before importing.');
  const out = [];
  let skipped = 0;
  function read(g, props = {}) {
    if (!g) throw Error('Missing GeoJSON geometry.');
    if (g.type === 'FeatureCollection') return g.features.forEach((f) => read(f));
    // GeoJSON allows features without geometry, such as attribute-only records.
    if (g.type === 'Feature') {
      const before = out.length;
      if (g.geometry !== null) read(g.geometry, g.properties || {});
      if (out.length === before) skipped++;
      return;
    }
    if (g.type === 'GeometryCollection') return g.geometries.forEach((c) => read(c, props));
    if (typeof g.type !== 'string')
      throw Error('This JSON file is not GeoJSON. Open saved projects with Open saved project.');
    // Clipping in a GIS can leave records with empty coordinates. Treat them as no geometry.
    if (Array.isArray(g.coordinates) && empty(g.coordinates)) return;
    const label = labels
      .map((k) => Object.keys(props).find((n) => n.toLowerCase() === k))
      .find((k) => props[k]);
    const name = String(
      props.CleanupSiteName ||
        props.RESNAME ||
        props.unit_name ||
        props.wsr_river_name ||
        props.name ||
        props.NAME ||
        props.WETLAND_TYPE ||
        props.comname ||
        props.ATTRIBUTE ||
        props[label] ||
        `Feature ${out.length + 1}`,
    );
    const shapes = g.type.startsWith('Multi') ? g.coordinates : [g.coordinates];
    const f = { ...point(null, name), points: [], holes: [], attributes: props };
    switch (g.type.replace(/^Multi/, '')) {
      case 'Point':
        f.points = shapes;
        break;
      case 'LineString':
        f.type = 'line';
        f.polylines = shapes;
        break;
      case 'Polygon':
        f.type = 'polygon';
        for (const [outer, ...holes] of shapes) {
          f.polylines.push(outer);
          f.holes.push(holes);
        }
        break;
      default:
        throw Error('Expected a GeoJSON feature or geometry.');
    }
    f.vertexCount = f.polylines.reduce((n, p) => n + p.length, f.points.length);
    out.push(validateFeature(f));
  }
  read(data);
  if (skipped)
    limits?.push(
      `${skipped} ${skipped === 1 ? 'record' : 'records'} without a location ${skipped === 1 ? 'was' : 'were'} skipped.`,
    );
  return out;
}

export async function readLayer(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let parsed,
    inventory = '';
  const limits = [],
    partLimits = {};
  if (isZipBytes(bytes) && parseZipDirectory(bytes).entries.some((e) => /\.shp$/i.test(e.fileName))) {
    const layers = await shapes(bytes, parseZipDirectory(bytes).entries);
    // Saving a project turns dates into text, so use the same text from the start.
    for (const { properties } of layers.flatMap((l) => l.data.features))
      for (const [k, v] of Object.entries(properties || {}))
        if (v instanceof Date)
          properties[k] = isNaN(v)
            ? ''
            : new Date(v - v.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    parsed = {
      features: layers.flatMap(({ folder, data }) => {
        const own = [];
        const features = geoFeatures(data, own).map((f) => ({ ...f, folderId: folder }));
        limits.push(...own.map((text) => (layers.length > 1 ? `${folder}: ${text}` : text)));
        if (own.length) partLimits[folder] = own;
        return features;
      }),
      parts: layers.map((l) => l.folder),
    };
    inventory = layers.map((l) => l.folder).join(', ');
  } else if (isZipBytes(bytes)) {
    const { kmlFiles, otherFiles } = await extractKmz(bytes);
    parsed = parseKmlDocuments(kmlFiles);
    inventory = `${kmlFiles.map((f) => f.name).join(', ')} · ${otherFiles.length} embedded assets ignored`;
  } else {
    const raw = decodeXml(bytes);
    parsed = /\.csv$/i.test(file.name)
      ? { features: geoFeatures(csvData(raw), limits) }
      : /\.gpx$/i.test(file.name)
        ? { features: geoFeatures(gpxData(raw), limits) }
        : raw.trimStart().startsWith('{')
          ? { features: geoFeatures(JSON.parse(raw), limits) }
          : parseKmlText(raw, file.name);
  }
  if (!parsed.features.length) throw Error('No usable geometries in this file.');
  return {
    features: parsed.features.map(validateFeature),
    parts: parsed.parts || [],
    partLimits,
    inventory,
    warnings: [...(parsed.warnings || []), ...limits],
  };
}

// What screening does not see of a layer, because of its file or a choice made here. Features switched off in
// Google Earth stay with the layer, so that they can be included later.
export function leftOut(layer) {
  const { omitted = [], limits = [] } = layer;
  const n = omitted.length;
  return [
    n
      ? `${n} ${n === 1 ? 'feature' : 'features'} switched off in the source file ${n === 1 ? 'was' : 'were'} not screened.`
      : '',
    skipped(layer),
    ...limits,
  ]
    .filter(Boolean)
    .join(' ');
}
export function includeOmitted(layer) {
  layer.features = [...layer.features, ...layer.omitted.map((f) => ({ ...f, visible: true }))];
  delete layer.omitted;
}

// Turn an imported file into reference layers. A ZIP with several shapefiles
// gives one layer each, so that each has its own name, category and source.
export function referenceLayers({ features, parts = [], partLimits = {}, warnings: limits = [] }, fileName) {
  const vectors = features.filter((f) => f.type !== 'overlay');
  const shown = vectors.filter((f) => f.visible);
  const omitted = vectors.filter((f) => !f.visible);
  if (!shown.length)
    throw Error(
      'No visible vector geometry found.' +
        (omitted.length ? ' Switch the features on in Google Earth and save the file again.' : ''),
    );
  const warnings = [];
  const images = features.length - vectors.length;
  if (images)
    limits = [...limits, `${images} image ${images === 1 ? 'overlay' : 'overlays'} cannot be screened.`];
  const title = fileName.replace(/\.[^.]+$/, '').replaceAll('_', ' ');
  const layer = (name, source, features) => ({
    name,
    features,
    visible: true,
    kind: guessCategory(name),
    source,
  });
  if (parts.length < 2) {
    const only = {
      ...layer(title, fileName, shown),
      ...(omitted.length && { omitted }),
      ...(limits.length && { limits }),
    };
    if (leftOut(only)) warnings.push(`${fileName}: ${leftOut(only)}`);
    return { layers: [only], warnings };
  }
  const last = (path) => path.split('/').at(-1);
  const layers = [];
  for (const path of parts) {
    const own = shown.filter((f) => f.folderId === path);
    const skipped = partLimits[path] || [];
    if (!own.length) {
      warnings.push([`${fileName}: ${last(path)} has no features.`, ...skipped].join(' '));
      continue;
    }
    // Two folders can hold shapefiles with the same name.
    const repeated = parts.filter((other) => last(other) === last(path)).length > 1;
    const name = (repeated ? path.replaceAll('/', ' · ') : last(path)).replaceAll('_', ' ');
    layers.push({
      ...layer(name, `${path}.shp in ${fileName}`, own),
      ...(skipped.length && { limits: skipped }),
    });
    if (skipped.length) warnings.push(`${fileName}: ${name}: ${skipped.join(' ')}`);
  }
  return { layers, warnings };
}
// Citations tell layers apart by name and source, so number a repeated import.
export function numbered(layer, layers) {
  let { name } = layer;
  for (let n = 2; layers.some((l) => l.name === name && l.source === layer.source); n++)
    name = `${layer.name} (${n})`;
  return { ...layer, name };
}

// Test both directions of containment as well as edge contact. Holes exclude
// interior points, but their edges still count as a screening contact.
export function screen(ring, layers) {
  return assess(ring, layers, 0).map((row) => row.hits);
}

// All distances are from the verified query polygon, including its interior.
// Reject distant edges using an expanded local envelope before exact checks.
// With several rings, a feature counts once at its shortest distance. `where`
// lists the rings behind each match. `holes` lists the hollow areas of each
// ring, and `inner` the features that lie entirely inside them.
export function assess(rings, layers, radius, holes = []) {
  const rows = ringList(rings).map((ring, i) => assessRing(ring, layers, radius, holes[i]));
  if (rows.length < 2) return rows[0] || [];
  return layers.map((layer, i) => {
    const hits = [],
      near = [],
      where = new Map();
    const inside = rows.map((r) => new Set(r[i].hits)),
      around = rows.map((r) => new Map(r[i].near.map((n) => [n.feature, n.meters])));
    const having = (feature, sets) => sets.flatMap((s, at) => (s.has(feature) ? [at] : []));
    for (const feature of layer.features) {
      const overlap = having(feature, inside),
        close = having(feature, around);
      if (overlap.length) hits.push(feature);
      else if (close.length)
        near.push({ feature, meters: Math.min(...close.map((at) => around[at].get(feature))) });
      else continue;
      where.set(feature, overlap.length ? overlap : close);
    }
    const enclosed = new Set(rows.flatMap((r) => r[i].inner));
    const inner = layer.features.filter((f) => enclosed.has(f) && !hits.includes(f));
    return { hits, near: near.sort((a, b) => a.meters - b.meters), where, inner };
  });
}
// Closer than this counts as contact. Coordinates carry far less precision.
const touch = 1e-6;
function assessRing(ring, layers, radius, hollows = []) {
  const plane = new LocalProjection(ring);
  const project = ([x, y]) => plane.toLocal(x, y);
  const area = ring.map(project);
  const open = hollows.map((h) => h.map(project));
  const edges = [area, ...open].flatMap((r) => r.map((a, i) => [a, r[(i + 1) % r.length]]));
  const index = new SpatialIndex(edges, []);
  const shell = buildPolyYSlabIndex(area),
    gaps = open.map(buildPolyYSlabIndex);
  const inOpen = (p) => gaps.some((h) => pointInPolyFast(p.x, p.y, h) === 'inside');
  const xs = area.map((p) => p.x),
    ys = area.map((p) => p.y);
  const w = Math.min(...xs) - radius,
    e = Math.max(...xs) + radius;
  const s = Math.min(...ys) - radius,
    n = Math.max(...ys) + radius;
  function distance(f) {
    let best = Infinity;
    function visit(p) {
      if (p.x < w || p.x > e || p.y < s || p.y > n) return;
      if (pointInPolyFast(p.x, p.y, shell) !== 'outside' && !inOpen(p)) {
        best = 0;
        return;
      }
      if (radius) measure(p, p);
    }
    function segment(a, b) {
      if (
        Math.min(a.x, b.x) > e ||
        Math.max(a.x, b.x) < w ||
        Math.min(a.y, b.y) > n ||
        Math.max(a.y, b.y) < s
      )
        return;
      measure(a, b);
    }
    // Only sides within reach need an exact distance.
    function measure(a, b) {
      const reach = Math.min(best, radius);
      if (index.isSegmentClear(a, b, Math.max(reach, touch))) return;
      const d = index.minDistToSegment(a, b);
      best = Math.min(best, d < touch ? 0 : d);
    }
    for (const p of f.points) visit(project(p));
    for (const [i, path] of f.polylines.entries()) {
      const poly = f.type !== 'line';
      const exterior = path.map(project);
      const holes = (f.holes?.[i] || []).map((h) => h.map(project));
      for (const pts of [exterior, ...holes]) {
        visit(pts[0]);
        for (let j = 1; best && j < pts.length; j++) segment(pts[j - 1], pts[j]);
        if (poly && best) segment(pts.at(-1), pts[0]);
        if (!best) return 0;
      }
      if (
        poly &&
        pointInPolygon(area[0], exterior) !== 'outside' &&
        !holes.some((h) => pointInPolygon(area[0], h) === 'inside')
      )
        return 0;
    }
    return best;
  }
  return layers.map((layer) => {
    const hits = [],
      near = [],
      inner = [];
    for (const feature of layer.features) {
      const meters = distance(feature);
      if (meters === 0) {
        hits.push(feature);
        continue;
      }
      if (meters <= radius) near.push({ feature, meters });
      if (open.length && [...feature.points, ...feature.polylines.map((path) => path[0])].some((c) => inOpen(project(c))))
        inner.push(feature);
    }
    return { hits, near: near.sort((a, b) => a.meters - b.meters), inner };
  });
}

// Cells that make one rectangle are asked for as that rectangle, others by their outline.
function areaQuery(boxes) {
  const rings = outlineOf(boxes);
  if (rings.length === 1 && rings[0].length === 5) {
    const [xs, ys] = [0, 1].map((k) => rings[0].map((c) => c[k]));
    return {
      geometry: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].join(','),
      geometryType: 'esriGeometryEnvelope',
    };
  }
  return { geometry: JSON.stringify({ rings }), geometryType: 'esriGeometryPolygon' };
}
export function queryURL(id, boxes, page) {
  const [, url] = services[id];
  const params = new URLSearchParams({
    f: 'geojson',
    ...areaQuery(boxes),
    inSR: 4326,
    outSR: 4326,
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: true,
    outFields: '*',
    ...page,
  });
  return url + '/query?' + params;
}
const truncated = (data) => !!(data?.exceededTransferLimit || data?.properties?.exceededTransferLimit);
// Features that were downloaded since the app was opened. A provider can number its
// records anew, so an older copy does not tell which records to leave out.
const fetched = new WeakSet();
// Leave out the records on hand that reach into some boxes, as far as a web address has
// room for them. A provider sends a feature in full to every cell that it touches.
function onHand(id, boxes, have) {
  const field = recordField(id);
  const list = [];
  let room = 1900 - queryURL(id, boxes, { orderByFields: field, resultOffset: 100000, where: `${field} NOT IN ()` }).length;
  for (const f of have) {
    const record = f.attributes?.[field];
    if (!fetched.has(f) || !Number.isInteger(record)) continue;
    const coords = [f.points, ...f.polylines].flat();
    const reaches = ([w, s, e, n]) =>
      coords.some(([x]) => x >= w) && coords.some(([x]) => x <= e) && coords.some(([, y]) => y >= s) && coords.some(([, y]) => y <= n);
    if (!boxes.some(reaches)) continue;
    // The comma takes three characters in an address.
    room -= String(record).length + 3;
    if (room < 0) break;
    list.push(record);
  }
  return list.length ? { where: `${field} NOT IN (${list})` } : {};
}
// Download the features that touch some cells, in as few requests as the service allows.
// `have` holds the features of the layer so far, `pages` keeps the answers so that
// another try can go on from there, and `progress` gets the number of records received.
export async function requestLayer(id, boxes, options = {}) {
  const { signal, have = [], pages = new Map(), progress } = options;
  // The answers so far stay good after one of these, so another try can go on.
  const unfinished = (message) => Object.assign(Error(message), { unfinished: true });
  async function get(area, page) {
    const url = queryURL(id, area, page);
    if (pages.has(url)) return pages.get(url);
    let response, data;
    try {
      response = await fetch(url, { signal, referrerPolicy: 'no-referrer', credentials: 'omit' });
      if (response.ok) data = await response.json();
    } catch (e) {
      if (signal?.aborted) throw e;
      throw unfinished('This provider did not respond. It may be busy or limiting downloads. Wait a few minutes, then download again.');
    }
    if (response.status === 429) throw unfinished('This provider is limiting downloads. Wait a few minutes, then download again.');
    if (!response.ok) throw unfinished('Map service unavailable. Try again later or use a local file.');
    if (data?.error) throw unfinished(data.error.message || 'The service returned an error.');
    if (Array.isArray(data?.features)) pages.set(url, data);
    return data;
  }
  // Agencies can have a filter in front of their servers that turns away unusual
  // questions, and that looks like no answer at all. They only get plain rectangles.
  const { cloud } = originOf(id);
  const parts = [];
  try {
    for (const area of cloud ? [boxes] : rectanglesOf(boxes)) {
      const before = parts.reduce((n, l) => n + l.features.length, 0);
      const data = await allPages(id, (page) => get(area, page), cloud ? onHand(id, area, have) : {}, 20 * area.length, (n) => progress?.(before + n));
      parts.push(serviceLayer(id, area, data));
    }
  } catch (e) {
    // Something is wrong with the answers themselves, so another try starts over.
    if (!e.unfinished && !signal?.aborted) pages.clear();
    throw e;
  }
  const layer = parts.length > 1 ? mergeLayers(null, parts) : parts[0];
  for (const f of layer.features) fetched.add(f);
  return layer;
}
// A service sends a limited number of records at a time. Each page starts with the last
// record of the one before. If it does not, the provider has changed its records in the
// meantime, and going on could skip one.
async function allPages(id, get, except, most, progress) {
  const orderByFields = recordField(id);
  const features = [];
  let last = null;
  for (let i = 0; i < most; i++) {
    const data = await get({ orderByFields, ...except, ...(i && { resultOffset: features.length - 1 }) });
    if (!Array.isArray(data?.features)) return data;
    const more = truncated(data);
    if (!i && !more) return data;
    const numbers = data.features.map((f) => f.properties?.[orderByFields]);
    // Without numbers to go by, the rest cannot be asked for.
    if (!i && !numbers.every(Number.isInteger)) return data;
    if ((i && numbers[0] !== last) || numbers.some((n, k) => k && !(n > numbers[k - 1])))
      throw Error('The records changed during the download. Download again.');
    features.push(...data.features.slice(i ? 1 : 0));
    if (!more) return { ...data, features };
    if (data.features.length < 2) return data;
    last = numbers.at(-1);
    progress?.(features.length);
  }
  throw Error(`This area has more than ${features.length} records. Choose fewer cells or use the provider’s GIS download.`);
}
export function serviceLayer(id, boxes, data, filename = '') {
  const [name, url, kind, owner] = services[id];
  const limits = [];
  const features = geoFeatures(data, limits);
  if (data.type !== 'FeatureCollection')
    throw Error('Select the original GeoJSON feature collection from this query.');
  return {
    name,
    kind,
    visible: true,
    features,
    cells: boxes,
    service: id,
    ...(limits.length && { limits }),
    ...(serviceColors[id] && { color: serviceColors[id] }),
    source: [
      owner,
      url,
      filename ? filename + ' (saved response, verify date)' : new Date().toISOString().slice(0, 10) + ' UTC',
      'extent ' + boxes.map((box) => box.join(', ')).join(' and '),
    ].join(' · '),
  };
}
