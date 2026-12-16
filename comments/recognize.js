import { skew, strokes, handwritten } from './ink.js';

// Canvas and OCR adapters allow the same pipeline to run in fixture tests.
export async function recognizePage(
  original,
  page,
  canvas,
  ocr,
  samples,
  includeCodes = false,
  shouldContinue = () => true,
) {
  if (!shouldContinue()) return null;
  const { width: w, height: h } = original;
  const image = (c) => c.getContext('2d').getImageData(0, 0, c.width, c.height);
  const angle = skew(image(original));
  const copy = canvas(w, h);
  const ctx = copy.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-angle);
  ctx.drawImage(original, -w / 2, -h / 2);
  ctx.restore();
  const marks = strokes(image(copy));
  for (const mark of marks) {
    if (!shouldContinue()) return null;
    const { top, bottom, right } = mark;
    const height = Math.round(Math.max(0.042 * w, Math.min(bottom - top, 0.094 * w)));
    const crop = canvas(Math.ceil(0.16 * w), height);
    const cropCtx = crop.getContext('2d');
    cropCtx.fillStyle = 'white';
    cropCtx.fillRect(0, 0, crop.width, height);
    cropCtx.drawImage(copy, -right - Math.ceil(0.003 * w), -Math.round((top + bottom - height) / 2));
    const { number, end } = handwritten(image(crop), samples);
    // In numbers-only mode try the isolated left group first. Never retain
    // the full OCR string of a firm label in the assignment or review record.
    if (!includeCodes && end) cropCtx.fillRect(end, 0, crop.width - end, height);
    const recognized = await ocr(crop, includeCodes ? 'label' : 'digits', shouldContinue);
    if (!recognized || !shouldContinue()) return null;
    const raw = (recognized.text || '').trim().toUpperCase();
    mark.page = page;
    mark.number = raw.match(/^\D*?(\d+)/)?.[1] || number;
    mark.raw = includeCodes ? raw : mark.number;
    if (includeCodes) mark.code = raw.replace(/^[^A-Z]*\d+[\s.:-]*/, '').replace(/[^A-Z]/g, '');
    mark.center = (top + bottom) / 2 / h;
    mark.startPct = Math.floor((top * 100) / h);
    mark.endPct = Math.ceil((bottom * 100) / h);
  }
  if (!shouldContinue()) return null;
  // Remove marginal ink from the text OCR pass only, one band at a time.
  for (const { x, top, bottom } of marks) ctx.fillRect(x - 5, top - 14, w - x + 5, bottom - top + 28);
  const full = await ocr(copy, false, shouldContinue);
  if (!full || !shouldContinue()) return null;
  const lines = (full.blocks || [])
    .flatMap((b) => b.paragraphs.flatMap((p) => p.lines))
    .map(({ text, bbox }) => ({ text: text.trim(), page, y: (bbox.y0 + bbox.y1) / 2 }))
    .sort((a, b) => a.y - b.y);
  return { lines, marks, angle };
}

export function ocrAdapter(worker, encode, { timeoutMs = 0, onTimeout } = {}) {
  // Manual re-pairing or a change of batch may overlap background processing.
  // Keep each parameter change together with the request that uses it.
  let pending = Promise.resolve();
  async function read(canvas, label, shouldContinue) {
    if (shouldContinue && !shouldContinue()) return null;
    const work = (async () => {
      await worker.setParameters({
        tessedit_pageseg_mode: label ? '7' : '6',
        tessedit_char_whitelist:
          label === 'digits'
            ? '0123456789'
            : label
              ? '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz -'
              : '',
      });
      if (shouldContinue && !shouldContinue()) return null;
      return (await worker.recognize(encode(canvas), {}, label ? { text: true } : { blocks: true })).data;
    })();
    if (!timeoutMs) return work;
    let timer;
    try {
      return await Promise.race([
        work,
        new Promise((_, reject) => {
          timer = setTimeout(() => {
            onTimeout?.();
            reject(Error('OCR timed out on this page.'));
          }, timeoutMs);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  return (canvas, label, shouldContinue) => {
    const job = pending.then(() => read(canvas, label, shouldContinue));
    pending = job.catch(() => {});
    return job;
  };
}
