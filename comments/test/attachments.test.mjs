import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { createCanvas } from '@napi-rs/canvas';
import { readFile } from 'node:fs/promises';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { burn } from '@kenjiuno/msgreader/lib/Burner.js';
import { fontkit } from '../vendor/tools.js';
import {
  decompressRtf,
  extractHtmlFromRtf,
  openMessage,
  readAttachmentBytes,
  rtfToText,
} from '../message.js';
import { collectDirectory, plainText, resolveEntryFile } from '../loader.js';
import {
  align,
  approval,
  byContent,
  byName,
  fileNumberFromPath,
  invalidate,
  issue,
  layout,
  readMessage,
} from '../model.js';
import { changePart, detectedPdfMarks, hasEmailSection, initParts, needsMappingUI } from '../parts.js';
import { buildDocxPart, parseDocx, renderCroppedPdf, wordRange } from '../attachments.js';
import { hash, record, restore } from '../store.js';
import { approvedPDF, documentSheets } from '../output.js';
import { ocrAdapter, recognizePage } from '../recognize.js';

const fontData = Uint8Array.from(await readFile('vendor/body.woff'));
const font = fontkit.create(fontData);
const digits = await readFile('vendor/digits.bin');

// Minimal ZIP builder (Deflate) to construct real DOCX fixtures in tests.
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const { name, data, compress = true } of files) {
    const nameBytes = Buffer.from(name, 'utf8');
    const raw = Buffer.from(data);
    const body = compress ? deflateRawSync(raw) : raw;
    const method = compress ? 8 : 0;
    const crc = crc32(raw);

    const local = Buffer.alloc(30 + nameBytes.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(local, 30);
    locals.push(local, body);

    const central = Buffer.alloc(46 + nameBytes.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBytes.copy(central, 46);
    centrals.push(central);
    offset += local.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Uint8Array.from(Buffer.concat([...locals, cd, eocd]));
}

function buildDocx(xmlBody) {
  const docXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
    'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">' +
    '<w:body>' +
    xmlBody +
    '</w:body></w:document>';
  return buildZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/document.xml', data: docXml },
  ]);
}

async function buildTwoPagePdf() {
  const pdf = await PDFDocument.create();
  const helvetica = await pdf.embedFont(StandardFonts.Helvetica);
  const p1 = pdf.addPage([612, 792]);
  p1.drawRectangle({ x: 40, y: 500, width: 520, height: 220, color: rgb(0.95, 0.97, 0.99) });
  p1.drawText('INCLUDED TOP HALF OF EXHIBIT', { x: 60, y: 660, size: 18, font: helvetica });
  p1.drawText('Culvert sizing and wetland buffer exhibit notes.', {
    x: 60,
    y: 620,
    size: 12,
    font: helvetica,
  });
  p1.drawText('EXCLUDED BOTTOM HALF SECRET TEXT', { x: 60, y: 140, size: 18, font: helvetica });
  const p2 = pdf.addPage([612, 792]);
  p2.drawText('EXCLUDED PAGE TWO APPENDIX', { x: 60, y: 660, size: 18, font: helvetica });
  return Uint8Array.from(await pdf.save());
}

// Build a real CFB Outlook .msg binary with optional body, HTML and attachments.
function buildMsg({
  subject = 'Cedar Bend comment',
  senderName = 'Jordan Rivera',
  senderEmail = 'jordan.rivera@example.org',
  body = '',
  html = '',
  attachments = [],
}) {
  const entries = [{ name: 'Root Entry', type: 5, length: 0, children: [] }];
  const addDoc = (parentIdx, name, data) => {
    const idx = entries.length;
    entries[parentIdx].children.push(idx);
    entries.push({ name, type: 2, length: data.length, binaryProvider: () => data });
  };
  const utf16 = (s) => Uint8Array.from(Buffer.from(s, 'utf16le'));

  const rootFields = [
    ['0037', subject],
    ['0C1A', senderName],
    ['0C1F', senderEmail],
    ['007D', 'Date: Thu, 11 Jun 2026 10:00:00 -0700\r\nTo: Public Comments\r\n'],
  ];
  if (body) rootFields.push(['1000', body]);
  if (html) rootFields.push(['1013', html]);
  for (const [tag, value] of rootFields) {
    addDoc(0, '__substg1.0_' + tag + '001F', utf16(value));
  }

  attachments.forEach((att, i) => {
    const dirIdx = entries.length;
    const hex = i.toString(16).padStart(8, '0').toUpperCase();
    entries[0].children.push(dirIdx);
    entries.push({
      name: '__attach_version1.0_#' + hex,
      type: 1,
      length: 0,
      children: [],
    });
    addDoc(dirIdx, '__substg1.0_3707001F', utf16(att.name));
    if (att.mime) addDoc(dirIdx, '__substg1.0_370E001F', utf16(att.mime));
    addDoc(dirIdx, '__substg1.0_37010102', Uint8Array.from(att.bytes));
  });

  return Uint8Array.from(burn(entries));
}

