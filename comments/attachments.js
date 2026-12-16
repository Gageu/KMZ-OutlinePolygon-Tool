import { readZipEntry } from '../src/zip.js';
import { align, layout, phrases, tokenize } from './model.js';
import { normalizeCrop } from './parts.js';

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decodeXml(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_, ref) => {
    if (ref[0] === '#') {
      const code = ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return entities[ref] || '';
  });
}

// Parse WordprocessingML (word/document.xml) into clean paragraphs while skipping
// deleted revisions, field instructions and mc:Fallback duplicates. Works in both
// browser and Node without DOMParser.
export function parseDocxXml(xml) {
  const skipTags = new Set([
    'del',
    'delText',
    'instrText',
    'Fallback',
    'moveFrom',
    'rPr',
    'pPr',
    'tblPr',
    'tblGrid',
  ]);
  const paragraphs = [];
  const pStack = [];
  let skipDepth = 0;
  let inText = false;

  const tokenRe = /<(\/?)([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)([^>]*?)(\/?)>|([^<]+)/g;
  let match;
  while ((match = tokenRe.exec(xml))) {
    const [, closing, fullName, , selfClosing, text] = match;
    if (text != null) {
      if (inText && !skipDepth && pStack.length) {
        pStack[pStack.length - 1] += decodeXml(text);
      }
      continue;
    }
    const local = fullName.includes(':') ? fullName.split(':').pop() : fullName;
    if (!closing) {
      if (skipTags.has(local)) {
        if (!selfClosing) skipDepth++;
        continue;
      }
      if (skipDepth) continue;
      if (local === 'p') {
        if (!selfClosing) pStack.push('');
      } else if (local === 't') {
        if (!selfClosing) inText = true;
      } else if (local === 'tab') {
        if (pStack.length) pStack[pStack.length - 1] += '    ';
      } else if (local === 'br' || local === 'cr') {
        if (pStack.length) pStack[pStack.length - 1] += '\n';
      }
    } else {
      if (skipTags.has(local)) {
        if (skipDepth > 0) skipDepth--;
        continue;
      }
      if (skipDepth) continue;
      if (local === 't') {
        inText = false;
      } else if (local === 'p' && pStack.length) {
        const raw = pStack
          .pop()
          .replace(/\r\n?|\u2028|\u2029/g, '\n')
          .replace(/\0+$/g, '');
        if (raw.trim()) paragraphs.push(raw);
      }
    }
  }

  if (!paragraphs.length) throw Error('No readable text found in this Word document.');

  let fullText = '';
  const items = [];
  for (let i = 0; i < paragraphs.length; i++) {
    if (i) fullText += '\n\n';
    const start = fullText.length;
    fullText += paragraphs[i];
    items.push({ index: i + 1, text: paragraphs[i], start, end: fullText.length });
  }
  const words = tokenize(fullText);
  return {
    kind: 'docx',
    paragraphs: items,
    text: fullText,
    words,
    shingles: phrases(words),
  };
}

export async function parseDocx(bytes) {
  const entry = await readZipEntry(bytes, 'word/document.xml');
  if (!entry) throw Error('Word document is missing word/document.xml.');
  return parseDocxXml(entry.text);
}

// Suggest the matching character & paragraph span in a parsed DOCX using OCR anchors.
export function wordRange(scanPage, docx, afterChar = 0) {
  const full = {
    startChar: 0,
    endChar: docx.text.length,
    fromPara: 1,
    toPara: docx.paragraphs.length,
    matched: false,
    hits: 0,
  };
  const lines = scanPage?.lines || [];
  if (!lines.length || !docx.words.length) return full;

  const { words, shingles } = docx;
  let cursor = 0;
  if (afterChar > 0) {
    const idx = words.findIndex((w) => w.start >= afterChar);
    if (idx >= 0) cursor = idx;
  }

  const runSearch = (startCursor) => {
    let cur = startCursor;
    let firstOffset = null;
    let lastOffset = null;
    let hits = 0;
    for (const line of lines) {
      const tokens = tokenize(line.text);
      if (!tokens.length) continue;
      const votes = new Map();
      for (const [phrase, index] of phrases(tokens)) {
        const pos = shingles.get(phrase);
        if (index < 0 || pos == null || pos < 0) continue;
        const start = pos - index;
        if (start >= cur) votes.set(start, (votes.get(start) || 0) + 1);
      }
      let start = [...votes.keys()].sort((a, b) => votes.get(b) - votes.get(a))[0];
      if (
        start == null &&
        tokens.length <= 3 &&
        tokens.some((t) => t.key.length > 1) &&
        tokens.every((t, i) => words[cur + i]?.key === t.key)
      ) {
        start = cur;
      }
      if (start == null || start >= words.length) continue;
      const last = Math.min(words.length, start + tokens.length) - 1;
      if (firstOffset == null) firstOffset = words[start].start;
      lastOffset = words[last].end;
      cur = last + 1;
      hits++;
    }
    return { firstOffset, lastOffset, hits };
  };

  let found = runSearch(cursor);
  if (found.hits === 0 && cursor > 0) found = runSearch(0);
  if (!found.hits || found.firstOffset == null || found.lastOffset == null) return full;

  let startChar = found.firstOffset;
  let endChar = found.lastOffset;
  const startPara =
    docx.paragraphs.find((p) => startChar >= p.start && startChar <= p.end) || docx.paragraphs[0];
  const endPara =
    docx.paragraphs.findLast((p) => endChar >= p.start && endChar <= p.end) || docx.paragraphs.at(-1);

  // Snap slightly to paragraph start/end when the anchor starts or ends right near the boundary.
  if (startPara && startChar - startPara.start <= 24) startChar = startPara.start;
  if (endPara && endPara.end - endChar <= 24) endChar = endPara.end;

  return {
    startChar,
    endChar,
    fromPara: startPara.index,
    toPara: endPara.index,
    matched: true,
    hits: found.hits,
  };
}

export function paragraphBounds(docx, fromPara, toPara) {
  const count = docx.paragraphs.length;
  const from = Math.max(1, Math.min(count, Math.round(Number(fromPara) || 1)));
  const to = Math.max(from, Math.min(count, Math.round(Number(toPara) || count)));
  return {
    fromPara: from,
    toPara: to,
    startChar: docx.paragraphs[from - 1].start,
    endChar: docx.paragraphs[to - 1].end,
  };
}

export function paragraphsForChars(docx, startChar, endChar) {
  const len = docx.text.length;
  const s = Math.max(0, Math.min(len, Math.round(Number(startChar) || 0)));
  const e = Math.max(s, Math.min(len, Math.round(Number(endChar) || len)));
  const first = docx.paragraphs.find((p) => p.end > s) || docx.paragraphs[0];
  const last = docx.paragraphs.findLast((p) => p.start < e) || first;
  return { fromPara: first.index, toPara: last.index, startChar: s, endChar: e };
}

export function buildDocxPart(part, docx, scanPage, font) {
  const start = Math.max(0, Math.min(docx.text.length, part.startChar ?? 0));
  const end = Math.max(start, Math.min(docx.text.length, part.endChar ?? docx.text.length));
  const body = docx.text.slice(start, end).trim();
  const words = tokenize(body);
  const label = part.replacementName || part.fileName || 'Word attachment';
  const pseudo = {
    headers: ['Attachment: ' + label],
    body,
    words,
    shingles: phrases(words),
  };
  const alignment = align(scanPage ? [scanPage] : [], pseudo);
  const built = layout(pseudo, alignment, font);
  return { message: pseudo, alignment, layout: built };
}

export function fitPdfCropBox(width, height) {
  const boxX = 36;
  const boxY = 36;
  const boxW = 436;
  const boxH = 712;
  const scale = Math.min(boxW / Math.max(1, width), boxH / Math.max(1, height));
  const drawW = width * scale;
  const drawH = height * scale;
  return {
    x: boxX + (boxW - drawW) / 2,
    y: boxY,
    width: drawW,
    height: drawH,
  };
}

export async function canvasToPngBytes(canvas) {
  if (typeof canvas.toBuffer === 'function') {
    return Uint8Array.from(canvas.toBuffer('image/png'));
  }
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(Error('Could not encode cropped page image.'))),
      'image/png',
    ),
  );
  return new Uint8Array(await blob.arrayBuffer());
}

