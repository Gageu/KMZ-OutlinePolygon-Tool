import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoordinates, csvData, gpxData, shapes } from '../src/gis.js';
import {
  geoFeatures,
  readLayer,
  referenceLayers,
  includeOmitted,
  numbered,
  leftOut,
  requestLayer,
  screen,
} from '../src/layers.js';
import { parseKmlText } from '../src/kmlParser.js';
import { buildStoredZip, generateShapefileZip } from '../src/shapefileWriter.js';
import { parseZipDirectory, readZipEntry } from '../src/zip.js';
import { guessCategory, categories } from '../src/catalog.js';
import { createProject, readProject } from '../src/project.js';
import { summary, screeningTable, screeningLog } from '../src/evidence.js';

const near = ([lon, lat], x, y) =>
  assert.ok(Math.abs(lon - x) < 1e-6 && Math.abs(lat - y) < 1e-6, `${lon}, ${lat}`);

test('typed coordinates accept common notations with optional names', () => {
  for (const line of [
    '47.53, -121.81',
    '47.53 -121.81',
    '(47.53, -121.81)',
    '47.53°, -121.81°',
    '47.53° N, 121.81° W',
    'N 47.53 W 121.81',
    'N47.53, W121.81',
    '121.81 W, 47.53 N',
    '-121.81, 47.53',
    '47.53, −121.81',
    `47°31'48"N 121°48'36"W`,
    '47° 31.8′ N, 121° 48.6′ W',
    `47°31'48'' , -121°48'36''`,
  ]) {
    const [place, ...rest] = parseCoordinates(line);
    assert.equal(rest.length, 0);
    assert.equal(place.name, '', line);
    near(place.coords, -121.81, 47.53);
  }
  const places = parseCoordinates(
    'Well 1, 47.53, -121.81\n\nTrailhead: 47.53 N 121.81 W\r\nSite A\t47.53\t-121.81\n',
  );
  assert.deepEqual(
    places.map((p) => p.name),
    ['Well 1', 'Trailhead', 'Site A'],
  );
  places.forEach((p) => near(p.coords, -121.81, 47.53));
  assert.deepEqual(parseCoordinates(' \n'), []);
});

test('names keep their numbers and compass letters', () => {
  for (const [line, name] of [
    ['12, 47.53, -121.81', '12'],
    ['12 47.53 -121.81', '12'],
    ['Site 5 47.53 -121.81', 'Site 5'],
    ['MP 12.5, 47.53, -121.81', 'MP 12.5'],
    ['MP 12.5\t47.53\t-121.81', 'MP 12.5'],
    ['MW -1, 47.53, -121.81', 'MW -1'],
    ['SW-1, 47.53, -121.81', 'SW-1'],
    ['S1 47.53, -121.81', 'S1'],
    ['2026-05-01, 47.53, -121.81', '2026-05-01'],
    ['Well 3, -121.81, 47.53', 'Well 3'],
    ['Outfall N\t47.53\t-121.81', 'Outfall N'],
    ['Outfall S\t47.53\t-121.81', 'Outfall S'],
    ['Outfall S, 47.53, -121.81', 'Outfall S'],
    ['Outfall E 47.53, -121.81', 'Outfall E'],
    ['Outfall W 47.53 -121.81', 'Outfall W'],
    ['Outfall S 47.53 N 121.81 W', 'Outfall S'],
    ['S\t47.53\t-121.81', 'S'],
    ['Gate N 47.53 W 121.81', 'Gate'],
    ['Gate\tN\t47.53\tW\t121.81', 'Gate'],
    ['Gate\t47.53\tN\t121.81\tW', 'Gate'],
    ['Gate, N 47.53, -121.81', 'Gate'],
    ['W 1, 47.53, -121.81', 'W 1'],
    ['Parcel 102408 9012, 47.53, -121.81', 'Parcel 102408 9012'],
    ['1.1, 47.53 N, 121.81 W', '1.1'],
    ['MP 12.5, 121.81 W, 47.53 N', 'MP 12.5'],
    ['W 47.53N 121.81W', 'W'],
    ['E 47.53 N, 121.81 W', 'E'],
  ]) {
    const [place] = parseCoordinates(line);
    assert.equal(place.name, name, line);
    near(place.coords, -121.81, 47.53);
  }
  near(parseCoordinates('Overlook S33.86, 151.2')[0].coords, 151.2, -33.86);
  near(parseCoordinates('Pago Pago, S 14.2756, -170.702')[0].coords, -170.702, -14.2756);
  // A letter alone before the number could be either, so ask.
  assert.throws(() => parseCoordinates('Station S 47.53, -121.81'), /comma after the name “Station S”/);
});

