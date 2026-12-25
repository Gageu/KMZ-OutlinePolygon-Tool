/**
 * Pure-JavaScript client-side ZIP / KMZ reader.
 * Uses Central Directory parsing and Web Streams DecompressionStream('deflate-raw')
 * so everything runs 100% locally in the browser with zero external libraries.
 */

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL_DIR = 0x02014b50;
const SIG_LOCAL_HEADER = 0x04034b50;

/**
 * Returns true if the byte buffer begins with a ZIP local file header ("PK").
 * @param {Uint8Array} uint8Array
 * @returns {boolean}
 */
export function isZipBytes(uint8Array) {
  return (
    uint8Array instanceof Uint8Array &&
    uint8Array.length >= 4 &&
    uint8Array[0] === 0x50 &&
    uint8Array[1] === 0x4b &&
    // A CSV can start with a "PK" column. ZIP signatures continue with low bytes.
    uint8Array[2] < 0x09 &&
    uint8Array[3] < 0x09
  );
}

/**
 * Locate the End of Central Directory (EOCD) record offset.
 * @param {Uint8Array} bytes
 * @param {DataView} view
 * @returns {number}
 */
function findEocdOffset(bytes, view) {
  const minPos = Math.max(0, bytes.length - 65557);
  for (let pos = bytes.length - 22; pos >= minPos; pos--) {
    if (view.getUint32(pos, true) === SIG_EOCD) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === bytes.length) {
        return pos;
      }
    }
  }
  return -1;
}

/**
 * Inflate raw DEFLATE bytes using Web Streams DecompressionStream('deflate-raw').
 * Concurrently writes and reads to avoid stream backpressure deadlocks on large entries.
 * @param {Uint8Array} compressedBytes
 * @returns {Promise<Uint8Array>}
 */
async function inflateRaw(compressedBytes) {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error(
      'Your browser does not support DecompressionStream("deflate-raw"). Please use a modern Chrome, Firefox, Edge, or Safari browser.'
    );
  }

  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  const reader = ds.readable.getReader();

  const readAll = (async () => {
    const chunks = [];
    let totalLen = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value && value.length > 0) {
        chunks.push(value);
        totalLen += value.length;
      }
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return out;
  })();

  const writeAll = (async () => {
    try {
      await writer.write(compressedBytes);
      await writer.close();
    } catch (err) {
      try {
        await writer.abort(err);
      } catch {
        // Ignore abort errors
      }
      throw err;
    }
  })();

  const [, result] = await Promise.all([writeAll, readAll]);
  return result;
}

/**
 * Decode text using a UTF-16 byte order mark or the encoding an XML file declares.
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function decodeXml(bytes) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
  let label = /^<\?xml[^>]*\bencoding\s*=\s*["']([\w.:-]+)/i.exec(head)?.[1] || 'utf-8';
  // A UTF-16 declaration that could be read above is wrong.
  if (/^utf-?16/i.test(label)) label = 'utf-8';
  if (head.startsWith('\xff\xfe')) label = 'utf-16le';
  if (head.startsWith('\xfe\xff')) label = 'utf-16be';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/**
 * Decode UTF-8 bytes (stripping a leading BOM if present).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function decodeUtf8(bytes) {
  const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

/**
 * Parse Central Directory entries from a ZIP buffer.
 * @param {Uint8Array} bytes
 * @param {string} label
 * @returns {{ view: DataView, entries: Array<object> }}
 */
