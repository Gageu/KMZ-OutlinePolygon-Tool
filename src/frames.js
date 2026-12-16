// Rectangles are percentages [left, top, width, height] of the selected sheet.
// Drawing order follows the array, with the interactive map always on top.
export const reportFrame = {
  name: 'Report exhibit',
  font: 'Arial',
  accent: '#163b57',
  elements: [
    { type: 'text', rect: [5, 1.6, 90, 3.5], text: '{{project}}', align: 'center', size: 22, bold: true },
    { type: 'text', rect: [5, 5, 90, 2.8], text: 'Environmental review', align: 'center', size: 17 },
    { type: 'box', rect: [3, 8.8, 94, 76.8] },
    { type: 'map', rect: [3.2, 9.1, 93.6, 76.2] },
    { type: 'logo', rect: [3, 86.6, 15, 8.6] },
    { type: 'legend', rect: [20, 86.6, 46, 8.6], columns: 2, size: 15 },
    { type: 'text', rect: [68, 86, 29, 4], text: 'Figure {{figure}}', align: 'right', bold: true, size: 22 },
    { type: 'text', rect: [68, 90.2, 29, 5], text: '{{title}}', align: 'right', size: 19 },
  ],
};
const supported = ['text', 'map', 'box', 'legend', 'logo', 'background', 'inset'];
export const fonts = ['Arial', 'Calibri', 'Georgia', 'Times New Roman', 'Verdana', 'Segoe UI'];
const rgb = (value) => typeof value === 'string' && /^#[a-f0-9]{6}$/i.test(value);
export function validateFrame(frame) {
  if (frame === undefined) return;
  if (frame?.siteColor !== undefined && !rgb(frame.siteColor)) throw Error('Invalid site color.');
  if (
    !frame ||
    !Array.isArray(frame.elements) ||
    frame.elements.length > 80 ||
    typeof frame.name !== 'string' ||
    !fonts.includes(frame.font) ||
    !rgb(frame.accent) ||
    frame.elements.filter((e) => e.type === 'map').length !== 1
  )
    throw Error('Use a named frame with a supported font, accent color and one map.');
  for (const el of frame.elements) {
    if (
      !supported.includes(el.type) ||
      !Array.isArray(el.rect) ||
      el.rect.length !== 4 ||
      !el.rect.every((n) => Number.isFinite(n) && n >= 0)
    )
      throw Error('Invalid frame element or rectangle.');
    const [x, y, w, h] = el.rect;
    if (
      !w ||
      !h ||
      x + w > 100.001 ||
      y + h > 96.001 ||
      (el.type === 'map' && (w < 30 || h < 30)) ||
      (el.type === 'text' && typeof el.text !== 'string') ||
      (el.align !== undefined && !['left', 'right', 'center'].includes(el.align)) ||
      (el.color !== undefined && !rgb(el.color)) ||
      (el.size !== undefined && !(Number.isFinite(el.size) && el.size >= 8 && el.size <= 80)) ||
      (el.columns !== undefined && !(Number.isInteger(el.columns) && el.columns > 0 && el.columns <= 5))
    )
      throw Error('Check element bounds and styles. Reserve the bottom 4% for source credits.');
  }
}

export function checkImage(src) {
  if (
    src !== undefined &&
    (typeof src !== 'string' ||
      src.length > 16e6 ||
      !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(src))
  )
    throw Error('Only embedded PNG or JPEG artwork up to 12 MB is supported.');
}
export async function decodeImages(data) {
  const images = {};
  for (const role of ['background', 'logo', 'inset', 'plate', 'raster']) {
    const src = role === 'plate' ? data.plate : role === 'raster' ? data.raster?.src : data.figure[role];
    checkImage(src);
    if (!src) continue;
    const image = new Image();
    image.src = src;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 40e6)
      throw Error('Reduce the image to under 40 megapixels.');
    images[role] = image;
  }
  return images;
}
export async function readImage(file) {
  if (file.size > 12e6) throw Error('Select an image up to 12 MB.');
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
export function drawImage(ctx, img, x, y, w, h) {
  const scale = Math.min(w / img.width, h / img.height);
  const iw = img.width * scale,
    ih = img.height * scale;
  ctx.drawImage(img, x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
}
export function rectangle(item, w, h) {
  return item.rect.map((v, i) => Math.round((v * (i % 2 ? h : w)) / 100));
}
export function drawFrame(c, w, h, p, images, legend) {
  const { frame, title, date, number, credit } = p.figure;
  const fields = { project: p.name, location: p.location, title, date, figure: number, credit };
  const draw = {
    text(el, x, y, w, h) {
      const label = el.text.replace(/\{\{(\w+)\}\}/g, (s, k) => (Object.hasOwn(fields, k) ? fields[k] : s));
      c.textAlign = el.align || 'left';
      c.textBaseline = 'middle';
      c.fillStyle = el.color || frame.accent;
      c.font = `${el.bold ? 'bold' : 'normal'} ${Math.min(h, el.size || 18)}px "${frame.font}"`;
      c.fillText(label, x + (el.align === 'right' ? w : el.align === 'center' ? w / 2 : 0), y + h / 2, w);
    },
    box(el, x, y, w, h) {
      c.strokeStyle = el.color || frame.accent;
      c.lineWidth = 2;
      c.strokeRect(x, y, w, h);
    },
    background(el, x, y, w, h) {
      if (images.background) c.drawImage(images.background, x, y, w, h);
    },
    logo(el, x, y, w, h) {
      if (images.logo) drawImage(c, images.logo, x, y, w, h);
    },
    inset(el, x, y, w, h) {
      if (images.inset) drawImage(c, images.inset, x, y, w, h);
    },
    legend(el, ...rect) {
      if (!images.plate && p.figure.legend !== false) legend(...rect, el.columns || 1, el.size || 16);
    },
    map(el, ...rect) {
      if (images.plate) drawImage(c, images.plate, ...rect);
    },
  };
  for (const el of frame.elements) {
    c.save();
    draw[el.type](el, ...rectangle(el, w, h));
    c.restore();
  }
}