test('numbers left over from a pair are refused instead of moving the site', () => {
  for (const line of [
    'N 47° 31.800 W 121° 48.600',
    'N 47 31.800, W 121 48.600',
    'Well 3 47 31.8, -121 48.6',
    '47 31.8, -121 48.6',
    '47 31 48 N 121 48 36 W',
    'Well 3, 47.5320, -121.8121, 45',
    'Well 3 47.5320, -121.8121, 45',
    'Well 3 47.5320 -121.8121 45',
    'Well 3, 47°31′48″N, 121°48′36″W, 45',
    'Site, 47, -121, 45',
    '-121.81,47.53,0',
    '-121.81,47.53,0 -121.80,47.54,0',
    '47,53, -121,81',
    '47.53,-121.81 47.54,-121.80',
  ])
    assert.throws(() => parseCoordinates(line), /Line 1: (put one|enter|give|use)/, line);
  // These have one clear cause, so the message must name it.
  for (const line of [
    'Miami 25 46.5 N, 80 11.6 W',
    '35 35.7N 82 33.1W',
    'Outfall 121 48.612 W, 47 31.806 N',
    '47 31.806 N, 121 48.612 W',
    '47.5301N 121.8102W 45',
    'Well 3: 47.5320N, 121.8121W, 45',
    'Well N25.77, W80.19, 45',
    'Site 35.59, -82.55, 65',
    'Well 3, 47.5320, -121.8121, 450',
    '47.53N 121.81W 47.54N 121.80W',
    '47.53, -121.81 to 47.54, -121.80',
  ])
    assert.throws(() => parseCoordinates(line), /Line 1: put one latitude and longitude/, line);
});

test('rows padded with spaces are read quickly', () => {
  const gap = ' '.repeat(200);
  const start = performance.now();
  assert.throws(() => parseCoordinates(['MW-1', '47.5301', '-121.8102', '12.5 ft'].join(gap)), /Line 1/);
  near(parseCoordinates(['MW-1', '47.53', '-121.81'].join(gap))[0].coords, -121.81, 47.53);
  assert.ok(performance.now() - start < 1000);
});

test('inch marks in CSV text do not merge rows', () => {
  const { features } = csvData(
    'Site,Lat,Long,Notes\nA,47,-122,12" culvert\nB,47.1,-122.1,18" culvert\nC,47.2,-122.2,"24"" pipe, new"',
  );
  assert.deepEqual(
    features.map((f) => f.properties.notes),
    ['12" culvert', '18" culvert', '24" pipe, new'],
  );
});

test('unclear or projected coordinates are refused with the line number', () => {
  assert.throws(() => parseCoordinates('47.5, -121.8\nSeattle'), /Line 2/);
  assert.throws(() => parseCoordinates('47.5'), /Line 1/);
  assert.throws(() => parseCoordinates('47.5 N, 46.5 N'), /one latitude and one longitude/);
  assert.throws(() => parseCoordinates('1345678.2, 654321.9'), /Line 1/);
  assert.throws(() => parseCoordinates('99, -121'), /WGS 84|degrees/);
  assert.throws(() => parseCoordinates(`47°75'00"N 121°48'36"W`), /under 60/);
});

