import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { readFile, writeFile } from 'node:fs/promises';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { createWorker } from 'tesseract.js';
import { MsgReader, fontkit } from '../vendor/tools.js';
import {
  align,
  approval,
  byContent,
  byName,
  exportable,
  invalidate,
  issue,
  layout,
  readMessage,
} from '../model.js';
import { record, restore, hash } from '../store.js';
import { approvedPDF, sheet, writeApproved } from '../output.js';
import { recognizePage, ocrAdapter } from '../recognize.js';

const fontData = Uint8Array.from(await readFile('vendor/body.woff'));
const font = fontkit.create(fontData);
const digits = await readFile('vendor/digits.bin');
const messages = await Promise.all(
  [1, 2, 3].map(async (i) => {
    const path = 'Comment-00' + i + '.msg';
    const data = Uint8Array.from(await readFile('samples/' + path));
    return { ...readMessage(new MsgReader(data.buffer).getFileData()), path, digest: await hash(data) };
  }),
);
const blank = { breaks: [], spans: [], pageStarts: [] };
const example = () => ({
  path: 'a/one.pdf',
  message: messages[0],
  layout: layout(messages[0], blank, font),
  alignment: blank,
  includeCodes: false,
  status: 'ready',
  marks: [{ first: 1, last: 2, number: '012', raw: '012 FIRM', code: 'FIRM' }],
});

test('ambiguous names, content matching and unreadable messages', () => {
  assert.equal(byName({ path: 'comment-001.PDF' }, messages), messages[0]);
  assert.equal(byName({ path: 'Comment-001.pdf' }, [messages[0], messages[0]]), null);
  const pages = [{ lines: [{ text: messages[1].body }] }];
  assert.equal(byContent(pages, messages), messages[1]);
  assert.equal(byContent(pages, [...messages, messages[1]]), null);
  assert.throws(() => readMessage({ body: '  ' }));
  assert.deepEqual(
    readMessage({ body: 'Hello', recipients: [{ recipType: 'bcc', email: 'hidden' }] }).headers,
    [],
  );
});

test('review required, invalid ranges, overlap, flags and edits prevent export', async () => {
  const s = example();
  assert.throws(() => approval(s, false));
  await assert.rejects(approvedPDF(s, fontData, font), /Approval/);
  for (const bad of [{ first: 0 }, { first: 3 }, { last: 999 }, { number: '7 TR' }]) {
    assert.throws(() => approval({ ...s, marks: [{ ...s.marks[0], ...bad }] }, true));
  }
  assert.match(issue({ ...s, marks: s.marks.concat(s.marks) }), /overlap/);
  Object.assign(s, approval(s, true));
  assert.throws(() => exportable([s, { ...s, path: 'A/ONE.PDF' }]));
  assert.deepEqual(exportable([s, example()]), [s]);
  invalidate(s, 'flagged');
  assert.equal(s.approvedAt, undefined);
  assert.deepEqual(exportable([s]), []);
});

test('numbers only ignores stale firm fields, keeps approvals separate and checks MSG contents', () => {
  const s = example();
  Object.assign(s, approval(s, true));
  assert.equal(sheet(s, 1, font).labels[0].text, '012');
  const saved = record(s);
  assert.ok(!JSON.stringify(saved).includes('FIRM'));
  assert.equal(restore({ includeCodes: true }, saved, messages, font), false);
  assert.equal(
    restore({ includeCodes: false }, saved, [{ ...messages[0], digest: 'different' }], font),
    false,
  );
  const reloaded = { includeCodes: false };
  assert.equal(restore(reloaded, saved, messages, font), true);
  assert.equal(reloaded.approvedAt, s.approvedAt);
  assert.equal(sheet({ ...s, includeCodes: true }, 1, font).labels[0].text, '012 FIRM');
  assert.match(
    issue({ ...s, includeCodes: true, marks: [{ first: 1, last: 2, number: '1' }] }),
    /abbreviation/,
  );
});

