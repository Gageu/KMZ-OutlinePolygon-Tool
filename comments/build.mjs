import { build } from 'esbuild';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import mnist from 'mnist';
import { descriptor } from './ink.js';

await mkdir('vendor', { recursive: true });
const files = {
  'pdfjs-dist/build/pdf.min.mjs': 'pdf.mjs',
  'pdfjs-dist/build/pdf.worker.min.mjs': 'pdf.worker.mjs',
  'pdfjs-dist/wasm': 'wasm',
  'pdfjs-dist/standard_fonts': 'fonts',
  'pdfjs-dist/cmaps': 'cmaps',
  'tesseract.js/dist/worker.min.js': 'worker.min.js',
  'tesseract.js/dist/worker.min.js.LICENSE.txt': 'worker.min.js.LICENSE.txt',
  'tesseract.js-core/tesseract-core-lstm.wasm.js': 'core.js',
  '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz': 'eng.traineddata.gz',
  '@fontsource/noto-sans/files/noto-sans-latin-400-normal.woff': 'body.woff',
  '@fontsource/noto-sans/LICENSE': 'font-license.txt',
  'mnist/LICENSE': 'mnist-license.txt',
};
for (const [src, dest] of Object.entries(files)) {
  await cp('node_modules/' + src, 'vendor/' + dest, { recursive: true });
}
// Keep redistribution notices with the static browser bundle.
const notices = [];
const { dependencies } = JSON.parse(await readFile('package.json', 'utf8'));
const packages = new Set(Object.keys(dependencies).filter((name) => name !== 'esbuild'));
for (const name of packages) {
  const dir = 'node_modules/' + name;
  const pkg = JSON.parse(await readFile(dir + '/package.json', 'utf8'));
  for (const child of Object.keys(pkg.dependencies || {})) packages.add(child);
  const license = (await readdir(dir)).find((f) => /^licen[cs]e([.-]|$)/i.test(f));
  const info = license ? await readFile(dir + '/' + license, 'utf8') : pkg.homepage || pkg.repository?.url;
  notices.push([name + ' ' + pkg.version, pkg.license, pkg.author?.name || pkg.author, info].join('\n'));
}
await writeFile('vendor/THIRD-PARTY.txt', notices.join('\n\n--------------------\n\n'));
await build({
  stdin: {
    contents: `
      import reader from '@kenjiuno/msgreader';
      export const MsgReader = reader;
      export { PDFDocument, rgb } from 'pdf-lib';
      export { default as fontkit } from '@pdf-lib/fontkit';
      export { createWorker } from 'tesseract.js';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: 'esm',
  minify: true,
  outfile: 'vendor/tools.js',
  banner: { js: "import {Buffer} from './buffer.js';" },
  external: ['stream'],
});
await build({
  stdin: { contents: `export {Buffer} from 'buffer/';`, resolveDir: process.cwd() },
  bundle: true,
  format: 'esm',
  outfile: 'vendor/buffer.js',
});
// Store only compact, normalized digit features, interleaved 0 through 9.
const features = [];
for (let i = 0; i < 500; i++) {
  for (let n = 0; n < 10; n++) features.push(...descriptor(mnist[n].get(i), 28, 28));
}
await writeFile('vendor/digits.bin', Uint8Array.from(features));