export function parseZipDirectory(bytes, label = 'ZIP') {
  if (!isZipBytes(bytes)) {
    throw new Error(`File is not a valid ${label} archive.`);
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const eocdOffset = findEocdOffset(bytes, view);
  if (eocdOffset < 0) {
    throw new Error(`Invalid ${label} archive: End of Central Directory record not found.`);
  }

  const diskNumber = view.getUint16(eocdOffset + 4, true);
  const cdDisk = view.getUint16(eocdOffset + 6, true);
  if (diskNumber !== 0 || cdDisk !== 0) {
    throw new Error(`Multi-disk ${label} archives are not supported.`);
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (cdOffset === 0xffffffff || cdSize === 0xffffffff || entryCount === 0xffff) {
    throw new Error(`ZIP64 ${label} archives are not supported.`);
  }
  if (cdOffset + cdSize > bytes.length) {
    throw new Error(`Corrupt ${label} archive: Central Directory extends past end of file.`);
  }

  const nameDecoder = new TextDecoder('utf-8', { fatal: false });
  const entries = [];
  let cursor = cdOffset;
  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > bytes.length || view.getUint32(cursor, true) !== SIG_CENTRAL_DIR) {
      throw new Error(`Corrupt ${label} archive: invalid Central Directory entry.`);
    }

    const flags = view.getUint16(cursor + 8, true);
    const compressionMethod = view.getUint16(cursor + 10, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localHeaderOffset = view.getUint32(cursor + 42, true);

    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    const fileName = nameDecoder.decode(nameBytes);
    cursor += 46 + nameLen + extraLen + commentLen;
    entries.push({
      fileName,
      flags,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
  }
  return { view, entries };
}

/**
 * Extract raw bytes for a single parsed Central Directory entry.
 * @param {Uint8Array} bytes
 * @param {DataView} view
 * @param {object} entry
 * @param {string} label
 * @returns {Promise<Uint8Array>}
 */
async function extractEntryBytes(bytes, view, entry, label = 'ZIP') {
  const { fileName, flags, compressionMethod, compressedSize, localHeaderOffset } = entry;
  if (flags & 0x0001) {
    throw new Error(`${label} entry "${fileName}" is encrypted and cannot be read.`);
  }
  if (
    localHeaderOffset + 30 > bytes.length ||
    view.getUint32(localHeaderOffset, true) !== SIG_LOCAL_HEADER
  ) {
    throw new Error(`Corrupt ${label} archive: invalid local header for "${fileName}".`);
  }

  const localNameLen = view.getUint16(localHeaderOffset + 26, true);
  const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
  const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
  const dataEnd = dataStart + compressedSize;

  if (dataEnd > bytes.length) {
    throw new Error(`Corrupt ${label} archive: truncated data for "${fileName}".`);
  }

  const compressedSlice = bytes.subarray(dataStart, dataEnd);
  if (compressionMethod === 0) {
    return compressedSlice;
  }
  if (compressionMethod === 8) {
    return inflateRaw(compressedSlice);
  }
  throw new Error(
    `Unsupported compression method (${compressionMethod}) for "${fileName}". Only Stored and Deflate are supported.`
  );
}

/**
 * Read a single named file from a ZIP archive (such as word/document.xml in a DOCX).
 * @param {ArrayBuffer|Uint8Array} inputBuffer
 * @param {string} targetPath
 * @returns {Promise<{ name: string, bytes: Uint8Array, text: string } | null>}
 */
export async function readZipEntry(inputBuffer, targetPath) {
  const bytes =
    inputBuffer instanceof Uint8Array
      ? inputBuffer
      : new Uint8Array(inputBuffer);
  const { view, entries } = parseZipDirectory(bytes, 'ZIP');
  const wanted = targetPath.replace(/^\/+/, '').replaceAll('\\', '/').toLowerCase();
  const match = entries.find(
    (entry) =>
      !entry.fileName.endsWith('/') &&
      entry.fileName.replace(/^\/+/, '').replaceAll('\\', '/').toLowerCase() === wanted
  );
  if (!match) return null;
  const rawBytes = await extractEntryBytes(bytes, view, match, 'ZIP');
  return { name: match.fileName, bytes: rawBytes, text: decodeUtf8(rawBytes) };
}

/**
 * Extract all KML documents and inventory any non-KML assets inside a KMZ archive.
 * @param {ArrayBuffer|Uint8Array} inputBuffer
 * @returns {Promise<{ kmlFiles: Array<{ name: string, text: string }>, otherFiles: Array<{ name: string, size: number }> }>}
 */
export async function extractKmz(inputBuffer) {
  const bytes =
    inputBuffer instanceof Uint8Array
      ? inputBuffer
      : new Uint8Array(inputBuffer);

  const { view, entries } = parseZipDirectory(bytes, 'KMZ (ZIP)');

  const kmlFiles = [];
  const otherFiles = [];

  for (const entry of entries) {
    const { fileName, uncompressedSize } = entry;

    // Skip directory entries
    if (fileName.endsWith('/')) {
      continue;
    }

    const isKml = /\.kml$/i.test(fileName);
    if (!isKml) {
      otherFiles.push({
        name: fileName,
        size: uncompressedSize,
      });
      continue;
    }

    const rawBytes = await extractEntryBytes(bytes, view, entry, 'KMZ');

    kmlFiles.push({
      name: fileName,
      text: decodeXml(rawBytes),
    });
  }

  if (kmlFiles.length === 0) {
    throw new Error('No .kml files were found inside this KMZ archive.');
  }

  // Put doc.kml (standard KMZ entry point) first, then root-level KMLs, then nested KMLs
  kmlFiles.sort((a, b) => {
    const aIsDoc = a.name.toLowerCase() === 'doc.kml' ? 0 : 1;
    const bIsDoc = b.name.toLowerCase() === 'doc.kml' ? 0 : 1;
    if (aIsDoc !== bIsDoc) return aIsDoc - bIsDoc;
    const aDepth = a.name.split('/').length;
    const bDepth = b.name.split('/').length;
    if (aDepth !== bDepth) return aDepth - bDepth;
    return a.name.localeCompare(b.name);
  });

  return { kmlFiles, otherFiles };
}