test('CSV files from spreadsheets and GIS exports keep their columns and names', () => {
  const read = (text) => geoFeatures(csvData(text));
  assert.deepEqual(read('Site;Lat;Long\nPier;47;-122\n')[0].points, [[-122, 47]]);
  assert.equal(read('Site;Lat;Long\nPier;47;-122\n')[0].name, 'Pier');
  assert.deepEqual(read('OBJECTID\tPOINT_X\tPOINT_Y\n1\t-122\t47')[0].points, [[-122, 47]]);
  assert.deepEqual(read('decimalLatitude,decimalLongitude\n47,-122')[0].points, [[-122, 47]]);
  assert.deepEqual(read('Latitude (DD),Longitude (DD)\n47,-122')[0].points, [[-122, 47]]);
  // Named columns win over projected X and Y in the same file.
  assert.deepEqual(read('X,Y,lat,lon\n1300000,650000,47,-122')[0].points, [[-122, 47]]);
  assert.throws(() => read('X,Y\n1300000,650000'), /WGS 84/);
  assert.throws(() => read('northing,easting\n1,2'), /latitude and longitude/);
  assert.equal(read('name,notes,lat,lon\nA,"one; two",47,-122')[0].attributes.notes, 'one; two');
});

test('feature names fall back to common label fields', () => {
  const name = (properties) =>
    geoFeatures({ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [0, 0] } })[0].name;
  assert.equal(name({ Name: 'Dock' }), 'Dock');
  assert.equal(name({ id: 7 }), '7');
  assert.equal(name({ Title: '', Site_Name: 'Ramp' }), 'Ramp');
  assert.equal(name({ other: 1 }), 'Feature 1');
});

test('file names suggest a layer category', () => {
  const guesses = {
    NWI_wetlands_clip: 'wetland',
    FEMA_NFHL_2024: 'flood',
    'Critical habitat final': 'habitat',
    'Ecology cleanup sites': 'cleanup',
    NRHP_points: 'historic',
    'BLM lands': 'federal',
    'Kimball Creek centerline': 'river',
    'County zoning': 'land',
    'survey pins': 'other',
  };
  for (const [file, kind] of Object.entries(guesses)) {
    assert.equal(guessCategory(file), kind, file);
    assert.ok(Object.hasOwn(categories, kind));
  }
});

const file = (name, data) => new File([data], name);
const placemark = (body, name = 'A') => `<Placemark><name>${name}</name>${body}</Placemark>`;
const spot = (text) => `<Point><coordinates>${text}</coordinates></Point>`;

test('one empty record does not stop a GeoJSON import', async () => {
  const good = {
    type: 'Feature',
    properties: {},
    geometry: { type: 'Point', coordinates: [-121.81, 47.53] },
  };
  for (const [type, coordinates] of [
    ['Point', []],
    ['LineString', []],
    ['Polygon', []],
    ['Polygon', [[]]],
    ['MultiPolygon', [[[]]]],
  ])
    assert.equal(
      geoFeatures({
        type: 'FeatureCollection',
        features: [{ type: 'Feature', properties: {}, geometry: { type, coordinates } }, good],
      }).length,
      1,
    );
  await assert.rejects(readLayer(file('Site.json', '{"version":1,"features":[{"id":1}]}')), /not GeoJSON/);
});

test('records without a location are counted and repeated imports are numbered', async () => {
  const well = {
    type: 'Feature',
    properties: { name: 'Well' },
    geometry: { type: 'Point', coordinates: [-121.81, 47.53] },
  };
  const blank = { type: 'Feature', properties: {}, geometry: null };
  const empty = { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [] } };
  const read = async (...features) => {
    const parsed = await readLayer(
      file('wells.geojson', JSON.stringify({ type: 'FeatureCollection', features })),
    );
    return referenceLayers(parsed, 'wells.geojson');
  };
  const { layers, warnings } = await read(well, blank, empty);
  assert.deepEqual(layers[0].limits, ['2 records without a location were skipped.']);
  assert.deepEqual(warnings, ['wells.geojson: 2 records without a location were skipped.']);
  assert.match(
    screeningTable({ layers, searchMeters: 0 }, { ringWgs84: [] }, [[]], [])[0].rows[1].join(),
    /No mapped match.*2 records without a location/,
  );
  assert.equal((await read(well)).layers[0].limits, undefined);

  const names = [];
  for (let i = 0; i < 3; i++) names.push(numbered(layers[0], names));
  assert.deepEqual(
    names.map((l) => l.name),
    ['wells', 'wells (2)', 'wells (3)'],
  );
  assert.equal(numbered({ ...layers[0], source: 'other.geojson' }, names).name, 'wells');

  // In a ZIP the count stays with its own shapefile.
  const zip = await shapefileZip(['wells', 'roads']);
  const parsed = await readLayer(zip);
  parsed.partLimits = { roads: ['1 record without a location was skipped.'] };
  const parts = referenceLayers(parsed, zip.name);
  assert.deepEqual(
    parts.layers.map((l) => l.limits),
    [undefined, ['1 record without a location was skipped.']],
  );
  assert.deepEqual(parts.warnings, ['county_data.zip: roads: 1 record without a location was skipped.']);
});

