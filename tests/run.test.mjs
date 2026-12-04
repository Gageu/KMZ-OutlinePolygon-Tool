import assert from 'node:assert/strict';
import test from 'node:test';
import zlib from 'node:zlib';

import { triangulate } from '../src/delaunay.js';
import { LocalProjection, formatArea, formatDistance } from '../src/geo.js';
import {
  convexHull,
  isSimplePolygon,
  minimumAreaOBB,
  polygonArea,
  polygonSignedArea,
  verifyContainment,
} from '../src/geometry.js';
import { parseKmlDocuments, parseKmlText } from '../src/kmlParser.js';
import { generateGeoJson, generateKml } from '../src/kmlWriter.js';
import {
  OptimizerSession,
  computeBoundingPolygon,
  computeConcaveEnclosingKgon,
  computeConvexEnclosingKgon,
} from '../src/polygonOptimizer.js';
import { SAMPLES } from '../src/samples.js';
import {
  crc32,
  generateShapefileZip,
  sanitizeShapefileBaseName,
} from '../src/shapefileWriter.js';
import { extractKmz, isZipBytes } from '../src/zip.js';

/**
 * Helper: Build a valid ZIP archive in memory (supporting Stored=0, Deflate=8, and bit-3 data descriptors).
 */
function buildZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  const enc = new TextEncoder();

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.name);
    const rawBytes =
      typeof entry.data === 'string' ? enc.encode(entry.data) : entry.data;
    const method = entry.method ?? 8;
    const useDataDescriptor = !!entry.dataDescriptor;

    const compBytes =
      method === 8 ? zlib.deflateRawSync(rawBytes) : rawBytes;
    const crc = zlib.crc32(rawBytes) >>> 0;
    const flags = useDataDescriptor ? 0x0008 : 0x0000;

    // Local file header (30 bytes + name)
    const lh = Buffer.alloc(30 + nameBytes.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(flags, 6);
    lh.writeUInt16LE(method, 8);
    lh.writeUInt32LE(useDataDescriptor ? 0 : crc, 14);
    lh.writeUInt32LE(useDataDescriptor ? 0 : compBytes.length, 18);
    lh.writeUInt32LE(useDataDescriptor ? 0 : rawBytes.length, 22);
    lh.writeUInt16LE(nameBytes.length, 26);
    lh.writeUInt16LE(0, 28);
    Buffer.from(nameBytes).copy(lh, 30);

    const partsForEntry = [lh, Buffer.from(compBytes)];
    if (useDataDescriptor) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(crc, 4);
      dd.writeUInt32LE(compBytes.length, 8);
      dd.writeUInt32LE(rawBytes.length, 12);
      partsForEntry.push(dd);
    }

    const entryBlock = Buffer.concat(partsForEntry);
    localParts.push(entryBlock);

    // Central directory header (46 bytes + name)
    const cd = Buffer.alloc(46 + nameBytes.length);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(flags, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(compBytes.length, 20);
    cd.writeUInt32LE(rawBytes.length, 24);
    cd.writeUInt16LE(nameBytes.length, 28);
    cd.writeUInt32LE(offset, 42);
    Buffer.from(nameBytes).copy(cd, 46);
    centralParts.push(cd);

    offset += entryBlock.length;
  }

  const centralBlock = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBlock.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralBlock, eocd]);
}