const sampleDocxBytes = buildDocx(
  '<w:p><w:r><w:t>EXCLUDED INTRO PARAGRAPH NOT ON SCAN.</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Please preserve the riparian corridor along Cedar Creek </w:t></w:r>' +
    '<w:del><w:r><w:delText>DELETED TRACKED TEXT </w:delText></w:r></w:del>' +
    '<w:r><w:t>and avoid grading inside the wetland buffer.</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Second included paragraph: install wildlife friendly lighting &amp; dark sky shields.</w:t></w:r>' +
    '<mc:Fallback><w:r><w:t>DUPLICATE FALLBACK TEXT</w:t></w:r></mc:Fallback></w:p>' +
    '<w:p><w:r><w:t>EXCLUDED TRAILING PARAGRAPH FOUR.</w:t></w:r></w:p>',
);
const samplePdfBytes = await buildTwoPagePdf();
const largePhotoBytes = new Uint8Array(2 * 1024 * 1024).fill(0xab);

test('lazy MSG reader skips materializing large attachment bytes until requested on demand', () => {
  const msgBytes = buildMsg({
    body: 'Please see the attached PDF exhibit and Word comment letter.',
    attachments: [
      { name: 'LargePhoto.jpg', mime: 'image/jpeg', bytes: largePhotoBytes },
      { name: 'Exhibit.pdf', mime: 'application/pdf', bytes: samplePdfBytes },
      {
        name: 'Letter.docx',
        mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        bytes: sampleDocxBytes,
      },
      { name: 'LegacyNotes.doc', mime: 'application/msword', bytes: new Uint8Array([1, 2, 3, 4]) },
    ],
  });

  // Spy on MsgReader's underlying CFB Reader to ensure PR_ATTACH_DATA_BIN is NOT read during openMessage.
  const { reader, data } = openMessage(msgBytes.buffer);
  assert.equal(data.attachments.length, 4);
  const meta = readMessage(data);
  assert.deepEqual(
    meta.files.map((f) => [f.name, f.kind]),
    [
      ['LargePhoto.jpg', 'other'],
      ['Exhibit.pdf', 'pdf'],
      ['Letter.docx', 'docx'],
      ['LegacyNotes.doc', 'doc'],
    ],
  );
  assert.equal(meta.files[0].size, largePhotoBytes.length);

  // Verify the large attachment binary is never touched when reading only Exhibit.pdf or Letter.docx.
  const photoDataId = data.attachments[0].dataId;
  const pdfDataId = data.attachments[1].dataId;
  const origReadFileOf = reader.reader.readFileOf.bind(reader.reader);
  const accessed = [];
  reader.reader.readFileOf = (id) => {
    accessed.push(id);
    return origReadFileOf(id);
  };
  const extractedPdf = reader.getAttachment(1).content;
  assert.deepEqual(accessed, [pdfDataId]);
  assert.ok(!accessed.includes(photoDataId));
  assert.deepEqual(Uint8Array.from(extractedPdf), samplePdfBytes);

  // Also test readAttachmentBytes helper directly.
  const extractedDocx = readAttachmentBytes(msgBytes.buffer, 2);
  assert.deepEqual(extractedDocx, sampleDocxBytes);
});

test('empty-body attachment MSGs and HTML-only MSGs parse safely', () => {
  const emptyWithAtt = buildMsg({
    subject: 'Attached comment only',
    body: '',
    attachments: [{ name: 'Letter.docx', bytes: sampleDocxBytes }],
  });
  const parsedEmpty = readMessage(openMessage(emptyWithAtt.buffer).data);
  assert.equal(parsedEmpty.body, '');
  assert.equal(parsedEmpty.files.length, 1);

  const htmlOnly = buildMsg({
    subject: 'HTML message',
    body: '',
    html: '<html><head><title>Ignored</title><style>.a{color:red}</style></head><body><script>evil()</script><p>First line of HTML comment.</p><p>Second paragraph &amp; details.</p></body></html>',
  });
  const rawHtml = openMessage(htmlOnly.buffer).data;
  const extracted = plainText(rawHtml.bodyHtml);
  assert.ok(!extracted.includes('evil'));
  assert.ok(!extracted.includes('color:red'));
  assert.match(extracted, /First line of HTML comment\./);
  assert.match(extracted, /Second paragraph & details\./);
  const msgFromHtml = readMessage({ ...rawHtml, body: extracted });
  assert.ok(msgFromHtml.words.length >= 8);
});

