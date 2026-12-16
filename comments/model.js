import { attachmentParts, effectiveKind, hasEmailSection, normalizeCrop } from './parts.js';

export const stem = (path) =>
  path
    .split('/')
    .pop()
    .replace(/\.[^.]+$/, '')
    .toLowerCase();
export const pathOf = (file) => file.webkitRelativePath?.split('/').slice(1).join('/') || file.name;
export const keyOf = (path) => path.normalize('NFC').toLowerCase();

export function fileNumberFromPath(path) {
  const base = String(path || '')
    .split('/')
    .pop()
    .replace(/\.[^.]+$/, '');
  const cleaned = base
    .replace(/(?<!\d)(?:19|20)\d{2}[-_.]\d{1,2}[-_.]\d{1,2}(?!\d)/g, ' ')
    .replace(/(?<!\d)(?:19|20)\d{6}(?!\d)/g, ' ');
  const matches = [...cleaned.matchAll(/\d+/g)].map((m) => m[0]);
  if (!matches.length) return '';
  if (matches.length > 1 && /^(?:19|20)\d{2}$/.test(matches[0])) return matches[1];
  return matches[0];
}

export function normalizeText(text) {
  return String(text || '')
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/\0+$/g, '')
    .replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ')
    .replace(/[\u2010-\u2012]/g, '-')
    .replace(/\u2015/g, '—')
    .replace(/[\uf0b7\uf0a7\uf076\uf0d8\u25aa\u25ab\u25cf\u25cb\u25a0\u25a1\u2023\u2043]/g, '•');
}

export function readMessage(m) {
  if (!m.body?.trim() && !m.attachments?.length) throw Error('No readable body in this MSG.');
  const header = (name) =>
    m.headers?.replace(/\r?\n[ \t]+/g, ' ').match(new RegExp('^' + name + ': *(.*)$', 'im'))?.[1];
  const headers = [
    [
      'From',
      [m.senderName, m.senderSmtpAddress || m.senderEmail].filter(Boolean).join(' ') || header('From'),
    ],
    ['Sent', header('Date') || m.clientSubmitTime || m.messageDeliveryTime],
    [
      'To',
      header('To') ||
        m.recipients
          ?.filter((r) => r.recipType === 'to')
          .map((r) => r.smtpAddress || r.email || r.name)
          .join(', '),
    ],
    ['Cc', header('Cc')],
    ['Subject', m.subject || header('Subject')],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => k + ': ' + normalizeText(v).replace(/[\0\r\n\t]/g, ' '));
  const body = normalizeText(m.body || '');
  const words = tokenize(body);
  const files = (m.attachments || []).map((a, i) => {
    const name = a.name || a.fileName || a.fileNameShort || 'Attachment ' + (i + 1) + (a.extension || '');
    const kind =
      a.kind ||
      (/\.pdf$/i.test(name) || a.attachMimeTag === 'application/pdf'
        ? 'pdf'
        : /\.docx$/i.test(name) || a.attachMimeTag?.endsWith('wordprocessingml.document')
          ? 'docx'
          : /\.doc$/i.test(name) || a.attachMimeTag === 'application/msword'
            ? 'doc'
            : 'other');
    return { index: a.index ?? i, name, kind, size: a.size ?? a.contentLength };
  });
  return { headers, body, words, shingles: phrases(words), files };
}

export function tokenize(text) {
  return [...text.matchAll(/\S+/gu)].map(({ 0: s, index }) => ({
    start: index,
    end: index + s.length,
    key: s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''),
  }));
}
export function phrases(words) {
  const result = new Map();
  for (let i = 0; i + 2 < words.length; i++) {
    const key = words
      .slice(i, i + 3)
      .map((w) => w.key)
      .join(' ');
    result.set(key, result.has(key) ? -1 : i);
  }
  return result;
}

