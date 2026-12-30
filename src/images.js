// Pictures inside a project: photos, logos and finished maps. Each is stored once
// as a data URL and referred to by id, so figures and templates can share one.
export function checkImage(src) {
  if (
    src !== undefined &&
    (typeof src !== 'string' ||
      src.length > 16e6 ||
      !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+=*$/.test(src))
  )
    throw Error('Only embedded PNG or JPEG artwork up to 12 MB is supported.');
}
export function validateImages(images) {
  if (!images || typeof images !== 'object' || Array.isArray(images)) throw Error('Invalid project images.');
  for (const [id, image] of Object.entries(images)) {
    if (!/^\w+$/.test(id) || typeof image?.src !== 'string' || typeof image.name !== 'string')
      throw Error('Invalid project image.');
    checkImage(image.src);
  }
}

// Decoded pictures, kept for the open project. Undo brings back the same source
// text, so a picture is only ever decoded once.
const decoded = new Map();
export const picture = (src) => decoded.get(src);
export const forgetPictures = () => decoded.clear();
export async function decode(src) {
  checkImage(src);
  if (decoded.has(src)) return decoded.get(src);
  const image = new Image();
  image.src = src;
  try {
    await image.decode();
  } catch {
    throw Error('This picture could not be read. Save it again as a PNG or JPEG.');
  }
  if (image.naturalWidth * image.naturalHeight > 40e6) throw Error('Reduce the image to under 40 megapixels.');
  decoded.set(src, image);
  return image;
}
export async function decodeProject(p) {
  const sources = Object.values(p.images || {}).map((i) => i.src);
  if (p.raster?.src) sources.push(p.raster.src);
  await Promise.all(sources.map(decode));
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
// The size to keep a picture at: sharp in print at the size it is shown.
export function printSize(width, height, inches, dpi = 300) {
  const longest = Math.max(1, Math.round(inches * dpi));
  const scale = Math.min(1, longest / Math.max(width, height));
  return [Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale))];
}
// Reduce a photo to print quality. Redrawing it also turns it upright and leaves
// out details the camera saved, such as where the photo was taken.
export async function readPhoto(file, inches = 11) {
  if (file.size > 60e6) throw Error('Select an image up to 60 MB.');
  if (!/^image\/(png|jpeg)$/.test(file.type)) throw Error(`${file.name} is not a PNG or JPEG image.`);
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw Error(`${file.name} could not be read as a picture.`);
  }
  const [width, height] = printSize(bitmap.width, bitmap.height, inches);
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = [width, height];
  const c = canvas.getContext('2d');
  c.imageSmoothingQuality = 'high';
  c.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  // Drawings and logos keep sharp edges and see-through parts as PNG.
  if (file.type === 'image/png') {
    const png = canvas.toDataURL('image/png');
    if (png.length < 6e6) return png;
    c.globalCompositeOperation = 'destination-over';
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, width, height);
  }
  return canvas.toDataURL('image/jpeg', 0.88);
}

// Where a picture lands in a rectangle: whole inside it, or filling it.
export function placeImage(image, [x, y, w, h], fit = 'contain') {
  const [iw, ih] = [image.naturalWidth || image.width, image.naturalHeight || image.height];
  const scale = Math[fit === 'cover' ? 'max' : 'min'](w / iw, h / ih);
  return [x + (w - iw * scale) / 2, y + (h - ih * scale) / 2, iw * scale, ih * scale];
}