test('first-page content matching handles cover emails with extra attachment pages while staying strict on form letters', () => {
  const cover = readMessage({
    body: 'Dear staff, please review our attached technical memorandum regarding stormwater culverts at Cedar Bend.',
    attachments: [{ name: 'Memo.pdf' }],
  });
  const other = readMessage({
    body: 'Hello team, we support the playground renovation and additional bike racks near the north library entrance.',
  });
  const formA = readMessage({
    body: 'I oppose the proposed alignment and urge the agency to select the no action alternative immediately.',
  });
  const formB = readMessage({
    body: 'I oppose the proposed alignment and urge the agency to select the no action alternative immediately.',
  });

  const scanWithAttachmentPages = [
    {
      lines: [
        { text: 'Dear staff, please review our attached technical memorandum' },
        { text: 'regarding stormwater culverts at Cedar Bend.' },
      ],
    },
    {
      lines: Array.from({ length: 20 }, (_, i) => ({
        text:
          'Unrelated appendix hydrological table row number ' +
          i +
          ' with measurements and runoff coefficients',
      })),
    },
  ];
  assert.equal(byContent(scanWithAttachmentPages, [cover, other]), cover);
  assert.equal(
    byContent(
      [
        {
          lines: [
            {
              text: 'I oppose the proposed alignment and urge the agency to select the no action alternative immediately.',
            },
          ],
        },
      ],
      [formA, formB],
    ),
    null,
  );
});

test('page mapping defaults, uncertain pages, attachment-only case, unsupported .doc blocking, and preserving edits on unaffected pages', () => {
  const msgWithFiles = readMessage(
    openMessage(
      buildMsg({
        body: 'Cover email text about Cedar Bend trail safety and crossing distances.',
        attachments: [
          { name: 'LargePhoto.jpg', bytes: new Uint8Array([1, 2]) },
          { name: 'Exhibit.pdf', bytes: samplePdfBytes },
          { name: 'LegacyNotes.doc', bytes: new Uint8Array([9, 9]) },
        ],
      }).buffer,
    ).data,
  );

  // Case 1: Scan matches only email -> photo/other attachments ignored by default!
  const emailOnlyScan = {
    path: 'comment-a.pdf',
    count: 1,
    includeCodes: false,
    message: msgWithFiles,
    analysis: [
      {
        lines: [{ text: 'Cover email text about Cedar Bend trail safety and crossing distances.' }],
        marks: [],
      },
    ],
  };
  emailOnlyScan.alignment = align(emailOnlyScan.analysis, msgWithFiles);
  emailOnlyScan.layout = layout(msgWithFiles, emailOnlyScan.alignment, font);
  emailOnlyScan.parts = initParts(emailOnlyScan);
  emailOnlyScan.marks = [];
  assert.deepEqual(emailOnlyScan.parts, [{ scanPage: 1, source: 'email' }]);
  assert.equal(needsMappingUI(emailOnlyScan), true);
  assert.equal(issue(emailOnlyScan), '');

  // Case 2: 2-page scan where page 2 has no email text anchors -> page 2 flagged as 'review' and blocks approval.
  const multiPage = {
    path: 'comment-b.pdf',
    count: 2,
    includeCodes: false,
    message: msgWithFiles,
    analysis: [
      {
        lines: [{ text: 'Cover email text about Cedar Bend trail safety and crossing distances.', y: 100 }],
        marks: [
          { page: 1, top: 90, bottom: 110, center: 0.1, number: '4', raw: '4', startPct: 10, endPct: 20 },
        ],
      },
      {
        lines: [{ text: 'Unrelated PDF figure caption text', y: 200 }],
        marks: [
          { page: 2, top: 180, bottom: 260, center: 0.25, number: '9', raw: '9', startPct: 18, endPct: 32 },
        ],
      },
    ],
  };
  multiPage.alignment = align(multiPage.analysis, msgWithFiles);
  multiPage.layout = layout(msgWithFiles, multiPage.alignment, font);
  multiPage.parts = initParts(multiPage);
  multiPage.marks = [{ first: 1, last: 1, number: '4', page: 1, center: 0.1 }];
  assert.deepEqual(
    multiPage.parts.map((p) => p.source),
    ['email', 'review'],
  );
  assert.match(issue(multiPage), /scan page 2/i);

  // Mapping page 2 to legacy .doc blocks approval and never silently omits it.
  changePart(multiPage, 2, { source: 'attachment', fileIndex: 2 });
  assert.match(issue(multiPage), /Unsupported attachment.*LegacyNotes\.doc/);
  // Email mark on page 1 is untouched!
  assert.equal(multiPage.marks.length, 1);
  assert.equal(multiPage.marks[0].number, '4');

  // Switching page 2 to Exhibit.pdf transfers page 2's OCR percentage mark while preserving page 1's edit.
  multiPage.marks[0].number = '44';
  const pdfPart = changePart(multiPage, 2, { source: 'attachment', fileIndex: 1 });
  assert.equal(pdfPart.kind, 'pdf');
  assert.equal(pdfPart.marks.length, 1);
  assert.equal(pdfPart.marks[0].startPct, 18);
  assert.equal(pdfPart.marks[0].endPct, 32);
  assert.equal(multiPage.marks[0].number, '44');

  // Case 3: Attachment-only MSG (empty body) mapped entirely to an attachment passes validation with no email sheet.
  const emptyMsg = readMessage(
    openMessage(
      buildMsg({
        body: '',
        attachments: [{ name: 'Exhibit.pdf', bytes: samplePdfBytes }],
      }).buffer,
    ).data,
  );
  const attachOnly = {
    path: 'attach-only.pdf',
    count: 1,
    includeCodes: false,
    message: emptyMsg,
    alignment: { breaks: [], pageStarts: [], spans: [], matchedPages: [] },
    marks: [],
  };
  attachOnly.layout = layout(emptyMsg, attachOnly.alignment, font);
  attachOnly.parts = initParts(attachOnly);
  assert.equal(attachOnly.parts[0].source, 'review');
  assert.match(issue(attachOnly), /scan page 1/i);
  const chosen = changePart(attachOnly, 1, { source: 'attachment', fileIndex: 0 });
  chosen.marks = [{ startPct: 10, endPct: 35, number: '12', code: 'FIRM' }];
  assert.equal(hasEmailSection(attachOnly), false);
  assert.equal(issue(attachOnly), '');
});