test('a CSV with a PK column is not taken for a ZIP file', async () => {
  const { features } = await readLayer(file('sites.csv', 'PK,latitude,longitude\n1,47.53,-121.81\n'));
  near(features[0].points[0], -121.81, 47.53);
});

test('XML files are read in the encoding they declare', async () => {
  const kml = `<?xml version="1.0" encoding="ISO-8859-1"?><kml><Document>${placemark(spot('-121.81,47.53'), 'Cañon')}</Document></kml>`;
  const { features } = await readLayer(file('a.kml', Buffer.from(kml, 'latin1')));
  assert.equal(features[0].name, 'Cañon');
  const utf8 = await readLayer(file('b.kml', kml.replace('ISO-8859-1', 'UTF-8')));
  assert.equal(utf8.features[0].name, 'Cañon');
});

test('damaged KML is reported and hidden folders hide their contents', () => {
  const kml = `<kml><Document>${placemark(spot('-121.81,47.53,0'))}${placemark(spot('-121.8,47.5'))}`;
  assert.match(parseKmlText(kml).warnings.join(), /damaged/);
  assert.deepEqual(parseKmlText(kml + '</Document></kml>').warnings, []);
  const hidden = parseKmlText(
    `<kml><Folder><name>F</name><visibility>0</visibility>${placemark('<visibility>1</visibility>' + spot('-121.81,47.53'))}</Folder></kml>`,
  );
  assert.equal(hidden.features[0].visible, false);
});

test('a stray space in KML coordinates does not move the place', () => {
  const read = (text) => parseKmlText(`<kml>${placemark(spot(text))}</kml>`).features[0]?.points;
  for (const text of ['-121.81, 47.53,0', '-121.81, 47.53', '-121.81 , 47.53,0', '-121.81,47.53,0'])
    near(read(text)[0], -121.81, 47.53);
  assert.equal(read('-121.81,47.53,0 -121.8,47.5,0').length, 2);
  assert.equal(read('-82.55 35.59, -82.54 35.60'), undefined);
});

test('rotated KML overlays turn counterclockwise and keep their shape', () => {
  const k = Math.cos((47.5 * Math.PI) / 180);
  const [half, w] = [0.01, 0.01 / k];
  const overlay = `<GroundOverlay><LatLonBox><north>${47.5 + half}</north><south>${47.5 - half}</south><east>${-121.8 + w}</east><west>${-121.8 - w}</west><rotation>45</rotation></LatLonBox></GroundOverlay>`;
  const ring = parseKmlText(`<kml>${overlay}</kml>`).features[0].polylines[0];
  // A square on the ground turned by 45 degrees points its corners along the axes.
  near(ring[0], -121.8, 47.5 - half * Math.SQRT2);
  near(ring[1], -121.8 + (half * Math.SQRT2) / k, 47.5);
});

test('shapefiles on the NAD27 datum are refused', async () => {
  const text = (s) => new TextEncoder().encode(s);
  for (const prj of ['GEOGCS["GCS_North_American_1927",DATUM["D_North_American_1927"]]', 'GEOGCS["NAD27"]']) {
    const zip = buildStoredZip([
      { name: 'old.shp', data: text('x') },
      { name: 'old.prj', data: text(prj) },
    ]);
    await assert.rejects(shapes(zip, parseZipDirectory(zip).entries), /NAD27/);
  }
});