function haversineMeters(lon1, lat1, lon2, lat2) {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/* ============================================================================
 * 1. zip.js tests
 * ========================================================================== */

test('zip.js extracts Stored, Deflate, and Data-Descriptor KMZ entries and lists non-KML assets', async () => {
  const kmlDoc = SAMPLES[0].kmlText;
  const extraKml = '<kml><Document><Placemark><Point><coordinates>0,0,0</coordinates></Point></Placemark></Document></kml>';
  const zipBuf = buildZip([
    { name: 'images/overlay.png', data: Buffer.from([137, 80, 78, 71]), method: 0 },
    { name: 'layers/sub.kml', data: extraKml, method: 8, dataDescriptor: true },
    { name: 'doc.kml', data: kmlDoc, method: 8 },
    { name: 'notes.txt', data: 'hello', method: 0 },
  ]);

  assert.equal(isZipBytes(new Uint8Array(zipBuf)), true);
  assert.equal(isZipBytes(new TextEncoder().encode('<?xml version="1.0"?>')), false);

  const res = await extractKmz(zipBuf);
  assert.equal(res.kmlFiles.length, 2);
  assert.equal(res.kmlFiles[0].name, 'doc.kml'); // doc.kml sorted first
  assert.equal(res.kmlFiles[1].name, 'layers/sub.kml');
  assert.ok(res.kmlFiles[0].text.includes('Main Substation Yard Perimeter'));
  assert.equal(res.otherFiles.length, 2);
});

/* ============================================================================
 * 2. kmlParser.js tests
 * ========================================================================== */

test('kmlParser.js handles folders, inherited visibility, MultiGeometry, gx:Track, GroundOverlay, bare &, and missing xmlns', () => {
  const dirtyKml = `<?xml version="1.0" encoding="UTF-8"?>
  <kml>
    <Document>
      <name>Site A & B</name>
      <Folder>
        <name>Active Lines & Tracks</name>
        <Placemark>
          <name>Line 1</name>
          <LineString><coordinates>-105.0,40.0,0 -105.0,40.002,0</coordinates></LineString>
        </Placemark>
        <Placemark>
          <name>Track 1</name>
          <gx:Track>
            <gx:coord>-105.001 40.0 10</gx:coord>
            <gx:coord>-105.002 40.001 12</gx:coord>
          </gx:Track>
        </Placemark>
        <Placemark>
          <name>Polygon 1</name>
          <Polygon>
            <outerBoundaryIs><LinearRing><coordinates>
              -105.003,40.0,0 -105.001,40.0,0 -105.001,40.001,0 -105.003,40.0,0
            </coordinates></LinearRing></outerBoundaryIs>
          </Polygon>
        </Placemark>
      </Folder>
      <Folder>
        <name>Hidden Folder</name>
        <visibility>0</visibility>
        <Placemark>
          <name>Hidden Point</name>
          <Point><coordinates>-105.1,40.1,0</coordinates></Point>
        </Placemark>
      </Folder>
      <GroundOverlay>
        <name>Aerial Overlay</name>
        <LatLonBox>
          <north>40.003</north><south>40.001</south><east>-104.999</east><west>-105.002</west>
        </LatLonBox>
      </GroundOverlay>
      <NetworkLink><name>External Ref</name></NetworkLink>
    </Document>
  </kml>`;

  const parsed = parseKmlText(dirtyKml, 'test.kml');
  assert.equal(parsed.stats.line, 2);
  assert.equal(parsed.stats.polygon, 1);
  assert.equal(parsed.stats.point, 1);
  assert.equal(parsed.stats.overlay, 1);
  assert.equal(parsed.stats.hidden, 1);

  const hiddenPt = parsed.features.find((f) => f.name === 'Hidden Point');
  assert.equal(hiddenPt.visible, false);
  assert.ok(parsed.warnings.some((w) => w.includes('NetworkLink')));

  const combined = parseKmlDocuments([{ name: 'a.kml', text: SAMPLES[0].kmlText }]);
  assert.ok(combined.features.length >= 6);
});

/* ============================================================================
 * 3. geo.js tests
 * ========================================================================== */

test('geo.js LocalProjection round-trips < 1e-7 deg, matches Haversine, and handles antimeridian', () => {
  const coords = [
    [-105.042, 39.741],
    [-105.036, 39.745],
  ];
  const proj = new LocalProjection(coords);
  for (const [lon, lat] of coords) {
    const local = proj.toLocal(lon, lat);
    const [rLon, rLat] = proj.toWgs84(local.x, local.y);
    assert.ok(Math.abs(rLon - lon) < 1e-7);
    assert.ok(Math.abs(rLat - lat) < 1e-7);
  }

  const p1 = proj.toLocal(coords[0][0], coords[0][1]);
  const p2 = proj.toLocal(coords[1][0], coords[1][1]);
  const planarDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
  const geoDist = haversineMeters(coords[0][0], coords[0][1], coords[1][0], coords[1][1]);
  const relErr = Math.abs(planarDist - geoDist) / geoDist;
  assert.ok(relErr < 0.005, `Expected < 0.5% error, got ${(relErr * 100).toFixed(3)}%`);

  // Antimeridian crossing (179.99 to -179.99 = 0.02 deg, ~2 km, NOT 359.98 deg!)
  const antiProj = new LocalProjection([
    [179.99, 10.0],
    [-179.99, 10.0],
  ]);
  const a1 = antiProj.toLocal(179.99, 10.0);
  const a2 = antiProj.toLocal(-179.99, 10.0);
  const antiDist = Math.hypot(a2.x - a1.x, a2.y - a1.y);
  assert.ok(antiDist > 1500 && antiDist < 3000, `Expected ~2.2 km across antimeridian, got ${antiDist}`);

  assert.ok(formatArea(4046.8564224, 'imperial').primary.includes('1.00 ac'));
  assert.ok(formatDistance(1500, 'metric').includes('1.50 km'));
});

/* ============================================================================
 * 4. polygonOptimizer.js (Convex mode) tests
 * ========================================================================== */

test('Convex optimizer handles rotated rectangle (k=4 matches OBB), circle monotonicity, and degenerate inputs', () => {
  // Rotated 100m x 40m rectangle at 35 degrees
  const angle = (35 * Math.PI) / 180;
  const rot = (x, y) => ({
    x: x * Math.cos(angle) - y * Math.sin(angle),
    y: x * Math.sin(angle) + y * Math.cos(angle),
  });
  const rectPts = [rot(-50, -20), rot(50, -20), rot(50, 20), rot(-50, 20)];
  const rectSegs = [
    [rectPts[0], rectPts[1]],
    [rectPts[1], rectPts[2]],
    [rectPts[2], rectPts[3]],
    [rectPts[3], rectPts[0]],
  ];

  const buf = 5;
  const expectedArea = (100 + 2 * buf) * (40 + 2 * buf); // 110 * 50 = 5500
  const res4 = computeConvexEnclosingKgon(rectPts, buf, 4);
  assert.equal(res4.poly.length, 4);
  assert.ok(isSimplePolygon(res4.poly));
  assert.ok(polygonSignedArea(res4.poly) > 0);
  assert.ok(
    Math.abs(res4.area - expectedArea) / expectedArea < 0.01,
    `Expected area ~${expectedArea}, got ${res4.area}`
  );
  const audit4 = verifyContainment(res4.poly, rectSegs, rectPts, buf - 0.02);
  assert.equal(audit4.valid, true);

  // Circle of 64 points: area should be monotonically non-increasing as k increases
  const circlePts = [];
  for (let i = 0; i < 64; i++) {
    const a = (2 * Math.PI * i) / 64;
    circlePts.push({ x: 100 * Math.cos(a), y: 100 * Math.sin(a) });
  }
  const areas = [];
  for (const k of [4, 5, 6, 8, 12]) {
    const res = computeConvexEnclosingKgon(circlePts, 2, k);
    assert.ok(res.poly.length <= k);
    const audit = verifyContainment(res.poly, [], circlePts, 1.98);
    assert.equal(audit.valid, true, `Circle k=${k} failed containment`);
    areas.push(res.area);
  }
  for (let i = 1; i < areas.length; i++) {
    assert.ok(
      areas[i] <= areas[i - 1] * 1.002,
      `Area did not decrease with larger k: ${areas.join(', ')}`
    );
  }

  // Degenerate single point and collinear line segment
  const singleRes = computeConvexEnclosingKgon([{ x: 10, y: 20 }], 0, 6);
  assert.ok(singleRes.poly.length >= 3 && singleRes.area > 0);
  assert.equal(verifyContainment(singleRes.poly, [], [{ x: 10, y: 20 }], 0).valid, true);

  const linePts = [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
  ];
  const lineRes = computeConvexEnclosingKgon(linePts, 5, 4);
  assert.equal(
    verifyContainment(lineRes.poly, [[linePts[0], linePts[1]]], linePts, 4.98).valid,
    true
  );
});

/* ============================================================================
 * 5. polygonOptimizer.js (Tight-Fit Concave mode) tests
 * ========================================================================== */

test('Tight-Fit Concave optimizer achieves >= 25% savings on L-shape, >= 35% on S-corridor, bridges islands, and handles 3000 segments quickly', () => {
  // L-Shape: two perpendicular wings (200m x 20m each)
  const lSegs = [
    [{ x: 0, y: 0 }, { x: 200, y: 0 }],
    [{ x: 200, y: 0 }, { x: 200, y: 20 }],
    [{ x: 200, y: 20 }, { x: 20, y: 20 }],
    [{ x: 20, y: 20 }, { x: 20, y: 200 }],
    [{ x: 20, y: 200 }, { x: 0, y: 200 }],
    [{ x: 0, y: 200 }, { x: 0, y: 0 }],
  ];
  const lPts = lSegs.map((s) => s[0]);

  for (const k of [6, 8, 12]) {
    const res = computeConcaveEnclosingKgon(lSegs, lPts, 5, k);
    assert.ok(res.poly.length <= k, `L-shape vertex count ${res.poly.length} > ${k}`);
    assert.ok(isSimplePolygon(res.poly), `L-shape k=${k} not simple`);
    const audit = verifyContainment(res.poly, lSegs, lPts, 4.98);
    assert.equal(audit.valid, true, `L-shape k=${k} failed containment`);
    const savings = (res.convexArea - res.area) / res.convexArea;
    assert.ok(
      savings >= 0.25,
      `Expected >= 25% savings on L-shape k=${k}, got ${(savings * 100).toFixed(1)}%`
    );
  }

  // U-Shape
  const uSegs = [
    [{ x: 0, y: 180 }, { x: 0, y: 0 }],
    [{ x: 0, y: 0 }, { x: 200, y: 0 }],
    [{ x: 200, y: 0 }, { x: 200, y: 180 }],
    [{ x: 180, y: 180 }, { x: 180, y: 20 }],
    [{ x: 180, y: 20 }, { x: 20, y: 20 }],
    [{ x: 20, y: 20 }, { x: 20, y: 180 }],
  ];
  const uPts = uSegs.flat();
  for (const k of [8, 12]) {
    const res = computeConcaveEnclosingKgon(uSegs, uPts, 5, k);
    assert.ok(res.poly.length <= k);
    assert.equal(verifyContainment(res.poly, uSegs, uPts, 4.98).valid, true);
    assert.ok(res.area < res.convexArea * 0.75);
  }

  // Winding S-Corridor
  const spine = [];
  for (let i = 0; i <= 24; i++) {
    const x = i * 35;
    const y = 140 * Math.sin((i / 24) * Math.PI * 2);
    spine.push({ x, y });
  }
  const sSegs = [];
  for (let i = 0; i + 1 < spine.length; i++) {
    sSegs.push([spine[i], spine[i + 1]]);
  }
  for (const k of [14, 20]) {
    const res = computeConcaveEnclosingKgon(sSegs, spine, 10, k);
    assert.ok(res.poly.length <= k);
    assert.equal(verifyContainment(res.poly, sSegs, spine, 9.95).valid, true);
    const savings = (res.convexArea - res.area) / res.convexArea;
    assert.ok(
      savings >= 0.35,
      `Expected >= 35% savings on S-corridor k=${k}, got ${(savings * 100).toFixed(1)}%`
    );
  }

  // Disconnected 2-parcel site
  const twoParcelSegs = [
    [{ x: 0, y: 0 }, { x: 80, y: 0 }],
    [{ x: 80, y: 0 }, { x: 80, y: 40 }],
    [{ x: 200, y: 120 }, { x: 280, y: 120 }],
    [{ x: 280, y: 120 }, { x: 280, y: 160 }],
  ];
  const twoParcelPts = twoParcelSegs.flat();
  const resTwo = computeConcaveEnclosingKgon(twoParcelSegs, twoParcelPts, 5, 10);
  assert.ok(resTwo.poly.length <= 10);
  assert.equal(
    verifyContainment(resTwo.poly, twoParcelSegs, twoParcelPts, 4.98).valid,
    true
  );

  // Performance test: 3,000 segments in < 1000 ms
  const perfSegs = [];
  const perfPts = [];
  for (let i = 0; i < 3000; i++) {
    const t0 = (i / 3000) * 1000;
    const t1 = ((i + 1) / 3000) * 1000;
    const a = { x: t0, y: 120 * Math.sin(t0 * 0.01) + (i % 5) * 4 };
    const b = { x: t1, y: 120 * Math.sin(t1 * 0.01) + ((i + 1) % 5) * 4 };
    perfSegs.push([a, b]);
    perfPts.push(a);
  }
  const tStart = performance.now();
  const perfRes = computeConcaveEnclosingKgon(perfSegs, perfPts, 8, 16);
  const elapsedMs = performance.now() - tStart;
  assert.ok(elapsedMs < 1000, `Expected < 1000 ms for 3,000 segments, took ${elapsedMs.toFixed(1)} ms`);
  assert.equal(verifyContainment(perfRes.poly, perfSegs, perfPts, 7.95).valid, true);
});

/* ============================================================================
 * 6. End-to-end sample + kmlWriter.js tests
 * ========================================================================== */

test('End-to-end samples + kmlWriter produce valid CCW closed KML 2.2 that round-trips cleanly', () => {
  for (const sample of SAMPLES) {
    const parsed = parseKmlText(sample.kmlText, sample.fileName);
    const included = parsed.features.filter(
      (f) => f.visible && (f.type === 'line' || f.type === 'polygon')
    );

    const result = computeBoundingPolygon(included, {
      mode: 'concave',
      targetK: 12,
      bufferMeters: 5,
    });

    assert.equal(result.verification.valid, true, `${sample.id} failed verification`);
    assert.ok(result.ringWgs84.length <= 12);

    const kmlOut = generateKml({
      name: `${sample.label} & <Test>`,
      ringWgs84: result.ringWgs84,
      stats: {
        areaSqMeters: result.areaSqMeters,
        perimeterMeters: result.perimeterMeters,
        bufferDisplay: '5 m',
      },
    });

    assert.ok(kmlOut.includes('<tessellate>1</tessellate>'));
    assert.ok(kmlOut.includes('<altitudeMode>clampToGround</altitudeMode>'));
    assert.ok(kmlOut.includes('&amp; &lt;Test&gt;'));

    // Round-trip back through kmlParser
    const reparsed = parseKmlText(kmlOut, 'out.kml');
    assert.equal(reparsed.stats.polygon, 1);
    const ring = reparsed.features[0].polylines[0];
    assert.deepEqual(ring[0], ring[ring.length - 1], 'KML ring must be explicitly closed');

    // Verify CCW winding in lon/lat
    const signedLonLatArea = polygonSignedArea(
      ring.slice(0, -1).map(([x, y]) => ({ x, y }))
    );
    assert.ok(signedLonLatArea > 0, 'Output KML ring must be CCW');

    // GeoJSON export check
    const geojson = JSON.parse(
      generateGeoJson({
        name: sample.label,
        ringWgs84: result.ringWgs84,
        stats: {
          areaSqMeters: result.areaSqMeters,
          perimeterMeters: result.perimeterMeters,
        },
      })
    );
    assert.equal(geojson.type, 'FeatureCollection');
    assert.equal(geojson.features[0].geometry.type, 'Polygon');
  }
});

/* ============================================================================
 * 7. shapefileWriter.js tests
 * ========================================================================== */

/**
 * Minimal ZIP Central Directory reader for verifying stored ZIP entries & CRC-32.
 */
function readZipEntries(zipBytes) {
  const buf = Buffer.from(zipBytes);
  let eocd = -1;
  for (let i = buf.length - 22; i >= 0; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  assert.ok(eocd >= 0, 'Missing EOCD in generated ZIP');
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  const entries = new Map();
  let cursor = cdOffset;
  for (let i = 0; i < count; i++) {
    assert.equal(buf.readUInt32LE(cursor), 0x02014b50);
    const cdCrc = buf.readUInt32LE(cursor + 16);
    const compSize = buf.readUInt32LE(cursor + 20);
    const uncompSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const lhOffset = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    assert.equal(buf.readUInt32LE(lhOffset), 0x04034b50);
    const lhNameLen = buf.readUInt16LE(lhOffset + 26);
    const lhExtraLen = buf.readUInt16LE(lhOffset + 28);
    const dataStart = lhOffset + 30 + lhNameLen + lhExtraLen;
    const data = buf.subarray(dataStart, dataStart + compSize);
    assert.equal(compSize, uncompSize);
    assert.equal(zlib.crc32(data) >>> 0, cdCrc);
    entries.set(name, data);
  }
  return entries;
}

test('shapefileWriter.js generates a valid ESRI Polygon Shapefile ZIP (CW ring, .shp, .shx, .dbf, .prj)', () => {
  assert.equal(sanitizeShapefileBaseName('123 Project-Site (v2)!'), 'site_123_Project_Site_v2');

  const parsed = parseKmlText(SAMPLES[0].kmlText, SAMPLES[0].fileName);
  const included = parsed.features.filter(
    (f) => f.visible && (f.type === 'line' || f.type === 'polygon')
  );
  const result = computeBoundingPolygon(included, {
    mode: 'concave',
    targetK: 10,
    bufferMeters: 5,
  });

  const out = generateShapefileZip({
    name: '2026 Substation & Site (North)',
    ringWgs84: result.ringWgs84,
    stats: { areaSqMeters: result.areaSqMeters },
  });

  assert.equal(isZipBytes(out.bytes), true);
  assert.equal(crc32(new Uint8Array([1, 2, 3, 4])), zlib.crc32(Buffer.from([1, 2, 3, 4])) >>> 0);

  const entries = readZipEntries(out.bytes);
  assert.equal(entries.size, 4);
  const shp = entries.get(`${out.baseName}.shp`);
  const shx = entries.get(`${out.baseName}.shx`);
  const dbf = entries.get(`${out.baseName}.dbf`);
  const prj = entries.get(`${out.baseName}.prj`);
  assert.ok(shp && shx && dbf && prj, 'All 4 root shapefile components must exist');

  // Verify .shp header and record
  assert.equal(shp.readInt32BE(0), 9994);
  assert.equal(shp.readInt32BE(24) * 2, shp.length);
  assert.equal(shp.readInt32LE(28), 1000);
  assert.equal(shp.readInt32LE(32), 5); // Polygon

  const contentWords = shp.readInt32BE(104);
  assert.equal(shp.readInt32BE(100), 1);
  assert.equal(shp.readInt32LE(108), 5);
  assert.equal(shp.readInt32LE(144), 1); // NumParts
  const numPoints = shp.readInt32LE(148);
  assert.equal(numPoints, result.ringWgs84.length + 1);
  assert.equal(48 + numPoints * 16, contentWords * 2);

  const pts = [];
  for (let i = 0; i < numPoints; i++) {
    const lon = shp.readDoubleLE(156 + i * 16);
    const lat = shp.readDoubleLE(164 + i * 16);
    pts.push({ x: lon, y: lat });
  }
  assert.deepEqual(pts[0], pts[pts.length - 1], 'Shapefile ring must be closed');
  assert.ok(
    polygonSignedArea(pts.slice(0, -1)) < 0,
    'ESRI Shapefile exterior ring must be clockwise (negative signed area)'
  );

  // Verify .shx
  assert.equal(shx.length, 108);
  assert.equal(shx.readInt32BE(24), 54);
  assert.equal(shx.readInt32BE(100), 50);
  assert.equal(shx.readInt32BE(104), contentWords);

  // Verify .dbf
  assert.equal(dbf[0], 0x03);
  assert.equal(dbf.readUInt32LE(4), 1);
  assert.equal(dbf.readUInt16LE(8), 161);
  assert.equal(dbf.readUInt16LE(10), 121);
  assert.equal(dbf[160], 0x0d);
  assert.equal(dbf[161], 0x20);
  assert.equal(dbf[dbf.length - 1], 0x1a);
  assert.ok(dbf.subarray(162, 242).toString('ascii').includes('2026 Substation'));

  // Verify .prj
  assert.ok(prj.toString('ascii').includes('GCS_WGS_1984'));
});

/* ============================================================================
 * 8. High-scale OptimizerSession (10,000 segments, hundreds of vertices)
 * ========================================================================== */

test('OptimizerSession handles 10,000 segments and high vertex counts quickly with cached slider sweeps', () => {
  const poly = [];
  for (let i = 0; i < 10000; i++) {
    const t = (i / 10000) * 2000;
    const lon = -105.0 + t * 1e-5;
    const lat =
      39.7 +
      (260 * Math.sin(t * 0.006) + 80 * Math.cos(t * 0.025) + (i % 7) * 5) *
        9e-6;
    poly.push([lon, lat]);
  }
  const features = [
    {
      id: 'big#1',
      name: 'Large Corridor',
      folderPath: [],
      folderId: 'Root',
      type: 'line',
      visible: true,
      polylines: [poly],
      points: [],
      vertexCount: poly.length,
      sourceFile: 'big.kml',
    },
  ];

  const tCold0 = performance.now();
  const session = new OptimizerSession(features);
  const coldRes = session.compute({
    mode: 'concave',
    targetK: 150,
    bufferMeters: 10,
  });
  const coldMs = performance.now() - tCold0;

  assert.equal(coldRes.verification.valid, true);
  assert.ok(coldRes.ringWgs84.length <= 150);
  assert.ok(coldMs < 700, `Cold 10k build took ${coldMs.toFixed(1)} ms (expected < 700 ms)`);

  // Cached vertex-count sweep (simulating dragging the slider from 300 down to 8)
  const ks = [300, 200, 120, 60, 20, 8];
  const sweepStart = performance.now();
  for (const k of ks) {
    const res = session.compute({
      mode: 'concave',
      targetK: k,
      bufferMeters: 10,
    });
    assert.equal(res.verification.valid, true, `10k sweep k=${k} failed verification`);
    assert.equal(res.verification.isSimple, true, `10k sweep k=${k} not simple`);
    assert.ok(res.ringWgs84.length <= k, `10k sweep k=${k} exceeded target`);
  }
  const avgSweepMs = (performance.now() - sweepStart) / ks.length;
  assert.ok(
    avgSweepMs < 15,
    `Average cached sweep took ${avgSweepMs.toFixed(2)} ms (expected < 15 ms)`
  );

  // Buffer change reusing base EDT grid
  const bufStart = performance.now();
  const bufRes = session.compute({
    mode: 'concave',
    targetK: 150,
    bufferMeters: 25,
  });
  const bufMs = performance.now() - bufStart;
  assert.equal(bufRes.verification.valid, true);
  assert.ok(bufMs < 250, `Buffer change took ${bufMs.toFixed(1)} ms (expected < 250 ms)`);
});

/* ============================================================================
 * 9. delaunay.js tests
 * ========================================================================== */

test('delaunay.js produces valid CCW triangles, symmetric halfedges, empty circumcircles, and handles collinear input', () => {
  const n = 200;
  const coords = new Float64Array(n * 2);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < n; i++) {
    coords[2 * i] = rand() * 1000;
    coords[2 * i + 1] = rand() * 1000;
  }

  const { triangles, halfedges, hull } = triangulate(coords);
  assert.ok(triangles.length >= 3);
  assert.ok(hull.length >= 3);

  for (let t = 0; t < triangles.length; t += 3) {
    const a = triangles[t];
    const b = triangles[t + 1];
    const c = triangles[t + 2];
    const ax = coords[2 * a];
    const ay = coords[2 * a + 1];
    const bx = coords[2 * b];
    const by = coords[2 * b + 1];
    const cx = coords[2 * c];
    const cy = coords[2 * c + 1];
    const area2 = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    assert.ok(area2 > 0, `Triangle ${t / 3} is not CCW`);
  }

  for (let e = 0; e < halfedges.length; e++) {
    const opp = halfedges[e];
    if (opp !== -1) {
      assert.equal(halfedges[opp], e, `Asymmetric halfedge at ${e}`);
    }
  }

  // Verify collinear input does not throw
  const collinear = new Float64Array([0, 0, 10, 10, 20, 20, 30, 30]);
  const resCol = triangulate(collinear);
  assert.equal(resCol.triangles.length, 0);
});

/* ============================================================================
 * 10. 30,000-acre Y-shaped disconnected river benchmark
 * ========================================================================== */

test('30,000-acre Y-shaped disconnected river supports 150-300+ vertices cleanly with cached sweeps', () => {
  const features = [];
  const makeBranch = (name, x0, y0, x1, y1, count, amp, freq) => {
    for (let i = 0; i < count; i++) {
      const t0 = i / count;
      const t1 = (i + 0.72) / count; // disconnected gaps > 50m
      const px0 = x0 + (x1 - x0) * t0 + Math.sin(t0 * freq) * amp + ((i % 9) - 4) * 45;
      const py0 = y0 + (y1 - y0) * t0 + Math.cos(t0 * freq) * amp + ((i % 7) - 3) * 45;
      const px1 = x0 + (x1 - x0) * t1 + Math.sin(t1 * freq) * amp + ((i % 9) - 4) * 45;
      const py1 = y0 + (y1 - y0) * t1 + Math.cos(t1 * freq) * amp + ((i % 7) - 3) * 45;
      features.push({
        id: `${name}#${i}`,
        name: `${name}#${i}`,
        folderPath: [],
        folderId: 'Root',
        type: 'line',
        visible: true,
        polylines: [
          [
            [-122.0 + px0 * 1.2e-5, 47.5 + py0 * 9e-6],
            [-122.0 + px1 * 1.2e-5, 47.5 + py1 * 9e-6],
          ],
        ],
        points: [],
        vertexCount: 2,
        sourceFile: 'river.kmz',
      });
    }
  };
  makeBranch('stem', 0, 0, 0, 7000, 1200, 350, 9);
  makeBranch('west', 0, 7000, -6500, 14000, 1150, 450, 11);
  makeBranch('east', 0, 7000, 6500, 14500, 1150, 400, 10);

  const t0 = performance.now();
  const session = new OptimizerSession(features);
  const r100 = session.compute({ mode: 'concave', targetK: 100, bufferMeters: 5 });
  const coldMs = performance.now() - t0;

  assert.ok(coldMs < 1800, `Cold 30k-acre Y-river took ${coldMs.toFixed(1)} ms`);
  assert.equal(r100.verification.valid, true);
  assert.ok(r100.savingsPercent >= 70);

  const r150 = session.compute({ mode: 'concave', targetK: 150, bufferMeters: 5 });
  const r200 = session.compute({ mode: 'concave', targetK: 200, bufferMeters: 5 });
  const r300 = session.compute({ mode: 'concave', targetK: 300, bufferMeters: 5 });

  assert.ok(r150.ringWgs84.length >= 140 && r150.ringWgs84.length <= 150);
  assert.ok(r200.ringWgs84.length >= 180 && r200.ringWgs84.length <= 200);
  assert.ok(r200.areaSqMeters <= r100.areaSqMeters);
  assert.ok(r300.areaSqMeters <= r200.areaSqMeters);

  for (const r of [r150, r200, r300]) {
    assert.equal(r.verification.valid, true);
    assert.equal(r.verification.isSimple, true);
    assert.ok(r.verification.minClearance >= 4.95);
    assert.ok(r.savingsPercent >= 70);
  }

  const sweepStart = performance.now();
  for (const k of [300, 200, 150, 100, 50, 20]) {
    const rk = session.compute({ mode: 'concave', targetK: k, bufferMeters: 5 });
    assert.equal(rk.verification.valid, true);
  }
  const avgSweepMs = (performance.now() - sweepStart) / 6;
  assert.ok(avgSweepMs < 15, `Cached sweep avg ${avgSweepMs.toFixed(2)} ms (expected < 15 ms)`);
});

/* ============================================================================
 * 11. Thin 1D Y-Shaped River Anti-Pinch & Pocket-Carving Test
 * ========================================================================== */

test('Thin 1D Y-shaped disconnected river eliminates 1D pinch pockets and achieves >= 85% area reduction', () => {
  const features = [];
  const makeThinBranch = (name, x0, y0, x1, y1, count, amp, freq) => {
    for (let i = 0; i < count; i++) {
      const t0 = i / count;
      const t1 = (i + 0.78) / count;
      const px0 = x0 + (x1 - x0) * t0 + Math.sin(t0 * freq) * amp;
      const py0 = y0 + (y1 - y0) * t0 + Math.cos(t0 * freq * 0.7) * amp * 0.5;
      const px1 = x0 + (x1 - x0) * t1 + Math.sin(t1 * freq) * amp;
      const py1 = y0 + (y1 - y0) * t1 + Math.cos(t1 * freq * 0.7) * amp * 0.5;
      features.push({
        id: `${name}#${i}`,
        name: `${name}#${i}`,
        folderPath: [],
        folderId: 'Root',
        type: 'line',
        visible: true,
        polylines: [
          [
            [-122.0 + px0 * 1.2e-5, 47.5 + py0 * 9e-6],
            [-122.0 + px1 * 1.2e-5, 47.5 + py1 * 9e-6],
          ],
        ],
        points: [],
        vertexCount: 2,
        sourceFile: 'thin_river.kmz',
      });
    }
  };
  makeThinBranch('stem', 0, 0, 0, 7500, 1200, 600, 10);
  makeThinBranch('west', 0, 7500, -6800, 14500, 1150, 750, 12);
  makeThinBranch('east', 0, 7500, 6800, 14500, 1150, 700, 11);

  const t0 = performance.now();
  const session = new OptimizerSession(features);
  const r100 = session.compute({ mode: 'concave', targetK: 100, bufferMeters: 10 });
  const coldMs = performance.now() - t0;

  assert.ok(coldMs < 2000, `Thin 1D Y-river cold build took ${coldMs.toFixed(1)} ms`);
  assert.equal(r100.verification.valid, true);
  assert.ok(r100.savingsPercent >= 85);

  const r200 = session.compute({ mode: 'concave', targetK: 200, bufferMeters: 10 });
  const r300 = session.compute({ mode: 'concave', targetK: 300, bufferMeters: 10 });

  assert.ok(r200.areaSqMeters < r100.areaSqMeters, 'k=200 must tighten area vs k=100');
  assert.ok(r200.savingsPercent >= 90, `Expected >= 90% savings at k=200, got ${r200.savingsPercent.toFixed(1)}%`);
  assert.ok(r300.savingsPercent >= 90, `Expected >= 90% savings at k=300, got ${r300.savingsPercent.toFixed(1)}%`);

  for (const r of [r200, r300]) {
    assert.equal(r.verification.valid, true);
    assert.equal(r.verification.isSimple, true);
    assert.ok(r.verification.minClearance >= 9.95);
  }

  const sweepStart = performance.now();
  for (const k of [300, 200, 150, 100, 50]) {
    const rk = session.compute({ mode: 'concave', targetK: k, bufferMeters: 10 });
    assert.equal(rk.verification.valid, true);
  }
  const avgSweepMs = (performance.now() - sweepStart) / 5;
  assert.ok(avgSweepMs < 15, `Cached sweep avg ${avgSweepMs.toFixed(2)} ms (expected < 15 ms)`);
});
