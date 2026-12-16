import { hashFileBytes, readFile } from './message.js';

self.onmessage = async ({ data: { file, index, hashOnly } }) => {
  try {
    if (hashOnly) {
      self.postMessage({ result: await hashFileBytes(file) });
      return;
    }
    const result = await readFile(file, index);
    const transfer = index != null && result instanceof Uint8Array ? [result.buffer] : [];
    self.postMessage({ result }, transfer);
  } catch (e) {
    self.postMessage({ error: e.message || String(e) });
  }
};