test('DOCX selection, clean PDF crop, multi-attachment approved PDF contents, and zero excluded text or firm codes', async () => {
  const msgBytes = buildMsg({
    subject: 'Combined comment with Word and PDF',
    body: 'Please review the attached Word letter and PDF exhibit for the Cedar Bend project.',
    attachments: [
      { name: 'LargePhoto.jpg', bytes: largePhotoBytes },
      { name: 'Letter.docx', bytes: sampleDocxBytes },
      { name: 'Exhibit.pdf', bytes: samplePdfBytes },
    ],
  });
  const msg = {
    ...readMessage(openMessage(msgBytes.buffer).data),
    path: 'Combined.msg',
    digest: await hash(msgBytes),
  };

  // Parse embedded DOCX and verify deleted/fallback XML is stripped.
  const docx = await parseDocx(readAttachmentBytes(msgBytes.buffer, 1));
  assert.equal(docx.paragraphs.length, 4);
  assert.ok(!docx.text.includes('DELETED TRACKED TEXT'));
  assert.ok(!docx.text.includes('DUPLICATE FALLBACK TEXT'));
  assert.ok(docx.text.includes('dark sky shields'));

  // OCR anchors from scan page 2 match only paragraphs 2–3 of the DOCX.
  const scanPage2 = {
    lines: [
      {
        text: 'Please preserve the riparian corridor along Cedar Creek and avoid grading inside the wetland buffer.',
        y: 120,
      },
      { text: 'Second included paragraph: install wildlife friendly lighting & dark sky shields.', y: 170 },
    ],
    marks: [
      {
        page: 2,
        top: 110,
        bottom: 130,
        center: 0.15,
        number: '19',
        raw: '19 ENV',
        code: 'ENV',
        startPct: 10,
        endPct: 22,
      },
    ],
  };
  const range = wordRange(scanPage2, docx);
  assert.equal(range.matched, true);
  assert.equal(range.fromPara, 2);
  assert.equal(range.toPara, 3);
  const selectedText = docx.text.slice(range.startChar, range.endChar);
  assert.ok(selectedText.includes('riparian corridor'));
  assert.ok(!selectedText.includes('EXCLUDED INTRO'));
  assert.ok(!selectedText.includes('EXCLUDED TRAILING'));

  // Assemble full 3-page item: Page 1 = Email, Page 2 = DOCX slice, Page 3 = PDF cropped top half only.
  const item = {
    path: 'sub/Combined.pdf',
    count: 3,
    includeCodes: false,
    message: msg,
    alignment: {
      breaks: [],
      pageStarts: [],
      matchedPages: [1],
      spans: [
        {
          page: 3,
          top: 100,
          bottom: 250,
          center: 0.2,
          number: '22',
          raw: '22',
          code: 'FIRM',
          startPct: 10,
          endPct: 28,
        },
        {
          page: 3,
          top: 400,
          bottom: 520,
          center: 0.55,
          number: '23',
          raw: '23',
          code: 'FIRM',
          startPct: 45,
          endPct: 65,
        },
      ],
    },
    marks: [{ first: 1, last: 1, number: '7', code: 'FIRM' }],
  };
  item.layout = layout(msg, item.alignment, font);
  item.parts = [
    { scanPage: 1, source: 'email' },
    {
      scanPage: 2,
      source: 'attachment',
      fileIndex: 1,
      fileName: 'Letter.docx',
      kind: 'docx',
      ...range,
      marks: [],
    },
    {
      scanPage: 3,
      source: 'attachment',
      fileIndex: 2,
      fileName: 'Exhibit.pdf',
      kind: 'pdf',
      pdfPage: 1,
      pageCount: 2,
      crop: { top: 0, bottom: 50, left: 0, right: 100 },
      marks: detectedPdfMarks(item, 3),
    },
  ];
  const docxBuilt = buildDocxPart(item.parts[1], docx, scanPage2, font);
  item.parts[1].layout = docxBuilt.layout;
  item.parts[1].alignment = docxBuilt.alignment;
  item.parts[1].marks = [{ first: 1, last: 2, number: '19', code: 'FIRM' }];

  // Verify overlapping PDF marks are rejected before approval.
  const badOverlap = {
    ...item,
    parts: [
      item.parts[0],
      item.parts[1],
      {
        ...item.parts[2],
        marks: [
          { startPct: 10, endPct: 40, number: '22' },
          { startPct: 30, endPct: 60, number: '23' },
        ],
      },
    ],
  };
  assert.match(issue(badOverlap), /overlap/i);

  // Render ONLY the cropped top 50% of PDF page 1 cleanly.
  const resolvePdf = async (part) => {
    const task = getDocument({ data: readAttachmentBytes(msgBytes.buffer, part.fileIndex) });
    try {
      const pdf = await task.promise;
      const rendered = await renderCroppedPdf(pdf, part.pdfPage, part.crop, createCanvas);
      // Cropped height must be half of full page height (aspect ratio wider than tall).
      assert.ok(rendered.width > rendered.height);
      part.rendered = rendered;
      return rendered;
    } finally {
      await task.destroy();
    }
  };
  await resolvePdf(item.parts[2]);

  assert.equal(issue(item), '');
  assert.equal(documentSheets(item, font).length, 3);
  Object.assign(item, approval(item, true));

  const outBytes = await approvedPDF(item, fontData, font, resolvePdf);
  const rawPdfAscii = Buffer.from(outBytes).toString('latin1');
  assert.ok(!rawPdfAscii.includes('EXCLUDED BOTTOM HALF'));
  assert.ok(!rawPdfAscii.includes('EXCLUDED PAGE TWO'));
  assert.ok(!rawPdfAscii.includes('FIRM'));

  const outTask = getDocument({ data: outBytes });
  const outPdf = await outTask.promise;
  assert.equal(outPdf.numPages, 3);
  const allText = [];
  const marginLabels = [];
  for (let p = 1; p <= outPdf.numPages; p++) {
    const page = await outPdf.getPage(p);
    const { items } = await page.getTextContent();
    for (const part of items) {
      if (!part.str.trim()) continue;
      allText.push(part.str);
      if (part.transform[4] > 480) marginLabels.push(part.str);
    }
  }
  await outTask.destroy();

  const joined = allText.join(' ');
  assert.ok(joined.includes('Cedar Bend project'));
  assert.ok(joined.includes('riparian corridor'));
  assert.ok(joined.includes('dark sky shields'));
  assert.ok(!joined.includes('EXCLUDED INTRO'));
  assert.ok(!joined.includes('EXCLUDED TRAILING'));
  assert.ok(!joined.includes('EXCLUDED BOTTOM HALF'));
  assert.ok(!joined.includes('EXCLUDED PAGE TWO'));
  assert.ok(!joined.includes('FIRM'));
  assert.deepEqual(marginLabels, ['7', '19', '22', '23']);

  // Verify persistence stores decisions/ranges only (never attachment bytes or firm codes).
  const saved = record(item);
  const serialized = JSON.stringify(saved);
  assert.ok(!serialized.includes('FIRM'));
  assert.ok(!serialized.includes('pngBytes'));
  assert.ok(!serialized.includes('riparian corridor'));
  assert.equal(saved.parts.length, 3);
  assert.equal(saved.parts[1].startChar, range.startChar);
  assert.equal(saved.parts[2].crop.bottom, 50);

  // Restore into a fresh item (numbers-only mode works, codes mode stays isolated).
  assert.equal(restore({ includeCodes: true }, saved, [msg], font), false);
  const reloaded = { includeCodes: false };
  assert.equal(restore(reloaded, saved, [msg], font), true);
  assert.equal(reloaded.status, 'approved');
  assert.equal(reloaded.parts[2].marks.length, 2);
  assert.equal(reloaded.parts[2].marks[0].code, undefined);
});

