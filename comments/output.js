import { PDFDocument, fontkit, rgb } from './vendor/tools.js';
import { exportable } from './model.js';

// Geometry in PDF points, with a top-left origin in both previews and exports.
export function sheet(item, page, font) {
  const rows = item.layout.rows.filter((r) => r.page === page);
  const labels = [];
  item.marks.forEach((m, index) => {
    const hit = rows.filter((r) => r.id >= m.first && r.id <= m.last);
    if (!m.first || !hit.length) return;
    const top = hit[0].y - 10,
      bottom = hit.at(-1).y + 3;
    const text = (m.number || '?') + (item.includeCodes ? ' ' + (m.code || '?') : '');
    const width = Array.from(text).reduce(
      (n, c) => n + font.glyphForCodePoint(c.codePointAt(0)).advanceWidth,
      0,
    );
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

export async function approvedPDF(item, fontData, font) {
  if (!exportable([item]).length) throw Error('Approval required.');
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const face = await pdf.embedFont(fontData, { subset: true, features: { liga: false, clig: false } });
  const blue = rgb(0.07, 0.26, 0.57);
  for (let i = 1; i <= item.layout.pages; i++) {
    const page = pdf.addPage([612, 792]);
    const { rows, labels } = sheet(item, i, font);
    for (const row of rows) page.drawText(row.text, { font: face, x: 44, y: 792 - row.y, size: 10 });
    for (const m of labels) {
      page.drawLine({
        start: { x: 482, y: 792 - m.top },
        end: { x: 482, y: 792 - m.bottom },
        color: blue,
        thickness: 1.6,
      });
      page.drawText(m.text, { font: face, x: 491, y: 792 - m.y, size: m.size, color: blue });
    }
    page.drawText(i + ' / ' + item.layout.pages, { font: face, x: 295, y: 23, size: 9 });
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