export function byName(scan, messages) {
  const same = messages.filter((m) => stem(m.path) === stem(scan.path));
  if (same.length === 1) return same[0];
  if (same.length > 1) {
    const exact = same.filter((m) => keyOf(m.path.slice(0, -4)) === keyOf(scan.path.slice(0, -4)));
    return exact.length === 1 ? exact[0] : null;
  }
  const num = fileNumberFromPath(scan.path);
  if (!num) return null;
  const byExactNum = messages.filter((m) => fileNumberFromPath(m.path) === num);
  if (byExactNum.length === 1) return byExactNum[0];
  if (byExactNum.length > 1) return null;
  const target = Number(num);
  if (!Number.isFinite(target)) return null;
  const byValue = messages.filter((m) => {
    const other = fileNumberFromPath(m.path);
    return other && Number(other) === target;
  });
  return byValue.length === 1 ? byValue[0] : null;
}

// Prefer leaving ambiguous scans unpaired. Common phrases in form letters
// should never be sufficient to disambiguate several identical submissions.
export function byContent(pages, messages) {
  // A short cover email may be followed by many unrelated attachment pages.
  return matchText(pages.slice(0, 1), messages) || (pages.length > 1 ? matchText(pages, messages) : null);
}
function matchText(pages, messages) {
  const seen = phrases(tokenize(pages.flatMap((p) => p.lines.map((l) => l.text)).join(' ')));
  const ranked = messages
    .filter((message) => message.shingles)
    .map((message) => {
      let hits = 0;
      for (const phrase of message.shingles.keys()) if (seen.has(phrase)) hits++;
      return { message, hits, score: (2 * hits) / (seen.size + message.shingles.size || 1) };
    })
    .sort((a, b) => b.score - a.score);
  const best = ranked[0];
  return best?.hits >= 5 && best.score > 0.35 && best.score - (ranked[1]?.score || 0) > 0.1
    ? best.message
    : null;
}

// An OCR line votes for its position in the original word sequence. Use
// unique phrases as anchors, never OCR text as a replacement for MSG text.
export function align(pages, message) {
  const { words, shingles } = message;
  let cursor = 0;
  const breaks = [],
    pageStarts = [],
    spans = [],
    matchedPages = [];
  for (const [index, { lines, marks }] of pages.entries()) {
    const matched = [];
    for (const line of lines) {
      const tokens = tokenize(line.text);
      if (!tokens.length) continue;
      const votes = new Map();
      for (const [phrase, index] of phrases(tokens)) {
        const pos = shingles.get(phrase);
        if (index < 0 || pos == null || pos < 0) continue;
        const start = pos - index;
        if (start >= cursor) votes.set(start, (votes.get(start) || 0) + 1);
      }
      let start = [...votes.keys()].sort((a, b) => votes.get(b) - votes.get(a))[0];
      if (
        start == null &&
        tokens.length <= 3 &&
        tokens.some((t) => t.key.length > 1) &&
        tokens.every((t, i) => words[cursor + i]?.key === t.key)
      )
        start = cursor;
      if (start == null || start >= words.length) continue;
      const last = Math.min(words.length, start + tokens.length) - 1;
      const from = words[start].start,
        to = words[last].end;
      if (!matched.length) pageStarts.push(from);
      breaks.push(from, to);
      matched.push({ ...line, from, to });
      cursor = last + 1;
    }
    if (matched.length) {
      matchedPages.push(index + 1);
    } else if (index === 0 && message.body?.trim()) {
      const pageWords = new Set(lines.flatMap((l) => tokenize(l.text).map((t) => t.key)).filter(Boolean));
      const bodyKeys = message.words.map((w) => w.key).filter((k) => k.length >= 2);
      const headerKeys = new Set(
        (message.headers || [])
          .flatMap((h) => tokenize(h.replace(/^[^:]+:/, '')).map((t) => t.key))
          .filter((k) => k.length >= 3),
      );
      let headerHits = 0;
      for (const k of headerKeys) if (pageWords.has(k)) headerHits++;
      const shortBodyHit =
        bodyKeys.length > 0 && bodyKeys.length <= 6 && bodyKeys.every((k) => pageWords.has(k));
      if (shortBodyHit || headerHits >= 2) matchedPages.push(1);
    }
    for (const { number, code, page, top, bottom, center, raw, startPct, endPct } of marks) {
      const hit = matched.filter((l) => l.y >= top - 4 && l.y <= bottom + 4);
      spans.push({
        number,
        code,
        page,
        center,
        raw,
        startPct,
        endPct,
        from: hit[0]?.from,
        to: hit.at(-1)?.to,
      });
    }
  }
  return { breaks, pageStarts, spans, matchedPages };
}