test('empty GPX segments are skipped and damaged files are refused', () => {
  // Node has no DOMParser, so describe just the elements that gpxData reads.
  const el = (localName, attributes = {}, children = []) => {
    const node = { localName, children, textContent: '', getAttribute: (k) => attributes[k] ?? null };
    children.forEach((c) => (c.parentElement = node));
    node.getElementsByTagNameNS = (_, name) =>
      children.flatMap((c) => [...(c.localName === name ? [c] : []), ...c.getElementsByTagNameNS('*', name)]);
    node.getElementsByTagName = (name) => node.getElementsByTagNameNS('*', name);
    return node;
  };
  const at = (lat, lon) => el('trkpt', { lat, lon });
  const parse = (...children) => {
    const doc = el('#document', {}, [el('gpx', {}, children)]);
    doc.documentElement = doc.children[0];
    globalThis.DOMParser = class {
      parseFromString = () => doc;
    };
    try {
      return gpxData('<gpx/>').features;
    } finally {
      delete globalThis.DOMParser;
    }
  };
  const track = el('trk', {}, [el('trkseg'), el('trkseg', {}, [at('47.5', '-121.8'), at('47.6', '-121.8')])]);
  const features = parse(track, el('rte'));
  assert.equal(features.length, 1);
  assert.equal(features[0].geometry.coordinates.length, 2);
  assert.throws(() => parse(el('parsererror')), /damaged/);
});

// One ZIP with a small shapefile at each path. An empty one has only a header.
async function shapefileZip(paths) {
  const entries = [];
  for (const [i, path] of paths.entries()) {
    const x = -121.8 + i / 100;
    const { bytes } = generateShapefileZip({
      name: 'part',
      ringWgs84: [
        [x, 47.5],
        [x + 0.001, 47.5],
        [x + 0.001, 47.501],
      ],
    });
    for (const { fileName } of parseZipDirectory(bytes).entries) {
      const { bytes: data } = await readZipEntry(bytes, fileName);
      entries.push({ name: path + fileName.slice(fileName.lastIndexOf('.')), data });
    }
  }
  return new File([buildStoredZip(entries)], 'county_data.zip');
}

test('each shapefile in a ZIP becomes its own reference layer', async () => {
  const zip = await shapefileZip(['gis/nwi_wetlands', 'gis/cleanup_sites', 'gis/lots']);
  const parsed = await readLayer(zip);
  const { layers, warnings } = referenceLayers(parsed, zip.name);
  assert.deepEqual(
    layers.map((l) => [l.name, l.kind, l.features.length, l.source]),
    [
      ['nwi wetlands', 'wetland', 1, 'gis/nwi_wetlands.shp in county_data.zip'],
      ['cleanup sites', 'cleanup', 1, 'gis/cleanup_sites.shp in county_data.zip'],
      ['lots', 'other', 1, 'gis/lots.shp in county_data.zip'],
    ],
  );
  assert.deepEqual(warnings, []);
  assert.notDeepEqual(layers[0].features[0].polylines, layers[1].features[0].polylines);

  // One shapefile keeps the name of its ZIP, which people choose themselves.
  const one = await shapefileZip(['export']);
  assert.deepEqual(
    referenceLayers(await readLayer(one), one.name).layers.map((l) => [l.name, l.source]),
    [['county data', 'county_data.zip']],
  );
});

test('shapefiles that share a name or have no features are told apart', async () => {
  const zip = await shapefileZip(['north/parcels', 'south/parcels', 'roads']);
  const parsed = await readLayer(zip);
  parsed.features = parsed.features.filter((f) => f.folderId !== 'roads');
  const { layers, warnings } = referenceLayers(parsed, zip.name);
  assert.deepEqual(
    layers.map((l) => l.name),
    ['north · parcels', 'south · parcels'],
  );
  assert.deepEqual(warnings, ['county_data.zip: roads has no features.']);
  parsed.features = parsed.features.map((f) => ({ ...f, visible: false }));
  assert.throws(() => referenceLayers(parsed, zip.name), /No visible/);
});

