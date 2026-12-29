/**
 * Pure-JavaScript ESRI Polygon Shapefile (.shp, .shx, .dbf, .prj) and Stored ZIP builder.
 * Runs 100% locally in the browser with zero external dependencies.
 * Specifically designed for ArcGIS portals (e.g., WDFW PHS on the Web) whose
 * /sharing/rest/content/features/generate endpoint accepts zipped Shapefiles cleanly.
 */

import { SQ_METERS_PER_ACRE } from './geo.js';
import { normalizeClosedCcwRing, vertexCount } from './kmlWriter.js';

const WGS84_PRJ =
  'GEOGCS["GCS_WGS_1984",DATUM["D_WGS_1984",SPHEROID["WGS_1984",6378137.0,298.257223563]],PRIMEM["Greenwich",0.0],UNIT["Degree",0.0174532925199433]]';

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

/**
 * Compute IEEE 802.3 CRC-32 checksum over a Uint8Array.
 * @param {Uint8Array} bytes
 * @returns {number}
 */
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Sanitize a layer/file name into an ArcGIS-safe Shapefile base name:
 * ASCII letters, digits, underscores only; starts with a letter; max 30 chars.
 * @param {string} name
 * @returns {string}
 */
export function sanitizeShapefileBaseName(name) {
  let clean = String(name ?? '')
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!clean) clean = 'bounding_polygon';
  if (!/^[A-Za-z]/.test(clean)) {
    clean = `site_${clean}`;
  }
  return clean.slice(0, 30);
}

/**
 * Package files into a standard uncompressed (Stored, method 0) ZIP archive.
 * All files are written directly at the root of the archive (no nested directory).
 * @param {Array<{ name: string, data: Uint8Array }>} entries
 * @returns {Uint8Array}
 */
export function buildStoredZip(entries) {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data;
    const sum = crc32(data);

    // 30-byte Local File Header + filename + data
    const localBlock = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(localBlock.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true); // version needed: 2.0
    lv.setUint16(6, 0, true); // flags
    lv.setUint16(8, 0, true); // compression method: 0 (Stored)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localBlock.set(nameBytes, 30);
    localBlock.set(data, 30 + nameBytes.length);
    localParts.push(localBlock);

    // 46-byte Central Directory Header + filename
    const cdBlock = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(cdBlock.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true); // version made by
    cv.setUint16(6, 20, true); // version needed
    cv.setUint16(8, 0, true); // flags
    cv.setUint16(10, 0, true); // compression: Stored
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // extra len
    cv.setUint16(32, 0, true); // comment len
    cv.setUint16(34, 0, true); // disk start
    cv.setUint16(36, 0, true); // internal attrs
    cv.setUint32(38, 0, true); // external attrs
    cv.setUint32(42, offset, true); // local header offset
    cdBlock.set(nameBytes, 46);
    centralParts.push(cdBlock);

    offset += localBlock.length;
  }

  let cdSize = 0;
  for (const c of centralParts) cdSize += c.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + cdSize + eocd.length;
  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const l of localParts) {
    out.set(l, pos);
    pos += l.length;
  }
  for (const c of centralParts) {
    out.set(c, pos);
    pos += c.length;
  }
  out.set(eocd, pos);
  return out;
}

/**
 * Write a fixed-width ASCII string into a Uint8Array (right-padded or left-padded with spaces).
 */
function writeFixedAscii(buf, offset, length, value, alignRight = false) {
  const ascii = String(value ?? '').replace(/[^\x20-\x7e]/g, '?');
  const trimmed = alignRight
    ? ascii.slice(-length)
    : ascii.slice(0, length);
  buf.fill(0x20, offset, offset + length);
  const start = alignRight ? offset + length - trimmed.length : offset;
  for (let i = 0; i < trimmed.length; i++) {
    buf[start + i] = trimmed.charCodeAt(i);
  }
}

/**
 * Build a valid dBASE III (.dbf) table with one record per polygon and 4 clean uppercase fields.
 */
function buildDbf(records) {
  const fields = [
    { name: 'NAME', type: 'C', len: 80, dec: 0 },
    { name: 'VERTICES', type: 'N', len: 10, dec: 0 },
    { name: 'AREA_AC', type: 'N', len: 14, dec: 4 },
    { name: 'AREA_SQM', type: 'N', len: 16, dec: 2 },
  ];

  const headerBytes = 32 + fields.length * 32 + 1; // 161
  const recordBytes = 1 + fields.reduce((acc, f) => acc + f.len, 0); // 121
  const totalBytes = headerBytes + records.length * recordBytes + 1; // 283 for one record

  const buf = new Uint8Array(totalBytes);
  const view = new DataView(buf.buffer);
  const now = new Date();

  buf[0] = 0x03; // dBASE III without memo
  buf[1] = Math.max(0, now.getFullYear() - 1900) & 0xff;
  buf[2] = now.getMonth() + 1;
  buf[3] = now.getDate();
  view.setUint32(4, records.length, true);
  view.setUint16(8, headerBytes, true);
  view.setUint16(10, recordBytes, true);

  let fieldOffset = 32;
  for (const f of fields) {
    for (let i = 0; i < f.name.length && i < 11; i++) {
      buf[fieldOffset + i] = f.name.charCodeAt(i);
    }
    buf[fieldOffset + 11] = f.type.charCodeAt(0);
    buf[fieldOffset + 16] = f.len;
    buf[fieldOffset + 17] = f.dec;
    fieldOffset += 32;
  }
  buf[headerBytes - 1] = 0x0d; // Header terminator

  let recPos = headerBytes;
  for (const { name, vertexCount, areaSqMeters } of records) {
    buf[recPos++] = 0x20; // Active record marker

    const safeAreaSqm = Number.isFinite(areaSqMeters) ? areaSqMeters : 0;
    const areaAcres = safeAreaSqm / SQ_METERS_PER_ACRE;

    writeFixedAscii(buf, recPos, 80, name, false);
    recPos += 80;
    writeFixedAscii(buf, recPos, 10, String(vertexCount), true);
    recPos += 10;
    writeFixedAscii(buf, recPos, 14, areaAcres.toFixed(4), true);
    recPos += 14;
    writeFixedAscii(buf, recPos, 16, safeAreaSqm.toFixed(2), true);
    recPos += 16;
  }

  buf[recPos] = 0x1a; // EOF marker
  return buf;
}