test('legacy v1 saves preserve prior edits and flag messages with attachments instead of silently approving', async () => {
  const msgBytes = buildMsg({
    body: 'Short email body for legacy save verification.',
    attachments: [{ name: 'Attachment.pdf', bytes: samplePdfBytes }],
  });
  const msg = {
    ...readMessage(openMessage(msgBytes.buffer).data),
    path: 'Legacy.msg',
    digest: await hash(msgBytes),
  };

  // Legacy v1 save has no parts and no matchedPages, and was previously approved.
  const v1Saved = {
    message: msg.path,
    digest: msg.digest,
    status: 'approved',
    includeCodes: false,
    approvedAt: '2026-06-01T00:00:00.000Z',
    marks: [{ first: 1, last: 1, number: '14' }],
    alignment: { breaks: [], pageStarts: [], spans: [] },
    notes: 'Keep my existing reviewer note.',
    count: 2,
    method: 'File name',
  };

  const reloaded = { includeCodes: false };
  assert.equal(restore(reloaded, v1Saved, [msg], font), true);
  assert.equal(reloaded.status, 'flagged');
  assert.equal(reloaded.approvedAt, undefined);
  assert.equal(reloaded.legacyAttachments, true);
  assert.equal(reloaded.marks[0].number, '14');
  assert.equal(reloaded.notes, 'Keep my existing reviewer note.');
  assert.equal(reloaded.parts[1].source, 'review');
  assert.match(issue(reloaded), /attached files/i);
});