// Render ONLY the selected crop of a clean PDF attachment page to a brand-new
// canvas so excluded content never appears in previews or exported PDFs.
export async function renderCroppedPdf(pdf, pdfPage, crop, makeCanvas) {
  const page = await pdf.getPage(pdfPage);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(1530 / size.width, 3000 / size.height) });
  const full = makeCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
  await page.render({ canvas: full, viewport }).promise;
  page.cleanup();

  const { top, bottom, left, right } = normalizeCrop(crop);
  const sx = Math.floor((left / 100) * full.width);
  const sy = Math.floor((top / 100) * full.height);
  const sw = Math.max(1, Math.min(full.width - sx, Math.ceil(((right - left) / 100) * full.width)));
  const sh = Math.max(1, Math.min(full.height - sy, Math.ceil(((bottom - top) / 100) * full.height)));

  const cropped = makeCanvas(sw, sh);
  const ctx = cropped.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(full, sx, sy, sw, sh, 0, 0, sw, sh);
  full.width = 0;

  const pngBytes = await canvasToPngBytes(cropped);
  cropped.width = 0;
  return { pngBytes, width: sw, height: sh, box: fitPdfCropBox(sw, sh) };
}

// Per-batch source & rendered-crop caches (bytes stay in memory, never in IndexedDB).
const sourceCache = new Map();
const cropCache = new Map();
const blobUrls = new Set();

export function clearSource() {
  for (const url of blobUrls) {
    try {
      URL.revokeObjectURL(url);
    } catch {}
  }
  blobUrls.clear();
  sourceCache.clear();
  cropCache.clear();
}

export function sourceDocument(key, loader) {
  if (!sourceCache.has(key)) {
    const promise = Promise.resolve()
      .then(loader)
      .catch((e) => {
        sourceCache.delete(key);
        throw e;
      });
    sourceCache.set(key, promise);
  }
  return sourceCache.get(key);
}

export async function renderPart(cacheKey, renderFn) {
  if (!cropCache.has(cacheKey)) {
    const promise = Promise.resolve()
      .then(async () => {
        const result = await renderFn();
        if (typeof URL !== 'undefined' && typeof Blob !== 'undefined' && result.pngBytes) {
          const url = URL.createObjectURL(new Blob([result.pngBytes], { type: 'image/png' }));
          blobUrls.add(url);
          result.url = url;
        }
        return result;
      })
      .catch((e) => {
        cropCache.delete(cacheKey);
        throw e;
      });
    cropCache.set(cacheKey, promise);
  }
  return cropCache.get(cacheKey);
}
