import { readZipEntry } from './zip.js';
import { buildStoredZip } from './shapefileWriter.js';

// Normalise companion filenames. Read just the selected shapefile components,
// never paths, sidecar JSON or remote resources from the archive.
export async function shapes(bytes, entries) {
  const { parseZip } = await import('../vendor/shp.esm.min.js');
  const roots = entries
    .filter((e) => /\.shp$/i.test(e.fileName) && !e.fileName.includes('__MACOSX'))
    .map((e) => e.fileName.slice(0, -4));
  const layers = [];
  if (entries.reduce((sum, e) => sum + e.uncompressedSize, 0) > 150e6)
    throw Error('Clip the archive to under 150 MB uncompressed.');
  for (const root of roots) {
    const files = [];
    for (const ext of ['shp', 'prj', 'dbf', 'cpg']) {
      const f = await readZipEntry(bytes, root + '.' + ext);
      if (ext === 'prj' && !f?.text.trim())
        throw Error(
          `Include ${root}.prj so the coordinate system can be verified, or export WGS 84 GeoJSON.`,
        );
      if (f) files.push({ name: 'local.' + ext, data: f.bytes });
    }
    try {
      const data = await parseZip(buildStoredZip(files));
      layers.push({ folder: root, data });
    } catch {
      throw Error(`Could not read ${root}. Check the projection and matching SHP, PRJ and DBF files.`);
    }
  }
  return layers;
}

export function csvData(text) {
  const rows = [];
  let field = '',
    row = [],
    quoted = false;
  for (let i = 0; i <= text.length; i++) {
    const c = text[i] ?? '\n';
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === ',' || c === '\n' || c === '\r')) {
      row.push(field.trim());
      field = '';
      if (c !== ',') {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw Error('Unclosed CSV quote.');
  const headers = rows.shift()?.map((k) => k.toLowerCase()) || [];
  const lon = headers.findIndex((k) => ['longitude', 'lon', 'lng', 'long'].includes(k));
  const lat = headers.findIndex((k) => ['latitude', 'lat'].includes(k));
  if (lon < 0 || lat < 0) throw Error('CSV must contain latitude and longitude columns in decimal degrees.');
  return {
    type: 'FeatureCollection',
    features: rows.map((values, i) => {
      if (values.length !== headers.length || !values[lon] || !values[lat])
        throw Error(`Check CSV row ${i + 2} for missing columns or coordinates.`);
      return {
        type: 'Feature',
        properties: Object.fromEntries(headers.map((k, j) => [k, values[j]])),
        geometry: { type: 'Point', coordinates: [Number(values[lon]), Number(values[lat])] },
      };
    }),
  };
}

export function gpxData(text) {
  if (/<!DOCTYPE/i.test(text)) throw Error('GPX must be a standalone document without external entities.');
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  if (xml.documentElement.localName !== 'gpx') throw Error('Invalid GPX document.');
  const items = (root, name) => Array.from(root.getElementsByTagNameNS('*', name));
  const getCoord = (node) => ['lon', 'lat'].map((k) => Number(node.getAttribute(k)?.trim() || NaN));
  const features = [];
  for (const tag of ['wpt', 'rte', 'trkseg'])
    for (const node of items(xml, tag)) {
      const owner = tag === 'trkseg' ? node.parentElement : node;
      const name = Array.from(owner.children).find((c) => c.localName === 'name')?.textContent;
      const coords =
        tag === 'wpt' ? [getCoord(node)] : items(node, tag === 'rte' ? 'rtept' : 'trkpt').map(getCoord);
      features.push({
        type: 'Feature',
        properties: { name },
        geometry:
          coords.length === 1
            ? { type: 'Point', coordinates: coords[0] }
            : { type: 'LineString', coordinates: coords },
      });
    }
  return { type: 'FeatureCollection', features };
}