test('provisional previews cannot be approved, recognizePage honors cancellation, and ocrAdapter recovers on timeout', async () => {
  const msg = readMessage({ body: 'Simple preview email text for testing provisional state.' });
  const provisional = {
    path: 'early.pdf',
    message: msg,
    layout: layout(msg, { breaks: [], pageStarts: [], spans: [] }, font),
    provisional: true,
    includeCodes: false,
    marks: [],
  };
  assert.match(issue(provisional), /Manual review/i);
  assert.throws(() => approval(provisional, true));

  // Cancellation stops recognizePage immediately without running OCR.
  const blankCanvas = createCanvas(100, 100);
  let ocrCalls = 0;
  const fakeOcr = async () => {
    ocrCalls++;
    return { text: '', blocks: [] };
  };
  const cancelled = await recognizePage(blankCanvas, 1, createCanvas, fakeOcr, digits, false, () => false);
  assert.equal(cancelled, null);
  assert.equal(ocrCalls, 0);

  // Bounded OCR timeout triggers onTimeout recovery and rejects cleanly.
  let resetCalled = false;
  const hungWorker = {
    setParameters: async () => {},
    recognize: () => new Promise(() => {}),
  };
  const adapter = ocrAdapter(hungWorker, (c) => c, {
    timeoutMs: 30,
    onTimeout: () => {
      resetCalled = true;
    },
  });
  await assert.rejects(adapter(blankCanvas, false), /timed out/i);
  assert.equal(resetCalled, true);
});

test('file number is extracted from filename, stamped on page 1 top right only, validated, and persisted', async () => {
  assert.equal(fileNumberFromPath('Comment-001.pdf'), '001');
  assert.equal(fileNumberFromPath('sub/042 - Jane Doe.pdf'), '042');
  assert.equal(fileNumberFromPath('2026-06-10_Comment-019.pdf'), '019');
  assert.equal(fileNumberFromPath('20260610_042.pdf'), '042');
  assert.equal(fileNumberFromPath('PC-7_v2.pdf'), '7');
  assert.equal(fileNumberFromPath('Letter_2026_055.pdf'), '055');
  assert.equal(fileNumberFromPath('042_AcmeConsulting.pdf'), '042');
  assert.equal(fileNumberFromPath('UnnumberedLetter.pdf'), '');

  const msgBytes = buildMsg({
    subject: 'Two-page comment with file number stamp',
    body: 'First paragraph of comment.\n\nSecond paragraph on page two.',
    attachments: [{ name: 'Letter.docx', bytes: sampleDocxBytes }],
  });
  const msg = {
    ...readMessage(openMessage(msgBytes.buffer).data),
    path: 'Comment-042.msg',
    digest: await hash(msgBytes),
  };
  const docx = await parseDocx(readAttachmentBytes(msgBytes.buffer, 0));

  const item = {
    path: 'Comment-042.pdf',
    fileNumber: fileNumberFromPath('Comment-042.pdf'),
    count: 2,
    includeCodes: false,
    message: msg,
    alignment: { breaks: [], pageStarts: [], spans: [], matchedPages: [1] },
    marks: [{ first: 1, last: 1, number: '5' }],
  };
  item.layout = layout(msg, item.alignment, font);
  item.parts = [
    { scanPage: 1, source: 'email' },
    {
      scanPage: 2,
      source: 'attachment',
      fileIndex: 0,
      fileName: 'Letter.docx',
      kind: 'docx',
      startChar: docx.paragraphs[1].start,
      endChar: docx.paragraphs[1].end,
      fromPara: 2,
      toPara: 2,
      marks: [],
    },
  ];
  const built = buildDocxPart(item.parts[1], docx, null, font);
  item.parts[1].layout = built.layout;
  item.parts[1].alignment = built.alignment;

  // Invalid characters in file number block approval.
  assert.match(issue({ ...item, fileNumber: '042\nbad' }), /file number/i);
  assert.equal(issue(item), '');

  Object.assign(item, approval(item, true));
  const outBytes = await approvedPDF(item, fontData, font);
  const outTask = getDocument({ data: outBytes });
  const outPdf = await outTask.promise;
  assert.equal(outPdf.numPages, 2);

  // Page 1 must have '042' in the top-right corner (x > 500, y > 750).
  const p1Items = (await (await outPdf.getPage(1)).getTextContent()).items.filter((t) => t.str.trim());
  const topRightP1 = p1Items.filter((t) => t.transform[4] > 500 && t.transform[5] > 750);
  assert.deepEqual(
    topRightP1.map((t) => t.str),
    ['042'],
  );

  // Page 2 must NOT repeat the top-right file number stamp.
  const p2Items = (await (await outPdf.getPage(2)).getTextContent()).items.filter((t) => t.str.trim());
  const topRightP2 = p2Items.filter((t) => t.transform[4] > 500 && t.transform[5] > 750);
  assert.deepEqual(topRightP2, []);
  await outTask.destroy();

  // Persistence preserves custom edits to fileNumber.
  item.fileNumber = '042-A';
  const saved = record(item);
  assert.equal(saved.fileNumber, '042-A');
  const reloaded = { path: 'Comment-042.pdf', includeCodes: false };
  assert.equal(restore(reloaded, saved, [msg], font), true);
  assert.equal(reloaded.fileNumber, '042-A');
});

