import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/project.js';
import { example, trailExample } from '../src/example.js';
import { compile, wordFile } from '../src/documents.js';
import { screeningTable } from '../src/evidence.js';
import { assess } from '../src/layers.js';
import { OptimizerSession } from '../src/polygonOptimizer.js';

function screened(p) {
  const result = new OptimizerSession(p.features).compute({
    mode: p.mode,
    targetK: p.vertices,
    bufferMeters: p.buffer * 0.3048,
  });
  const checks = assess(result.ringWgs84, p.layers, p.searchMeters);
  return [result, checks.map((c) => c.hits), checks.map((c) => c.near)];
}

// Read the stored (uncompressed) entries back out of the package.
function unzip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = {};
  for (let at = 0; view.getUint32(at, true) === 0x04034b50;) {
    const size = view.getUint32(at + 18, true),
      start = at + 30 + view.getUint16(at + 26, true),
      data = start + view.getUint16(at + 28, true);
    parts[new TextDecoder().decode(bytes.subarray(at + 30, start))] = new TextDecoder().decode(
      bytes.subarray(data, data + size),
    );
    at = data + size;
  }
  return parts;
}

// Every tag closes in order, and no stray markup came from project text.
function wellFormed(name, source) {
  const open = [];
  for (const [, close, tag, empty] of source.matchAll(/<(\/?)([\w:]+)(?:\s[\w:]+="[^"<]*")*\s*(\/?)>/g))
    if (close) assert.equal(open.pop(), tag, name);
    else if (!empty) open.push(tag);
  assert.deepEqual(open, [], name);
  assert.doesNotMatch(source.replace(/<(\/?)([\w:]+)(?:\s[\w:]+="[^"<]*")*\s*(\/?)>/g, ''), /[<>]/, name);
}

test('Word drafts carry real headings, page numbers and figure descriptions', () => {
  const p = createProject({ ...example() });
  p.name = 'North & "South" <reach>';
  const parts = unzip(wordFile(compile(p, ...screened(p)), { f1: { bytes: new Uint8Array([0xff, 0xd8]), ratio: 1.6 } }));
  for (const name of Object.keys(parts)) if (/\.(xml|rels)$/.test(name)) wellFormed(name, parts[name]);

  assert.ok(Object.hasOwn(parts, 'word/media/image1.jpg'));
  const body = parts['word/document.xml'];
  assert.match(body, /<w:pStyle w:val="Title"\/>/);
  assert.match(body, /<w:pStyle w:val="Heading1"\/><\/w:pPr><w:r><w:t[^>]*>Project overview</);
  assert.match(body, /<w:pStyle w:val="Heading2"\/><\/w:pPr><w:r><w:t[^>]*>Applicability and lead agency</);
  assert.match(body, /descr="Figure 1, [^"]*North &amp; &quot;South&quot; &lt;reach&gt;/);
  assert.match(body, /<w:tblHeader\/>/);
  for (const level of [1, 2])
    assert.match(
      parts['word/styles.xml'],
      new RegExp(
        `w:styleId="Heading${level}"><w:name w:val="heading ${level}"/>.*?w:outlineLvl w:val="${level - 1}"`,
      ),
    );
  // Every style the body names is defined.
  for (const [, id] of body.matchAll(/<w:pStyle w:val="(\w+)"/g))
    assert.ok(parts['word/styles.xml'].includes(`w:styleId="${id}"`), id);
  assert.match(parts['word/footer1.xml'], / PAGE .* NUMPAGES /);
  // Every relationship the body uses points to a file in the package.
  const targets = Object.fromEntries(
    [...parts['word/_rels/document.xml.rels'].matchAll(/Id="(\w+)"[^>]*Target="([^"]+)"/g)].map((m) => [
      m[1],
      m[2],
    ]),
  );
  for (const [, id] of body.matchAll(/r:(?:embed|id)="(\w+)"/g)) assert.ok(parts['word/' + targets[id]], id);
  assert.doesNotMatch(parts['docProps/core.xml'], /creator|lastModifiedBy/);
});

test('The results table lists every layer with matches and limits', () => {
  const p = createProject({ ...trailExample() });
  const [result, hits, near] = screened(p);
  const [{ rows, widths }] = screeningTable(p, result, hits, near);
  assert.equal(rows.length, p.layers.length + 1);
  assert.ok(rows.every((r) => r.length === widths.length));
  assert.equal(
    widths.reduce((a, b) => a + b),
    100,
  );
  assert.match(rows[0][2], /^Additional within /);
  const row = (name) => rows.find((r) => r[0] === name);
  assert.equal(row('Flood zones')[1], '1 of 1');
  assert.match(row('Flood zones')[3], /\(overlap\)/);
  assert.match(row('Wetlands')[3], /\(\d.* ft\)/);
  assert.equal(row('Wildlife habitat')[3], 'No mapped match');

  p.searchMeters = 0;
  const [plain] = screeningTable(p, result, hits, []);
  assert.deepEqual(plain.rows[0], ['Reference layer', 'Overlapping', 'Matches', 'Notes and limits']);

  // A long list names the first few and says how many are left.
  const many = Array.from({ length: 9 }, (_, i) => ({ name: 'Feature ' + (i + 1) }));
  const [long] = screeningTable(p, result, [many, [], []], []);
  assert.match(long.rows[1][2], /Feature 6 \(overlap\)\nand 3 more$/);
  assert.deepEqual(screeningTable(p, null, [], []), []);
});