/**
 * Generate a complete zipped ESRI Polygon Shapefile (.shp, .shx, .dbf, .prj)
 * in WGS84 (EPSG:4326) with clockwise exterior ring winding per ESRI Shapefile spec.
 *
 * Pass `parts` to write one record for each site group.
 *
 * @param {{ name?: string, ringWgs84?: Array<[number, number]>, stats?: { areaSqMeters?: number }, parts?: Array<{ name: string, ringWgs84: Array<[number, number]>, stats?: { areaSqMeters?: number } }> }} opts
 * @returns {{ bytes: Uint8Array, baseName: string, fileName: string }}
 */
export function generateShapefileZip({
  name = 'Project Site Bounding Polygon',
  ringWgs84,
  stats = null,
  parts = [{ name, ringWgs84, stats }],
}) {
  // Normalize to closed CCW first, then reverse to closed CW per ESRI Shapefile Polygon spec
  const records = parts.map((part) => {
    const ring = normalizeClosedCcwRing(part.ringWgs84).reverse();
    // Hollow areas are extra parts that wind the other way.
    const rings = [ring, ...(part.holesWgs84 || []).map(normalizeClosedCcwRing)];
    const xs = ring.map((c) => c[0]);
    const ys = ring.map((c) => c[1]);
    return {
      ...part,
      rings,
      box: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)],
      contentBytes: 44 + rings.length * 4 + rings.flat().length * 16,
    };
  });
  const [xmin, ymin] = [0, 1].map((i) => Math.min(...records.map((r) => r.box[i])));
  const [xmax, ymax] = [2, 3].map((i) => Math.max(...records.map((r) => r.box[i])));
  const shpBytesLen = 100 + records.reduce((n, r) => n + 8 + r.contentBytes, 0);
  const shp = new Uint8Array(shpBytesLen);
  const sv = new DataView(shp.buffer);

  // .shp 100-byte Main File Header
  sv.setInt32(0, 9994, false); // Big-endian file code
  sv.setInt32(24, shpBytesLen / 2, false); // Big-endian file length in 16-bit words
  sv.setInt32(28, 1000, true); // Little-endian version
  sv.setInt32(32, 5, true); // Little-endian shape type: 5 = Polygon
  sv.setFloat64(36, xmin, true);
  sv.setFloat64(44, ymin, true);
  sv.setFloat64(52, xmax, true);
  sv.setFloat64(60, ymax, true);

  // .shx Index File: 100-byte header, then 8 bytes for each record
  const shxBytesLen = 100 + records.length * 8;
  const shx = new Uint8Array(shxBytesLen);
  shx.set(shp.subarray(0, 100), 0);
  const xv = new DataView(shx.buffer);
  xv.setInt32(24, shxBytesLen / 2, false);

  let at = 100;
  records.forEach(({ rings, box, contentBytes }, i) => {
    xv.setInt32(100 + i * 8, at / 2, false); // Record offset in 16-bit words
    xv.setInt32(104 + i * 8, contentBytes / 2, false);

    // Record header (big-endian)
    sv.setInt32(at, i + 1, false); // Record number
    sv.setInt32(at + 4, contentBytes / 2, false); // Content length in 16-bit words

    sv.setInt32(at + 8, 5, true); // Shape Type = Polygon
    box.forEach((v, j) => sv.setFloat64(at + 12 + j * 8, v, true));
    sv.setInt32(at + 44, rings.length, true); // NumParts
    sv.setInt32(at + 48, rings.flat().length, true); // NumPoints
    let first = 0;
    rings.forEach((ring, j) => {
      sv.setInt32(at + 52 + j * 4, first, true); // Index of the part's first point
      first += ring.length;
    });
    const coords = at + 52 + rings.length * 4;
    rings.flat().forEach(([lon, lat], j) => {
      sv.setFloat64(coords + j * 16, lon, true);
      sv.setFloat64(coords + 8 + j * 16, lat, true);
    });
    at += 8 + contentBytes;
  });

  const dbf = buildDbf(
    records.map((r) => ({
      name: r.name,
      vertexCount: vertexCount(r.rings),
      areaSqMeters: r.stats?.areaSqMeters ?? 0,
    })),
  );

  const prj = new TextEncoder().encode(WGS84_PRJ);
  const baseName = sanitizeShapefileBaseName(name);

  const bytes = buildStoredZip([
    { name: `${baseName}.shp`, data: shp },
    { name: `${baseName}.shx`, data: shx },
    { name: `${baseName}.dbf`, data: dbf },
    { name: `${baseName}.prj`, data: prj },
  ]);

  return {
    bytes,
    baseName,
    fileName: `${baseName}.zip`,
  };
}