test('folder writer preserves paths, skips unapproved files and refuses a nonempty folder', async () => {
  const saved = [];
  function directory(path = '') {
    return {
      async *values() {
        yield* saved;
      },
      async getDirectoryHandle(name) {
        return directory(path + name + '/');
      },
      async getFileHandle(name, options) {
        if (!options) throw new DOMException('Missing', 'NotFoundError');
        return {
          createWritable: async () => ({ write: async () => saved.push(path + name), close: async () => {} }),
        };
      },
    };
  }
  const s = example();
  Object.assign(s, approval(s, true));
  const items = [s, { ...s, path: 'b/one.pdf' }, example()];
  const run = () =>
    writeApproved(
      directory(),
      items,
      () => new Uint8Array(),
      () => {},
    );
  assert.equal(await run(), 2);
  assert.deepEqual(saved, ['a/one.pdf', 'b/one.pdf']);
  await assert.rejects(run(), /empty/);
});

test('image-only scans, deskew, adjacent marks, MSG alignment and searchable PDF output', async (t) => {
  const worker = await createWorker('eng', 1, { langPath: './vendor', cacheMethod: 'none' });
  t.after(() => worker.terminate());
  const ocr = ocrAdapter(worker, (c) => c.toBuffer('image/png'));
  const ranges = [
    [
      [5, 5],
      [9, 12],
      [13, 14],
    ],
    [
      [4, 6],
      [8, 8],
      [9, 10],
    ],
    [
      [4, 5],
      [7, 8],
      [9, 9],
    ],
  ];
  const labels = [
    ['7', '12', '8'],
    ['21', '4', '5'],
    ['3', '15', '9'],
  ];
  let correct = 0;
  for (const [i, message] of messages.entries()) {
    const path = message.path.replace('.msg', '.pdf');
    const task = getDocument({ data: Uint8Array.from(await readFile('samples/' + path)) });
    const pdf = await task.promise;
    const pages = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const page = await pdf.getPage(p);
      assert.equal((await page.getTextContent()).items.length, 0);
      const canvas = createCanvas(1530, 1980);
      await page.render({ canvas, viewport: page.getViewport({ scale: 2.5 }) }).promise;
      pages.push(await recognizePage(canvas, p, createCanvas, ocr, digits));
    }
    await task.destroy();
    assert.equal(byContent(pages, messages), message);
    const alignment = align(pages, message);
    const draft = layout(message, alignment, font);
    assert.deepEqual(
      draft.marks.map((m) => [m.first, m.last]),
      ranges[i],
    );
    assert.equal(draft.pages, pages.length);
    if (i === 2) {
      assert.ok(pages[0].angle > 0.02 && pages[1].angle < -0.02);
      assert.deepEqual(
        draft.marks.map((m) => m.page),
        [1, 2, 2],
      );
      assert.deepEqual(
        draft.marks.map((m) => draft.body[m.first - 1].page),
        [1, 2, 2],
      );
    }
    for (const [j, m] of draft.marks.entries()) {
      assert.equal(m.code, undefined);
      assert.match(m.raw, /^\d*$/);
      if (m.number === labels[i][j]) correct++;
      // Simulated human correction. Deliberately leave a stale code to test output isolation.
      m.number = labels[i][j];
      m.code = 'FIRM';
    }
    const item = { path, message, layout: draft, marks: draft.marks, includeCodes: false };
    Object.assign(item, approval(item, true));
    const bytes = await approvedPDF(item, fontData, font);
    if (process.env.WRITE_EXAMPLE && i === 2) await writeFile('vendor/example.pdf', bytes);
    const output = getDocument({ data: bytes });
    const digital = await output.promise;
    assert.equal(digital.numPages, pages.length);
    const body = [],
      numbers = [];
    for (let p = 1; p <= digital.numPages; p++) {
      const page = await digital.getPage(p);
      const { items } = await page.getTextContent();
      for (const part of items) {
        if (!part.str.trim()) continue;
        if (part.transform[4] > 480) numbers.push(part.str);
        if (part.transform[4] === 44) body.push(part.str);
      }
    }
    const compact = (s) => s.replace(/\s/g, '');
    assert.deepEqual(numbers, labels[i]);
    assert.equal(compact(body.join('')), compact(message.headers.join('') + message.body));
    await output.destroy();
  }
  t.diagnostic(correct + ' of 9 number suggestions correct before simulated review');
  assert.ok(correct >= 5);
});
