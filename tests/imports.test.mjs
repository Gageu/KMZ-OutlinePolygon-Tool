import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCoordinates, csvData } from '../src/gis.js';
import { geoFeatures } from '../src/layers.js';
import { guessCategory, categories } from '../src/catalog.js';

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
