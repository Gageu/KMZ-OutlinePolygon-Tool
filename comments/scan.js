import { getDocument, GlobalWorkerOptions } from './vendor/pdf.mjs';
import { createWorker } from './vendor/tools.js';
import { recognizePage, ocrAdapter } from './recognize.js';

const vendor = new URL('./vendor/', import.meta.url).href;
GlobalWorkerOptions.workerSrc = vendor + 'pdf.worker.mjs';

export function makeCanvas(width, height) {
  return Object.assign(document.createElement('canvas'), { width, height });
}

async function toBytes(source) {
  if (source instanceof Uint8Array) return source.slice();
  if (source instanceof ArrayBuffer) return new Uint8Array(source.slice(0));
  return new Uint8Array(await source.arrayBuffer());
}

export async function openScan(source) {
  const task = getDocument({
    data: await toBytes(source),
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
    return { pdf, close: () => task.destroy().catch(() => {}) };
  } catch (e) {
    await task.destroy().catch(() => {});
    throw e;
  }
}

export async function withScan(source, callback) {
  const handle = await openScan(source);
  try {
    return await callback(handle.pdf);
  } finally {
    await handle.close();
  }
}

export async function render(pdf, index) {
  const page = await pdf.getPage(index);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(1530 / size.width, 3000 / size.height) });
  const result = makeCanvas(Math.floor(viewport.width), Math.floor(viewport.height));
  await page.render({ canvas: result, viewport }).promise;
  page.cleanup();
  return result;
}

const OCR_TIMEOUT_MS = 45000;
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
  const reset = () => {
    engine = null;
    worker.terminate().catch(() => {});
  };
  return { samples, ocr: ocrAdapter(worker, (c) => c, { timeoutMs: OCR_TIMEOUT_MS, onTimeout: reset }) };
}

export async function recognize(file, progress, includeCodes, shouldContinue = () => true) {
  if (!shouldContinue()) return null;
  engine ??= startOCR().catch((e) => {
    engine = null;
    throw e;
  });
  const { samples, ocr } = await engine;
  if (!shouldContinue()) return null;
  return withScan(file, async (pdf) => {
    const pages = [];
    for (let page = 1; page <= pdf.numPages; page++) {
      if (!shouldContinue()) return null;
      progress(page, pdf.numPages);
      const original = await render(pdf, page);
      try {
        if (!shouldContinue()) return null;
        const result = await recognizePage(
          original,
          page,
          makeCanvas,
          ocr,
          samples,
          includeCodes,
          shouldContinue,
        );
        if (!result || !shouldContinue()) return null;
        pages.push(result);
      } finally {
        original.width = 0;
      }
    }
    return pages;
  });
}
