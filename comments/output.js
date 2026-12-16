import { PDFDocument, fontkit, rgb } from './vendor/tools.js';
import { exportable } from './model.js';
import { attachmentParts, effectiveKind, hasEmailSection, partLabels } from './parts.js';
import { fitPdfCropBox } from './attachments.js';

// Geometry in PDF points, with a top-left origin in both previews and exports.
export function sheetForLayout(builtLayout, marks, includeCodes, page, font) {
  const rows = builtLayout.rows.filter((r) => r.page === page);
  const labels = [];
  (marks || []).forEach((m, index) => {
    const hit = rows.filter((r) => r.id >= m.first && r.id <= m.last);
    if (!m.first || !hit.length) return;
    const top = hit[0].y - 10,
      bottom = hit.at(-1).y + 3;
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
  return { rows, labels };
}

export function sheet(item, page, font) {
  return sheetForLayout(item.layout, item.marks, item.includeCodes, page, font);
}

export function fileStamp(item, font) {
  const text = String(item?.fileNumber ?? '').trim();
  if (!text) return null;
  const rawWidth = Array.from(text).reduce(
    (n, c) => n + font.glyphForCodePoint(c.codePointAt(0)).advanceWidth,
    0,
  );
  const size = Math.min(12, rawWidth ? (140 * font.unitsPerEm) / rawWidth : 12);
  const width = (rawWidth * size) / font.unitsPerEm;
  return { text, x: 576 - width, right: 576, y: 26, size };
}

export function documentSheets(item, font) {
  const pages = [];
  if (item.layout && hasEmailSection(item) && (item.layout.rows.length || !attachmentParts(item).length)) {
    for (let p = 1; p <= item.layout.pages; p++) {
      const { rows, labels } = sheet(item, p, font);
      pages.push({ kind: 'email', partKey: 'email', localPage: p, rows, labels });
    }
  }
  for (const part of attachmentParts(item)) {
    const kind = effectiveKind(part);
    if (kind === 'docx') {
      if (!part.layout) {
        pages.push({ kind: 'placeholder', partKey: String(part.scanPage), part });
        continue;
      }
      for (let p = 1; p <= part.layout.pages; p++) {
        const { rows, labels } = sheetForLayout(part.layout, part.marks, item.includeCodes, p, font);
        pages.push({ kind: 'docx', partKey: String(part.scanPage), part, localPage: p, rows, labels });
      }
    } else if (kind === 'pdf') {
      const box = part.rendered?.box || fitPdfCropBox(612, 792);
      const labels = partLabels(part, item.includeCodes, font, box);
      pages.push({ kind: 'pdf', partKey: String(part.scanPage), part, box, labels });
    } else {
      pages.push({ kind: 'unsupported', partKey: String(part.scanPage), part });
    }
  }
  return pages;
}

export async function approvedPDF(item, fontData, font, resolvePdfPart) {
  if (!exportable([item]).length) throw Error('Approval required.');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const face = await pdf.embedFont(fontData, { subset: true, features: { liga: false, clig: false } });
  const blue = rgb(0.07, 0.26, 0.57);
  const sheets = documentSheets(item, font);
  if (!sheets.length) throw Error('No pages selected for export.');

  for (let i = 0; i < sheets.length; i++) {
    const entry = sheets[i];
    const page = pdf.addPage([612, 792]);
    let labels = entry.labels || [];
    if (entry.kind === 'email' || entry.kind === 'docx') {
      for (const row of entry.rows) page.drawText(row.text, { font: face, x: 44, y: 792 - row.y, size: 10 });
    } else if (entry.kind === 'pdf') {
      const rendered = entry.part.rendered?.pngBytes
        ? entry.part.rendered
        : resolvePdfPart
          ? await resolvePdfPart(entry.part)
          : null;
      if (!rendered?.pngBytes)
        throw Error('Could not render PDF attachment for scan page ' + entry.part.scanPage);
      const box = rendered.box || entry.box;
      const image = await pdf.embedPng(rendered.pngBytes);
      page.drawImage(image, {
        x: box.x,
        y: 792 - box.y - box.height,
        width: box.width,
        height: box.height,
      });
      labels = partLabels(entry.part, item.includeCodes, font, box);
    } else {
      throw Error('Unresolved attachment on scan page ' + entry.part.scanPage);
    }

    for (const m of labels) {
      page.drawLine({
        start: { x: 482, y: 792 - m.top },
        end: { x: 482, y: 792 - m.bottom },
        color: blue,
        thickness: 1.6,
      });
      page.drawText(m.text, { font: face, x: 491, y: 792 - m.y, size: m.size, color: blue });
    }
    if (i === 0) {
      const stamp = fileStamp(item, font);
      if (stamp) {
        page.drawText(stamp.text, {
          font: face,
          x: stamp.x,
          y: 792 - stamp.y,
          size: stamp.size,
          color: blue,
        });
      }
    }
    page.drawText(i + 1 + ' / ' + sheets.length, { font: face, x: 295, y: 23, size: 9 });
  }
  return pdf.save();
}

export async function writeApproved(directory, items, render, progress) {
  const selected = exportable(items);
  if (!selected.length) throw Error('No approved scans.');
  for await (const entry of directory.values())
    throw Error('Choose an empty output folder to avoid mixing versions.');
  let done = 0;
  for (const item of selected) {
    let folder = directory;
    const parts = item.path.split('/');
    const file = parts.pop();
    for (const segment of parts) folder = await folder.getDirectoryHandle(segment, { create: true });
    const bytes = await render(item);
    try {
      await folder.getFileHandle(file);
      throw Error('Output already exists: ' + item.path);
    } catch (e) {
      if (e.name !== 'NotFoundError') throw e;
    }
    const handle = await folder.getFileHandle(file, { create: true });
    const stream = await handle.createWritable();
    try {
      await stream.write(bytes);
      await stream.close();
    } catch (e) {
      await stream.abort().catch(() => {});
      throw e;
    }
    progress(++done);
  }
  return done;
}
