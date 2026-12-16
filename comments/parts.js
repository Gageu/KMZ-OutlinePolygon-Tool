export function normalizeCrop(crop) {
  const num = (v, fallback) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : fallback;
  };
  const top = num(crop?.top, 0);
  const bottom = num(crop?.bottom, 100);
  const left = num(crop?.left, 0);
  const right = num(crop?.right, 100);
  return { top, bottom, left, right };
}

export function effectiveKind(part) {
  return part?.replacementKind || part?.kind || 'other';
}

export function attachmentParts(item) {
  return (item?.parts || []).filter((p) => p.source === 'attachment');
}

export function hasEmailSection(item) {
  const parts = item?.parts;
  if (!parts?.length) return true;
  return parts.some((p) => p.source === 'email');
}

export function needsMappingUI(item) {
  if (!item?.message) return false;
  if (item.legacyAttachments) return true;
  if (item.message.files?.length) return true;
  return (item.parts || []).some((p) => p.source !== 'email');
}

export function sanitizeMark(mark, includeCodes) {
  if (includeCodes) return { ...mark };
  const raw = mark.raw?.match(/^\d+$/)?.[0];
  const copy = { ...mark, raw };
  delete copy.code;
  return copy;
}

export function initParts(item) {
  const total = Math.max(item.count || 0, item.analysis?.length || 0);
  const files = item.message?.files || [];
  const hasBody = !!item.message?.body?.trim();
  const hasAnalysis = Array.isArray(item.analysis) && item.analysis.length > 0;
  const matched = new Set(item.alignment?.matchedPages || []);
  const parts = [];
  for (let p = 1; p <= total; p++) {
    let source = 'email';
    if (files.length) {
      if (!hasBody) source = 'review';
      else if (hasAnalysis && matched.has(p)) source = 'email';
      else source = 'review';
    }
    parts.push({ scanPage: p, source });
  }
  return parts;
}

// Keep parts in sync if scan page count arrives after initial manual pairing.
export function syncPartsCount(item) {
  if (!item.message || !item.alignment) return false;
  const total = Math.max(item.count || 0, item.analysis?.length || 0);
  if (!item.parts) {
    item.parts = initParts(item);
    return item.parts.length > 0;
  }
  if (total <= item.parts.length) return false;
  const files = item.message.files || [];
  const hasBody = !!item.message.body?.trim();
  const hasAnalysis = Array.isArray(item.analysis) && item.analysis.length > 0;
  const matched = new Set(item.alignment?.matchedPages || []);
  for (let p = item.parts.length + 1; p <= total; p++) {
    let source = 'email';
    if (files.length) {
      if (!hasBody) source = 'review';
      else if (hasAnalysis && matched.has(p)) source = 'email';
      else source = 'review';
    }
    item.parts.push({ scanPage: p, source });
  }
  return true;
}

// Extract detected vertical percentage marks from OCR analysis/alignment for a scan page.
export function detectedPdfMarks(item, scanPage) {
  const spans = (item.alignment?.spans || []).filter((sp) => sp.page === scanPage);
  return spans.map((sp) => {
    const startPct = Math.max(
      0,
      Math.min(99, Math.round(sp.startPct ?? Math.floor((sp.center || 0.2) * 100 - 4))),
    );
    const endPct = Math.max(
      startPct + 1,
      Math.min(100, Math.round(sp.endPct ?? Math.ceil((sp.center || 0.2) * 100 + 4))),
    );
    return sanitizeMark(
      {
        startPct,
        endPct,
        number: sp.number || '',
        code: item.includeCodes ? sp.code || '' : undefined,
        raw: sp.raw || '',
        page: scanPage,
        center: sp.center ?? (startPct + endPct) / 200,
      },
      item.includeCodes,
    );
  });
}

// Filter initial email marks so marks from non-email scan pages don't linger on email lines.
export function filterInitialEmailMarks(item) {
  const nonEmail = new Set((item.parts || []).filter((p) => p.source !== 'email').map((p) => p.scanPage));
  if (!nonEmail.size) return item.marks;
  return item.marks.filter((m) => !m.page || !nonEmail.has(m.page));
}

