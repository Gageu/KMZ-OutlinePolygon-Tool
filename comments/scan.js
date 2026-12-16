import { getDocument, GlobalWorkerOptions } from './vendor/pdf.mjs';
import { createWorker } from './vendor/tools.js';
import { recognizePage, ocrAdapter } from './recognize.js';

const vendor = new URL('./vendor/', import.meta.url).href;
GlobalWorkerOptions.workerSrc = vendor + 'pdf.worker.mjs';
function canvas(width, height) {
  return Object.assign(document.createElement('canvas'), { width, height });
}
export async function withScan(file, callback) {
  const task = getDocument({
    data: await file.arrayBuffer(),
    wasmUrl: vendor + 'wasm/',
    cMapUrl: vendor + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: vendor + 'fonts/',
    useSystemFonts: false,
    isEvalSupported: false,
  });
  task.onPassword = () => task.destroy();
  try {
    const pdf = await task.promise;
    return await callback(pdf);
  } finally {
    await task.destroy();
  }
}

export async function render(pdf, index) {
  const page = await pdf.getPage(index);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(1530 / size.width, 3000 / size.height) });
  const result = canvas(Math.floor(viewport.width), Math.floor(viewport.height));
  await page.render({ canvas: result, viewport }).promise;
  page.cleanup();
  return result;
}

let engine;
async function startOCR() {
  const samples = new Uint8Array(await (await fetch(vendor + 'digits.bin')).arrayBuffer());
  const worker = await createWorker('eng', 1, {
    workerPath: vendor + 'worker.min.js',
    corePath: vendor + 'core.js',
    langPath: vendor,
    workerBlobURL: false,
    cacheMethod: 'none',
    errorHandler: () => {},
  });
  return { samples, ocr: ocrAdapter(worker, (c) => c) };
}

export async function recognize(file, progress, includeCodes) {
  engine ??= startOCR();
  const { samples, ocr } = await engine;
  return withScan(file, async (pdf) => {
    const pages = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      progress(page, pdf.numPages);
      const original = await render(pdf, page);
      pages.push(await recognizePage(original, page, canvas, ocr, samples, includeCodes));
      original.width = 0;
    }
    return pages;
  });
}