test('collectDirectory walks nested folders lazily without calling getFile upfront and preserves relative paths', async () => {
  let getFileCalls = 0;
  const makeFile = (name) => ({
    kind: 'file',
    async getFile() {
      getFileCalls++;
      return { name };
    },
  });
  const makeDir = (entries) => ({
    kind: 'directory',
    async *entries() {
      for (const pair of entries) yield pair;
    },
  });
  const root = makeDir([
    ['Comment-001.pdf', makeFile('Comment-001.pdf')],
    ['Thumbs.db', makeFile('Thumbs.db')],
    ['notes.txt', makeFile('notes.txt')],
    [
      'sub',
      makeDir([
        ['Comment-002.PDF', makeFile('Comment-002.PDF')],
        ['Photo.jpg', makeFile('Photo.jpg')],
      ]),
    ],
  ]);

  const found = await collectDirectory(root, /\.pdf$/i);
  assert.equal(getFileCalls, 0);
  assert.deepEqual(
    found.map((e) => e.path),
    ['Comment-001.pdf', 'sub/Comment-002.PDF'],
  );

  // Lazy resolution fetches File only when requested, and caches it.
  const first = await resolveEntryFile(found[0]);
  assert.equal(first.name, 'Comment-001.pdf');
  assert.equal(getFileCalls, 1);
  await resolveEntryFile(found[0]);
  assert.equal(getFileCalls, 1);
});

