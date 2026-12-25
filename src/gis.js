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

// Read typed or pasted locations, one per line with an optional name first.
// Accepts decimal degrees or degrees and minutes, with signs or N, S, E, W.
const angle = String.raw`([NSEW])?\s*([-+−]?\d{1,3}(?:\.\d+)?)\s*[°º]?\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’]\s*(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|''))?)?\s*([NSEW])?`;
const pair = String.raw`[(\[]?\s*${angle}\s*[,;\s]\s*${angle}\s*[)\]]?$`;
const bare = new RegExp('^' + pair, 'i'),
  named = new RegExp(String.raw`^(.*?)[\s:,;]+` + pair, 'i');
export function parseCoordinates(text) {
  const places = [];
  for (const [i, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    const fail = (why) => Error(`Line ${i + 1}: ${why}`);
    const plain = line.match(bare);
    const match = plain || line.match(named);
    if (!match) throw fail('enter latitude, longitude such as 47.5301, -121.8102.');
    const [a, b] = [match.slice(plain ? 1 : 2), match.slice(plain ? 6 : 7)].map((m) => m.slice(0, 5));
    // In "N 47.5 W 121.8" the second letter belongs to the second number.
    if (a[0] && a[4] && !b[0]) [a[4], b[0]] = ['', a[4]];
    const read = ([before, degrees, minutes = 0, seconds = 0, after]) => {
      const letter = (before || after || '').toUpperCase();
      const n = Number(degrees.replace('−', '-'));
      if (minutes >= 60 || seconds >= 60) throw fail('minutes and seconds must be under 60.');
      const size = Math.abs(n) + minutes / 60 + seconds / 3600;
      const negative = /^[-−]/.test(degrees) || letter === 'S' || letter === 'W';
      return { letter, value: negative ? -size : size };
    };
    let lat = read(a),
      lon = read(b);
    const eastWest = (v) => v.letter === 'E' || v.letter === 'W';
    const northSouth = (v) => v.letter === 'N' || v.letter === 'S';
    // Longitude first is only accepted when it cannot be read the other way.
    if (eastWest(lat) || northSouth(lon) || (Math.abs(lat.value) > 90 && Math.abs(lon.value) <= 90))
      [lat, lon] = [lon, lat];
    if (eastWest(lat) || northSouth(lon)) throw fail('give one latitude and one longitude.');
    if (Math.abs(lat.value) > 85 || Math.abs(lon.value) > 180)
      throw fail('use WGS 84 degrees, not projected or state plane coordinates.');
    places.push({ name: plain ? '' : match[1].trim(), coords: [lon.value, lat.value] });
  }
  return places;
}

// Spreadsheet exports use commas, semicolons or tabs. Decide from the header.
function delimiter(text) {
  const header = text.slice(0, text.search(/[\r\n]|$/)).replace(/"[^"]*"/g, '');
  const count = (c) => header.split(c).length;
  return [',', ';', '\t'].sort((a, b) => count(b) - count(a))[0];
}
// The first match wins, so named columns take precedence over plain X and Y.
const columns = {
  lat: ['latitude', 'lat', 'decimallatitude', 'latitudedd', 'latdd', 'pointy', 'ycoord', 'y'],
  lon: [
    'longitude',
    'lon',
    'lng',
    'long',
    'decimallongitude',
    'longitudedd',
    'longdd',
    'londd',
    'pointx',
    'xcoord',
    'x',
  ],
};
export function csvData(text) {
  const split = delimiter(text);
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
    } else if (!quoted && (c === split || c === '\n' || c === '\r')) {
      row.push(field.trim());
      field = '';
      if (c !== split) {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw Error('Unclosed CSV quote.');
  const headers = rows.shift()?.map((k) => k.toLowerCase()) || [];
  const plain = headers.map((k) => k.replace(/[^a-z]/g, ''));
  const [lat, lon] = [columns.lat, columns.lon].map((names) =>
    plain.indexOf(names.find((name) => plain.includes(name))),
  );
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
