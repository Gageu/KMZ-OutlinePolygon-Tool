export const stem = (path) =>
  path
    .split('/')
    .pop()
    .replace(/\.[^.]+$/, '')
    .toLowerCase();
export const pathOf = (file) => file.webkitRelativePath?.split('/').slice(1).join('/') || file.name;
export const keyOf = (path) => path.normalize('NFC').toLowerCase();

export function readMessage(m) {
  if (!m.body?.trim()) throw Error('No readable plain-text body in this MSG.');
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
    .map(([k, v]) => k + ': ' + v.replace(/[\0\r\n\t]/g, ' '));
  const body = m.body
    .replace(/\r\n?|\u2028|\u2029/g, '\n')
    .replace(/\t/g, '    ')
    .replace(/\0+$/, '');
  const words = tokenize(body);
  return { headers, body, words, shingles: phrases(words), attachments: m.attachments?.length || 0 };
}

function tokenize(text) {
  return [...text.matchAll(/\S+/gu)].map(({ 0: s, index }) => ({
    start: index,
    end: index + s.length,
    key: s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ''),
  }));
}
function phrases(words) {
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
  const exact = same.filter((m) => keyOf(m.path.slice(0, -4)) === keyOf(scan.path.slice(0, -4)));
  return exact.length === 1 ? exact[0] : null;
}

// Prefer leaving ambiguous scans unpaired. Common phrases in form letters
// should never be sufficient to disambiguate several identical submissions.
export function byContent(pages, messages) {
  const seen = phrases(tokenize(pages.flatMap((p) => p.lines.map((l) => l.text)).join(' ')));
  const ranked = messages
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
    spans = [];
  for (const { lines, marks } of pages) {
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
    for (const { number, code, page, top, bottom, center, raw } of marks) {
      const hit = matched.filter((l) => l.y >= top - 4 && l.y <= bottom + 4);
      spans.push({ number, code, page, center, raw, from: hit[0]?.from, to: hit.at(-1)?.to });
    }
  }
  return { breaks, pageStarts, spans };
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

export function issue(item) {
  if (!item.layout || !item.message || item.error) return 'A readable pair is required.';
  const { body, unsupported } = item.layout;
  if (unsupported.length) return 'Font cannot reproduce some characters. Flag for follow-up.';
  if (!body.length) return 'Missing message text.';
  const used = new Set();
  for (const { number, code, first, last } of item.marks) {
    if (!/^\d{1,6}$/.test(number)) return 'Check each assignment number.';
    if (item.includeCodes && (!code || !/^[a-zA-Z][a-zA-Z0-9&/-]{0,9}$/.test(code)))
      return 'Check each abbreviation.';
    if (
      !Number.isInteger(first) ||
      !Number.isInteger(last) ||
      first < 1 ||
      last > body.length ||
      first > last
    )
      return 'Set a valid line range for each mark.';
    for (let i = first; i <= last; i++) {
      if (used.has(i)) return 'Resolve overlapping marks before approval.';
      used.add(i);
    }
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
