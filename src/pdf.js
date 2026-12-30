// A small PDF with one picture on each page. Pages keep the size of their sheet, so
// letter and tabloid figures can share a file.
const text = (s) => new TextEncoder().encode(s);
// Text in a PDF string, as UTF-16 so any title works.
const title = (s) =>
  '<FEFF' + [...Array(s.length)].map((_, i) => s.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase() + '>';

// `pages` holds { jpeg, width, height, sheet }: the bytes, their size in pixels and
// the sheet in inches.
export function pdfFile(name, pages) {
  const chunks = [],
    offsets = [];
  let size = 0;
  const add = (part) => {
    const bytes = typeof part === 'string' ? text(part) : part;
    chunks.push(bytes);
    size += bytes.length;
  };
  const object = (id, ...body) => {
    offsets[id] = size;
    add(`${id} 0 obj\n`);
    body.forEach(add);
    add('\nendobj\n');
  };
  add('%PDF-1.4\n');
  add(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));
  object(1, '<< /Type /Catalog /Pages 2 0 R >>');
  const first = 4;
  object(2, `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${first + i * 3} 0 R`).join(' ')}] >>`);
  // Title only. The file never names the author or the computer.
  object(3, `<< /Title ${title(name)} >>`);
  pages.forEach(({ jpeg, width, height, sheet }, i) => {
    const id = first + i * 3;
    const [w, h] = sheet.map((v) => +(v * 72).toFixed(2));
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Figure Do Q`;
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Figure ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`,
    );
    object(id + 1, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(
      id + 2,
      `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`,
      jpeg,
      '\nendstream',
    );
  });
  const table = size,
    count = offsets.length;
  add(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id++) add(String(offsets[id]).padStart(10, '0') + ' 00000 n \n');
  add(`trailer\n<< /Size ${count} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);
  const out = new Uint8Array(size);
  let at = 0;
  for (const part of chunks) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
