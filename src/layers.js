import { parseKmlDocuments, parseKmlText } from './kmlParser.js';
import { extractKmz, isZipBytes } from './zip.js';
import { LocalProjection } from './geo.js';
import { pointInPolygon, segmentsIntersectOrTouch } from './geometry.js';

export const colors = {
  wetland: '#008b86',
  habitat: '#8158b4',
  flood: '#347ccb',
  land: '#67842b',
  other: '#b56b10',
};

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

export function geoFeatures(data) {
  const out = [];
  function read(g, props = {}) {
    if (!g) throw Error('Missing GeoJSON geometry.');
    if (g.type === 'FeatureCollection') return g.features.forEach((f) => read(f));
    if (g.type === 'Feature') return read(g.geometry, g.properties || {});
    if (g.type === 'GeometryCollection') return g.geometries.forEach((c) => read(c, props));
    const name = String(
      props.name ||
        props.NAME ||
        props.WETLAND_TYPE ||
        props.comname ||
        props.ATTRIBUTE ||
        `Feature ${out.length + 1}`,
    );
    const shapes = g.type.startsWith('Multi') ? g.coordinates : [g.coordinates];
    const f = { ...point(null, name), points: [], holes: [] };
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
  return out;
}

export async function readLayer(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let parsed,
    inventory = '';
  if (isZipBytes(bytes)) {
    const { kmlFiles, otherFiles } = await extractKmz(bytes);
    parsed = parseKmlDocuments(kmlFiles);
    inventory = `${kmlFiles.map((f) => f.name).join(', ')} · ${otherFiles.length} embedded assets ignored`;
  } else {
    const raw = new TextDecoder().decode(bytes);
    parsed = raw.trimStart().startsWith('{')
      ? { features: geoFeatures(JSON.parse(raw)) }
      : parseKmlText(raw, file.name);
  }
  if (!parsed.features.length) throw Error('No usable geometries in this file.');
  return { features: parsed.features.map(validateFeature), inventory, warnings: parsed.warnings || [] };
}

// Test both directions of containment as well as edge contact. Holes exclude
// interior points, but their edges still count as a screening contact.
export function screen(ring, layers) {
  if (!ring) return [];
  const plane = new LocalProjection(ring);
  const project = ([x, y]) => plane.toLocal(x, y);
  const area = ring.map(project);
  const inside = (p) => pointInPolygon(p, area) !== 'outside';
  const crosses = (a, b) =>
    area.some((c, i) => segmentsIntersectOrTouch(a, b, c, area[(i + 1) % area.length]));
  function hits(f) {
    if (f.points.some((p) => inside(project(p)))) return true;
    return f.polylines.some((path, i) => {
      const poly = f.type !== 'line';
      const exterior = path.map(project);
      const holes = (f.holes?.[i] || []).map((h) => h.map(project));
      for (const pts of [exterior, ...holes]) {
        if (inside(pts[0])) return true;
        for (let j = 1; j < pts.length; j++) if (crosses(pts[j - 1], pts[j])) return true;
        if (poly && crosses(pts.at(-1), pts[0])) return true;
      }
      return (
        poly &&
        pointInPolygon(area[0], exterior) !== 'outside' &&
        !holes.some((h) => pointInPolygon(area[0], h) === 'inside')
      );
    });
  }
  return layers.map((l) => l.features.filter(hits));
}

const habitat =
  'https://maps.ecosphere.fws.gov/server/rest/services/ecos_crithab/usfwsCriticalHabitat/MapServer/';
export const services = {
  wetland: [
    'USFWS NWI wetlands',
    'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0',
  ],
  habitat: ['USFWS final habitat areas', habitat + '2'],
  streams: ['USFWS final habitat lines', habitat + '0'],
};
export async function requestLayer(id, bounds, signal) {
  const [name, url] = services[id];
  const params = new URLSearchParams({
    f: 'geojson',
    geometry: bounds.join(','),
    geometryType: 'esriGeometryEnvelope',
    inSR: 4326,
    outSR: 4326,
    spatialRel: 'esriSpatialRelIntersects',
    returnGeometry: true,
    outFields: '*',
  });
  const response = await fetch(`${url}/query?${params}`, {
    signal,
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
  });
  if (!response.ok) throw Error('Map service unavailable. Try a local file.');
  const data = await response.json();
  if (data.error) throw Error(data.error.message);
  if (data.exceededTransferLimit || data.properties?.exceededTransferLimit)
    throw Error('Server result truncated. Zoom in and retry.');
  const features = geoFeatures(data);
  if (!features.length) throw Error('No features returned for this view. Check coverage at the source.');
  return {
    features,
    name,
    kind: id === 'wetland' ? id : 'habitat',
    visible: true,
    source: `${url} · ${new Date().toISOString().slice(0, 10)} · extent ${bounds.join(', ')}`,
  };
}