const switchedPlace = (name, x, visibility = 1) =>
  `<Placemark><name>${name}</name><visibility>${visibility}</visibility><Polygon><outerBoundaryIs><LinearRing><coordinates>${x},47.5 ${x + 0.01},47.5 ${x + 0.01},47.51 ${x},47.51 ${x},47.5</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;

test('features switched off in a KML stay with the layer and are reported', async () => {
  const kml = `<kml><Document>${switchedPlace('Far', -120)}${switchedPlace('Off', -121.8, 0)}<Folder><name>Off folder</name><visibility>0</visibility>${switchedPlace('In folder', -121.8, 0)}</Folder></Document></kml>`;
  const { layers, warnings } = referenceLayers(await readLayer(new File([kml], 'agency.kml')), 'agency.kml');
  const [layer] = layers;
  assert.deepEqual(
    layer.features.map((f) => f.name),
    ['Far'],
  );
  assert.match(leftOut(layer), /^2 features switched off/);
  assert.match(warnings.join(), /^agency\.kml: 2 features/);

  const ring = [
    [-121.799, 47.501],
    [-121.798, 47.501],
    [-121.798, 47.502],
  ];
  const project = createProject({ layers });
  const result = { ringWgs84: ring };
  assert.match(summary(project, 0, result, [[]], [[]]), /switched off/);
  assert.match(JSON.stringify(screeningTable(project, result, [[]], [[]])), /switched off/);
  assert.match(screeningLog(project, result, [[]], [[]]), /switched off/);
  assert.equal(readProject(JSON.parse(JSON.stringify(project))).layers[0].omitted.length, 2);
  assert.throws(() => readProject({ ...project, layers: [{ ...layer, omitted: 'x' }] }), /switched-off/);

  assert.equal(screen(ring, [layer])[0].length, 0);
  includeOmitted(layer);
  assert.equal(screen(ring, [layer])[0].length, 2);
  assert.equal(leftOut(layer), '');
  assert.throws(
    () => referenceLayers({ features: [{ ...layer.features[0], visible: false }] }, 'a.kml'),
    /No visible.*Google Earth/,
  );
});

// A stand-in service that sends two records at a time, in a fixed order only when asked.
function pagedService(t, ids, change = (page) => page) {
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url) => {
    const q = new URL(url).searchParams;
    calls.push(q);
    const at = +(q.get('resultOffset') || 0);
    const list = q.get('orderByFields') ? ids : [...ids].reverse();
    const page = {
      type: 'FeatureCollection',
      features: list.slice(at, at + 2).map((id) => ({
        type: 'Feature',
        properties: { OBJECTID: id },
        geometry: { type: 'Point', coordinates: [id, 1] },
      })),
      ...(at + 2 < ids.length && { properties: { exceededTransferLimit: true } }),
    };
    return { ok: true, json: async () => change(page, at) };
  });
  return calls;
}

test('a public layer larger than one response is downloaded in pages', async (t) => {
  const calls = pagedService(t, [1, 2, 3, 4, 5]);
  const layer = await requestLayer('wetland', [[0, 0, 9, 9]]);
  assert.deepEqual(
    layer.features.map((f) => f.attributes.OBJECTID),
    [1, 2, 3, 4, 5],
  );
  assert.deepEqual(
    calls.map((q) => q.get('resultOffset')),
    // Each page repeats the last record of the one before.
    [null, '1', '2', '3'],
  );
  assert.ok(calls.every((q) => q.get('geometry') === '0,0,9,9'));
});

test('a download that repeats records, stops early or gets no answer adds nothing', async (t) => {
  const boxes = [[0, 0, 9, 9]];
  const same = {
    type: 'Feature',
    properties: { OBJECTID: 1 },
    geometry: { type: 'Point', coordinates: [1, 1] },
  };
  pagedService(t, [1, 2, 3, 4, 5], (page) => ({ ...page, features: [same, same] }));
  await assert.rejects(requestLayer('wetland', boxes), /changed during/);
  pagedService(t, [1, 2, 3, 4, 5], (page, at) => (at ? { ...page, features: [] } : page));
  await assert.rejects(requestLayer('wetland', boxes), /changed during/);
  pagedService(
    t,
    Array.from({ length: 99 }, (_, i) => i + 1),
  );
  await assert.rejects(requestLayer('wetland', boxes), /more than 21 records/);
  pagedService(t, [1, 2, 3], (page, at) => (at ? { error: { message: 'Service busy' } } : page));
  await assert.rejects(requestLayer('wetland', boxes), /Service busy/);
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch');
  });
  await assert.rejects(requestLayer('wetland', boxes), /did not respond/);
});