test('byName matches unique file numbers across differing stems, cover emails match page 1, and RTF fallback extracts text', () => {
  const msgs = [
    { path: '001 - Jane Doe.msg' },
    { path: '2_Bob_Lee.msg' },
    { path: '003_A.msg' },
    { path: '003_B.msg' },
  ];
  assert.equal(byName({ path: '001.pdf' }, msgs), msgs[0]);
  assert.equal(byName({ path: 'Comment_002_Marked.pdf' }, msgs), msgs[1]);
  assert.equal(byName({ path: '003.pdf' }, msgs), null);

  // Short cover email ("See attached.") with attachment still recognizes page 1 as email.
  const coverMsg = readMessage({
    subject: 'Cedar Bend Trail Comments',
    senderName: 'Jordan Rivera',
    body: 'See attached.',
    attachments: [{ name: 'Letter.pdf' }],
  });
  const alignment = align(
    [
      {
        lines: [
          { text: 'From: Jordan Rivera' },
          { text: 'Subject: Cedar Bend Trail Comments' },
          { text: 'See attached.' },
        ],
        marks: [],
      },
      { lines: [{ text: 'Attached PDF page two content unrelated to cover.' }], marks: [] },
    ],
    coverMsg,
  );
  assert.deepEqual(alignment.matchedPages, [1]);

  // Uncompressed (MELA) RTF fallback extracts readable text while skipping header/htmltag/fldinst groups.
  const rawRtf =
    '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}{\\field{\\fldinst HYPERLINK "https://safelinks.example/?url=ugly"}{\\fldrslt Clean Link}} \\\'93quoted\\\'94\\par Second line\\tab tabbed.}';
  const buf = new Uint8Array(16 + rawRtf.length);
  const view = new DataView(buf.buffer);
  view.setUint32(0, rawRtf.length + 12, true);
  view.setUint32(4, rawRtf.length, true);
  view.setUint32(8, 0x414c454d, true);
  for (let i = 0; i < rawRtf.length; i++) buf[16 + i] = rawRtf.charCodeAt(i);
  const decompressed = decompressRtf(buf);
  assert.equal(decompressed, rawRtf);
  const text = rtfToText(decompressed);
  assert.match(text, /Clean Link “quoted”/);
  assert.match(text, /Second line    tabbed\./);
  assert.ok(!text.includes('HYPERLINK'));
  assert.ok(!text.includes('safelinks'));
  assert.ok(!text.includes('Arial'));

  // Outlook \fromhtml1 RTF de-encapsulates cleanly to HTML -> clean plain text with no ugly HYPERLINKs.
  const outlookHtmlRtf =
    '{\\rtf1\\ansi\\ansicpg1252\\fromhtml1{\\fonttbl{\\f0 Arial;}}' +
    '{\\*\\htmltag19 <html>}{\\*\\htmltag34 <head>}{\\*\\htmltag177 <style>p \\{ margin:0; \\}</style>}{\\*\\htmltag41 </head>}' +
    "{\\*\\htmltag50 <body>}{\\*\\htmltag64 <p>}\\htmlrtf {\\f0 \\htmlrtf0 Dear team, we\\'92re visiting " +
    '{\\*\\htmltag84 <a href="https://nam12.safelinks.protection.outlook.com/?url=https%3A%2F%2Fexample.org">' +
    '}\\htmlrtf {\\field{\\*\\fldinst{HYPERLINK "https://nam12.safelinks.protection.outlook.com/"}}{\\fldrslt\\cf1\\ul \\htmlrtf0 Cedar Bend Trail\\htmlrtf }\\htmlrtf0 \\htmlrtf }\\htmlrtf0 ' +
    '{\\*\\htmltag92 </a>} soon.\\htmlrtf\\par}\\htmlrtf0 {\\*\\htmltag72 </p>}' +
    "{\\*\\htmltag64 <p>}Second paragraph\\'96details.{\\*\\htmltag72 </p>}" +
    '{\\*\\htmltag58 </body>}{\\*\\htmltag27 </html>}}';
  const extractedHtml = extractHtmlFromRtf(outlookHtmlRtf);
  assert.match(extractedHtml, /<a href="https:\/\/nam12\.safelinks/);
  const cleanFromHtmlRtf = plainText(extractedHtml);
  assert.equal(
    cleanFromHtmlRtf,
    'Dear team, we’re visiting Cedar Bend Trail soon.\n\nSecond paragraph–details.',
  );
  assert.ok(!cleanFromHtmlRtf.includes('HYPERLINK'));
  assert.ok(!cleanFromHtmlRtf.includes('safelinks'));
  assert.ok(!cleanFromHtmlRtf.includes('margin:0'));

  // Invisible Outlook/HTML Unicode controls (&zwnj;, narrow space, em space, Symbol bullets) never falsely block approval.
  const messyMsg = readMessage({
    headers: 'Date: Wed, 10 Jun 2026 9:17\u202fAM\r\n',
    subject: 'Comment\u200c with\u2011hyphen',
    body: 'Preheader\u200c\u200d\u200b\ufeff\u00ad text.\n\uf0b7 First bullet\u2003item\n\u25cf Second bullet at 9:17\u202fAM.',
  });
  const messyLayout = layout(messyMsg, { breaks: [], pageStarts: [], spans: [] }, font);
  assert.deepEqual(messyLayout.unsupported, []);
  const messyItem = {
    path: 'Comment-009.pdf',
    fileNumber: '009',
    message: messyMsg,
    layout: messyLayout,
    alignment: { breaks: [], pageStarts: [], spans: [], matchedPages: [1] },
    marks: [{ first: 1, last: 1, number: '4' }],
    includeCodes: false,
  };
  assert.equal(issue(messyItem), '');

  // Restoring an approved item whose saved line numbers are out of range after formatting updates returns it to review.
  const shortMsg = { ...messyMsg, path: 'Short.msg', digest: 'abc123' };
  const staleApproved = {
    message: shortMsg.path,
    digest: shortMsg.digest,
    status: 'approved',
    approvedAt: '2026-06-11T00:00:00.000Z',
    includeCodes: false,
    marks: [{ first: 1, last: 99, number: '4' }],
    alignment: { breaks: [], pageStarts: [], spans: [], matchedPages: [1] },
    parts: [{ scanPage: 1, source: 'email' }],
    count: 1,
  };
  const reopened = { path: 'Short.pdf', includeCodes: false };
  assert.equal(restore(reopened, staleApproved, [shortMsg], font), true);
  assert.equal(reopened.status, 'ready');
  assert.equal(reopened.approvedAt, undefined);
  assert.match(reopened.warning, /Review saved marks/i);
});