// Suggest the next PDF page number when multiple scan pages map to the same attached PDF.
function nextPdfPage(item, scanPage, fileIndex) {
  let last = 0;
  for (const p of item.parts || []) {
    if (p.scanPage >= scanPage) break;
    if (p.source === 'attachment' && p.fileIndex === fileIndex && effectiveKind(p) === 'pdf') {
      last = Math.max(last, Number(p.pdfPage) || 1);
    }
  }
  return last ? last + 1 : 1;
}

// Change the source mapping for a single scan page while preserving edits on all other pages.
export function changePart(item, scanPage, choice) {
  if (!item.parts) item.parts = initParts(item);
  const idx = item.parts.findIndex((p) => p.scanPage === scanPage);
  if (idx < 0) return null;
  const prev = item.parts[idx];

  // Sync email marks for this specific scan page without disturbing other pages.
  if (prev.source === 'email' && choice.source !== 'email') {
    item.marks = item.marks.filter((m) => m.page !== scanPage);
  } else if (prev.source !== 'email' && choice.source === 'email') {
    const existing = new Set(item.marks.filter((m) => m.page === scanPage).map((m) => m.center));
    const restored = (item.layout?.marks || [])
      .filter((m) => m.page === scanPage && !existing.has(m.center))
      .map((m) => sanitizeMark(m, item.includeCodes));
    if (restored.length) item.marks = [...item.marks, ...restored];
  }

  let next;
  if (choice.source === 'attachment') {
    const file = item.message?.files?.[choice.fileIndex];
    if (!file) throw Error('Attachment not found in this message.');
    next = {
      scanPage,
      source: 'attachment',
      fileIndex: file.index,
      fileName: file.name,
      kind: file.kind,
      marks: [],
    };
    if (file.kind === 'pdf') {
      next.pdfPage = choice.pdfPage || nextPdfPage(item, scanPage, file.index);
      next.crop = normalizeCrop(choice.crop);
      next.marks = detectedPdfMarks(item, scanPage);
    }
  } else {
    next = { scanPage, source: choice.source };
  }

  item.parts[idx] = next;
  if (item.legacyAttachments && !item.parts.some((p) => p.source === 'review')) {
    item.legacyAttachments = false;
  }
  if (!hasEmailSection(item)) {
    item.marks = [];
  }
  return next;
}

// Compute PDF margin labels for preview and export.
export function partLabels(part, includeCodes, font, box) {
  const labels = [];
  const marks = part.marks || [];
  marks.forEach((m, index) => {
    const startPct = Number(m.startPct);
    const endPct = Number(m.endPct);
    if (!Number.isFinite(startPct) || !Number.isFinite(endPct) || endPct <= startPct) return;
    const top = box.y + (box.height * startPct) / 100;
    const bottom = box.y + (box.height * endPct) / 100;
    const text = (m.number || '?') + (includeCodes ? ' ' + (m.code || '?') : '');
    const width =
      Array.from(text).reduce((n, c) => n + font.glyphForCodePoint(c.codePointAt(0)).advanceWidth, 0) || 1;
    labels.push({
      text,
      index,
      top,
      bottom,
      y: (top + bottom) / 2 + 3,
      size: Math.min(11, (98 * font.unitsPerEm) / width),
    });
  });
  return labels;
}

export function serializeParts(item) {
  if (!Array.isArray(item.parts)) return undefined;
  return item.parts.map((part) => {
    const base = { scanPage: part.scanPage, source: part.source };
    if (part.source !== 'attachment') return base;
    const out = {
      ...base,
      fileIndex: part.fileIndex,
      fileName: part.fileName,
      kind: part.kind,
    };
    if (part.replacementName) {
      out.replacementName = part.replacementName;
      out.replacementKind = part.replacementKind;
    }
    const kind = effectiveKind(part);
    if (kind === 'pdf') {
      out.pdfPage = part.pdfPage;
      out.crop = normalizeCrop(part.crop);
      out.marks = (part.marks || []).map((m) => sanitizeMark(m, item.includeCodes));
    } else if (kind === 'docx') {
      out.startChar = part.startChar;
      out.endChar = part.endChar;
      out.fromPara = part.fromPara;
      out.toPara = part.toPara;
      out.marks = (part.marks || []).map((m) => sanitizeMark(m, item.includeCodes));
    }
    return out;
  });
}