export function layout(message, alignment, font) {
  const rows = [],
    unsupported = new Set();
  let page = 1,
    y = 53;
  const startPage = () => {
    page++;
    y = 53;
  };
  const pageStarts = new Set(alignment.pageStarts.slice(1));
  const breaks = new Set(alignment.breaks);
  function add(text, offset, heading = false) {
    if (!text.trim()) {
      y += 13;
      return;
    }
    if (!heading && pageStarts.has(offset) && rows.length) startPage();
    let width = 0,
      segment = '',
      pos = offset;
    const flush = () => {
      if (segment.trim()) {
        if (y > 744) startPage();
        rows.push({ text: segment.trimEnd(), page, y, heading, start: pos, end: pos + segment.length });
        y += 15;
      }
      pos += segment.length;
      width = 0;
      segment = '';
    };
    for (const match of text.matchAll(/\S+\s*|\s+/gu)) {
      let wordWidth = 0;
      for (const ch of match[0]) {
        const code = ch.codePointAt(0);
        if (!font.hasGlyphForCodePoint(code)) unsupported.add(ch);
        wordWidth += (font.glyphForCodePoint(code).advanceWidth * 10) / font.unitsPerEm;
      }
      if (width + wordWidth > 425) flush();
      for (const ch of match[0]) {
        const advance = (font.glyphForCodePoint(ch.codePointAt(0)).advanceWidth * 10) / font.unitsPerEm;
        if (width + advance > 425) flush();
        segment += ch;
        width += advance;
      }
    }
    flush();
  }
  for (const header of message.headers) add(header, 0, true);
  y += 14;
  let start = 0;
  for (let i = 0; i <= message.body.length; i++) {
    const newline = i === message.body.length || message.body[i] === '\n';
    if (!newline && !breaks.has(i)) continue;
    const piece = message.body.slice(start, i);
    const leading = piece.length - piece.trimStart().length;
    if (piece.trim()) add(piece.trimStart(), start + leading);
    else if (newline && (i === 0 || message.body[i - 1] === '\n')) y += 13;
    start = i + Number(newline);
  }
  const body = rows.filter((r) => !r.heading);
  body.forEach((r, i) => (r.id = i + 1));
  const marks = alignment.spans.map(({ from, to, ...mark }) => ({
    ...mark,
    first: body.find((r) => r.start === from)?.id || 0,
    last: body.findLast((r) => r.end === to)?.id || 0,
  }));
  return { rows, body, pages: page, marks, unsupported: [...unsupported] };
}

function validateLineMarks(marks, lineCount, includeCodes, context = '') {
  const prefix = context ? context + ': ' : '';
  const used = new Set();
  for (const { number, code, first, last } of marks || []) {
    if (!/^\d{1,6}$/.test(number)) return prefix + 'Check each assignment number.';
    if (includeCodes && (!code || !/^[a-zA-Z][a-zA-Z0-9&/-]{0,9}$/.test(code)))
      return prefix + 'Check each abbreviation.';
    if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last > lineCount || first > last)
      return prefix + 'Set a valid line range for each mark.';
    for (let i = first; i <= last; i++) {
      if (used.has(i)) return prefix + 'Resolve overlapping marks before approval.';
      used.add(i);
    }
  }
  return '';
}

function validatePdfMarks(marks, includeCodes, context) {
  const ranges = [];
  for (const { number, code, startPct, endPct } of marks || []) {
    if (!/^\d{1,6}$/.test(number)) return context + ': Check each assignment number.';
    if (includeCodes && (!code || !/^[a-zA-Z][a-zA-Z0-9&/-]{0,9}$/.test(code)))
      return context + ': Check each abbreviation.';
    if (
      !Number.isInteger(startPct) ||
      !Number.isInteger(endPct) ||
      startPct < 0 ||
      endPct > 100 ||
      startPct >= endPct
    )
      return context + ': Set a valid vertical percentage range (0–100) for each mark.';
    ranges.push([startPct, endPct]);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  for (let i = 1; i < ranges.length; i++) {
    if (ranges[i][0] < ranges[i - 1][1]) return context + ': Resolve overlapping marks before approval.';
  }
  return '';
}

export function issue(item) {
  if (!item.layout || !item.message || item.error) return 'A readable pair is required.';
  if (item.loading) return 'Loading selected message or attachment…';
  if (item.provisional) return 'Wait for recognition or choose Manual review first.';
  if (item.legacyAttachments) return 'Check attached files before re-approving this saved review.';
  const stamp = String(item.fileNumber ?? '').trim();
  if (stamp && !/^[A-Za-z0-9._#\-/ ]{1,32}$/.test(stamp))
    return 'Check the top-right file number (use letters, digits, -, _, ., #, /).';

  const parts = item.parts || [];
  const unresolved = parts.find((p) => p.source === 'review');
  if (unresolved)
    return 'Choose a source for scan page ' + unresolved.scanPage + ' (or skip it) before approval.';

  const attached = attachmentParts(item);
  for (const part of attached) {
    const label = 'Scan p. ' + part.scanPage;
    if (part.loading) return label + ': Loading attachment…';
    if (part.error) return label + ': ' + part.error;
    const kind = effectiveKind(part);
    if (kind !== 'pdf' && kind !== 'docx') {
      return (
        label +
        ': Unsupported attachment (' +
        (part.fileName || 'file') +
        '). Load a local clean PDF or DOCX, or flag for follow-up.'
      );
    }
    if (part.replacementName && !part.replacementReady) {
      return label + ': Re-select local replacement file (' + part.replacementName + ') before approval.';
    }
    if (kind === 'pdf') {
      const p = Number(part.pdfPage);
      if (!Number.isInteger(p) || p < 1 || (part.pageCount && p > part.pageCount))
        return label + ': Choose a valid PDF page number.';
      const crop = normalizeCrop(part.crop);
      if (crop.top >= crop.bottom || crop.left >= crop.right)
        return label + ': Crop bounds must have top < bottom and left < right.';
      const markError = validatePdfMarks(part.marks, item.includeCodes, label);
      if (markError) return markError;
    } else if (kind === 'docx') {
      if (!part.layout)
        return label + ': Load and select text from ' + (part.replacementName || part.fileName) + '.';
      if (part.layout.unsupported.length)
        return label + ': Font cannot reproduce some characters in this Word attachment. Flag for follow-up.';
      if (!part.layout.body.length) return label + ': Selected Word text is empty.';
      const markError = validateLineMarks(part.marks, part.layout.body.length, item.includeCodes, label);
      if (markError) return markError;
    }
  }

  const includeEmail = hasEmailSection(item);
  if (!includeEmail && !attached.length)
    return 'Include at least one email or attachment page before approval.';

  if (includeEmail) {
    const { body, unsupported } = item.layout;
    if (unsupported.length)
      return (
        'Font cannot reproduce some characters (' +
        unsupported.slice(0, 5).join(' ') +
        '). Flag for follow-up.'
      );
    if (!body.length && !attached.length) return 'Missing message text.';
    const emailError = validateLineMarks(item.marks, body.length, item.includeCodes);
    if (emailError) return emailError;
  }
  return '';
}

export function approval(item, checked) {
  if (!checked || issue(item)) throw Error(issue(item) || 'Confirm the scan and every mark first.');
  return { status: 'approved', approvedAt: new Date().toISOString() };
}

export function invalidate(item, status = 'ready') {
  item.status = status;
  delete item.approvedAt;
}

export function exportable(items) {
  const selected = items.filter((s) => s.status === 'approved');
  const paths = new Set();
  for (const item of selected) {
    if (!item.approvedAt || issue(item)) throw Error('Check approval for ' + item.path);
    const path = keyOf(item.path);
    if (paths.has(path) || path.split('/').some((s) => !s || s === '..' || s === '.' || s.includes('\\')))
      throw Error('Conflicting output path: ' + path);
    paths.add(path);
  }
  return selected;
}
