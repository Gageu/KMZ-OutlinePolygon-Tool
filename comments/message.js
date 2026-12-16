import { MsgReader } from './vendor/tools.js';
import { hash } from './store.js';

// msgreader 1.29 installs a no-op property observer that materializes every
// stream, even PR_ATTACH_DATA_BIN. Disable that observer for document streams
// only. The library still records dataId and length for lazy getAttachment.
export function openMessage(bytes) {
  const reader = new MsgReader(bytes);
  const decode = reader.fieldsDataDocument;
  reader.fieldsDataDocument = function (config, entry, fields) {
    return decode.call(this, { ...config, propertyObserver: undefined }, entry, fields);
  };
  const data = reader.getFileData();
  if (data.error) throw Error(data.error);
  return { reader, data };
}

export function readAttachmentBytes(bytes, index) {
  const { reader, data: m } = openMessage(bytes);
  const attachment = m.attachments?.[index];
  if (
    attachment?.dataId == null &&
    !(attachment?.innerMsgContent && typeof attachment?.folderId === 'number')
  ) {
    throw Error('This embedded file cannot be read.');
  }
  const content = reader.getAttachment(index)?.content;
  if (!content) throw Error('This embedded file has no content.');
  const view = content instanceof Uint8Array ? content : new Uint8Array(content);
  return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength ? view : view.slice();
}

export async function hashFileBytes(file) {
  return hash(await file.arrayBuffer());
}

const RTF_DICT =
  '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript ' +
  '\\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n' +
  '\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';

export function decompressRtf(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.length < 16) return '';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const compSize = view.getUint32(0, true);
  const rawSize = view.getUint32(4, true);
  const magic = view.getUint32(8, true);
  const end = Math.min(bytes.length, compSize + 4);
  if (magic === 0x414c454d) {
    return new TextDecoder('latin1').decode(bytes.subarray(16, Math.min(bytes.length, 16 + rawSize)));
  }
  if (magic !== 0x75465a4c || rawSize > 20 * 1024 * 1024) return '';
  const dict = new Uint8Array(4096);
  for (let i = 0; i < RTF_DICT.length; i++) dict[i] = RTF_DICT.charCodeAt(i);
  let writePos = RTF_DICT.length;
  const out = new Uint8Array(rawSize);
  let outPos = 0;
  let src = 16;
  while (src < end && outPos < rawSize) {
    const control = bytes[src++];
    for (let bit = 0; bit < 8 && src < end && outPos < rawSize; bit++) {
      if ((control >> bit) & 1) {
        if (src + 1 >= end) break;
        const ref = (bytes[src] << 8) | bytes[src + 1];
        src += 2;
        const offset = ref >> 4;
        const len = (ref & 0x0f) + 2;
        if (offset === (writePos & 4095)) {
          src = end;
          break;
        }
        for (let k = 0; k < len && outPos < rawSize; k++) {
          const b = dict[(offset + k) & 4095];
          out[outPos++] = b;
          dict[writePos++ & 4095] = b;
        }
      } else {
        const b = bytes[src++];
        out[outPos++] = b;
        dict[writePos++ & 4095] = b;
      }
    }
  }
  return new TextDecoder('latin1').decode(out.subarray(0, outPos));
}

const win1252 = new TextDecoder('windows-1252');
function decodeWin1252Hex(hex) {
  return win1252.decode(Uint8Array.of(parseInt(hex, 16)));
}

function decodeHtmlBytes(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return win1252.decode(bytes);
  }
}

// MS-OXRTFEX de-encapsulation: Outlook stores original HTML inside \fromhtml1
// RTF using {\*\htmltagN ...} groups and \htmlrtf ... \htmlrtf0 wrappers.
// Extracting the HTML and passing it to plainText() avoids ugly HYPERLINK
// field instructions and preserves clean paragraph and link formatting.
export function extractHtmlFromRtf(rtf) {
  if (!rtf || !/\\fromhtml\d*\b/i.test(rtf.slice(0, 2048))) return '';
  const skipGroups = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'listtable',
    'listoverridetable',
    'generator',
    'mhtmltag',
    'fldinst',
    'datafield',
    'xmlnstbl',
    'themedata',
    'colorschememapping',
    'datastore',
    'latentstyles',
  ]);
  let out = '';
  let depth = 0;
  let skipDepth = 0;
  let htmlTagDepth = 0;
  let inHtmlRtf = false;
  let uc = 1;
  const ucStack = [];

  for (let i = 0; i < rtf.length; i++) {
    const ch = rtf[i];
    if (ch === '{') {
      depth++;
      ucStack.push(uc);
      if (!skipDepth) {
        if (rtf.slice(i + 1, i + 3) === '\\*') {
          const tagMatch = rtf.slice(i + 3).match(/^\\htmltag\d* ?/i);
          if (tagMatch) {
            if (!htmlTagDepth) htmlTagDepth = depth;
            i += 2 + tagMatch[0].length;
          } else {
            skipDepth = depth;
          }
        } else {
          const dest = rtf
            .slice(i + 1)
            .match(/^\\([a-z]+)/i)?.[1]
            ?.toLowerCase();
          if (dest && skipGroups.has(dest)) skipDepth = depth;
        }
      }
    } else if (ch === '}') {
      if (skipDepth === depth) skipDepth = 0;
      if (htmlTagDepth === depth) htmlTagDepth = 0;
      depth = Math.max(0, depth - 1);
      uc = ucStack.pop() ?? 1;
    } else if (ch === '\r' || ch === '\n') {
      continue;
    } else if (ch === '\\') {
      const next = rtf[i + 1];
      if (!next) break;
      const emit = !skipDepth && (htmlTagDepth > 0 || !inHtmlRtf);
      if (next === '\\' || next === '{' || next === '}') {
        if (emit) out += next;
        i++;
      } else if (next === '~') {
        if (emit) out += '\u00a0';
        i++;
      } else if (next === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          if (emit) out += decodeWin1252Hex(hex);
          i += 3;
        }
      } else {
        const m = rtf.slice(i + 1).match(/^([a-z]+)(-?\d+)? ?/i);
        if (!m) {
          i++;
          continue;
        }
        const word = m[1].toLowerCase();
        const param = m[2] != null ? parseInt(m[2], 10) : null;
        i += m[0].length;
        if (word === 'htmlrtf') {
          inHtmlRtf = param !== 0;
        } else if (word === 'uc' && param != null) {
          uc = Math.max(0, param);
        } else if (emit) {
          if (word === 'par' || word === 'line') out += '\n';
          else if (word === 'tab') out += '\t';
          else if (word === 'u' && param != null) {
            const code = param < 0 ? param + 65536 : param;
            out += String.fromCodePoint(code);
            let skipped = 0;
            while (skipped < uc && i + 1 < rtf.length) {
              if (rtf[i + 1] === '\\' && rtf[i + 2] === "'") i += 4;
              else i++;
              skipped++;
            }
          }
        }
      }
    } else if (!skipDepth && (htmlTagDepth > 0 || !inHtmlRtf)) {
      out += ch;
    }
  }
  return out.trim();
}

export function rtfToText(rtf) {
  if (!rtf) return '';
  const skipGroups = new Set([
    'fonttbl',
    'colortbl',
    'stylesheet',
    'info',
    'pict',
    'object',
    'listtable',
    'listoverridetable',
    'generator',
    'mhtmltag',
    'htmlrtf',
    'fldinst',
    'datafield',
    'xmlnstbl',
    'themedata',
    'colorschememapping',
    'datastore',
    'latentstyles',
    'bkmkstart',
    'bkmkend',
    'xe',
    'tc',
    'rxe',
  ]);
  let out = '';
  let depth = 0;
  let skipDepth = 0;
  let inHtmlRtf = false;
  let uc = 1;
  const ucStack = [];
  for (let i = 0; i < rtf.length; i++) {
    const ch = rtf[i];
    if (ch === '{') {
      depth++;
      ucStack.push(uc);
      if (!skipDepth) {
        if (rtf.slice(i + 1, i + 3) === '\\*') {
          const dest = rtf
            .slice(i + 3)
            .match(/^\\([a-z]+)/i)?.[1]
            ?.toLowerCase();
          if (dest === 'htmltag') {
            const tagChunk = rtf.slice(i, rtf.indexOf('}', i) + 1);
            if (/<\s*(br|\/p|\/div|\/tr|\/li)\b/i.test(tagChunk)) out += '\n';
          }
          skipDepth = depth;
        } else {
          const dest = rtf
            .slice(i + 1)
            .match(/^\\([a-z]+)/i)?.[1]
            ?.toLowerCase();
          if (dest && skipGroups.has(dest)) skipDepth = depth;
        }
      }
    } else if (ch === '}') {
      if (skipDepth === depth) skipDepth = 0;
      depth = Math.max(0, depth - 1);
      uc = ucStack.pop() ?? 1;
    } else if (ch === '\r' || ch === '\n') {
      continue;
    } else if (ch === '\\') {
      const next = rtf[i + 1];
      if (!next) break;
      if (next === '\\' || next === '{' || next === '}') {
        if (!skipDepth && !inHtmlRtf) out += next;
        i++;
      } else if (next === '~') {
        if (!skipDepth && !inHtmlRtf) out += ' ';
        i++;
      } else if (next === "'") {
        const hex = rtf.slice(i + 2, i + 4);
        if (/^[0-9a-fA-F]{2}$/.test(hex)) {
          if (!skipDepth && !inHtmlRtf) out += decodeWin1252Hex(hex);
          i += 3;
        }
      } else {
        const m = rtf.slice(i + 1).match(/^([a-z]+)(-?\d+)? ?/i);
        if (!m) {
          i++;
          continue;
        }
        const word = m[1].toLowerCase();
        const param = m[2] != null ? parseInt(m[2], 10) : null;
        i += m[0].length;
        if (word === 'htmlrtf') {
          inHtmlRtf = param !== 0;
        } else if (word === 'uc' && param != null) {
          uc = Math.max(0, param);
        } else if (!skipDepth && !inHtmlRtf) {
          if (word === 'par' || word === 'line') out += '\n';
          else if (word === 'tab') out += '    ';
          else if (word === 'u' && param != null) {
            const code = param < 0 ? param + 65536 : param;
            out += String.fromCodePoint(code);
            // Skip fallback ANSI characters following \uN
            let skipped = 0;
            while (skipped < uc && i + 1 < rtf.length) {
              if (rtf[i + 1] === '\\' && rtf[i + 2] === "'") i += 4;
              else i++;
              skipped++;
            }
          }
        }
      }
    } else if (!skipDepth && !inHtmlRtf) {
      out += ch;
    }
  }
  return out
    .replace(/\u00a0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function readFile(file, index) {
  const bytes = await file.arrayBuffer();
  if (index != null) return readAttachmentBytes(bytes, index);
  const { data: m } = openMessage(bytes);
  const {
    body,
    headers,
    subject,
    senderName,
    senderEmail,
    senderSmtpAddress,
    clientSubmitTime,
    messageDeliveryTime,
  } = m;
  let html = body?.trim() ? '' : m.bodyHtml || (m.html ? decodeHtmlBytes(m.html) : '');
  let rtfText = '';
  if (!body?.trim() && !html && m.compressedRtf) {
    try {
      const rtf = decompressRtf(m.compressedRtf);
      html = extractHtmlFromRtf(rtf);
      if (!html) rtfText = rtfToText(rtf);
    } catch {}
  }
  const attachments = (m.attachments || []).map((a, i) => {
    const name = a.fileName || a.fileNameShort || a.name || 'Attachment ' + (i + 1) + (a.extension || '');
    const kind =
      /\.pdf$/i.test(name) || a.attachMimeTag === 'application/pdf'
        ? 'pdf'
        : /\.docx$/i.test(name) || a.attachMimeTag?.endsWith('wordprocessingml.document')
          ? 'docx'
          : /\.doc$/i.test(name) || a.attachMimeTag === 'application/msword'
            ? 'doc'
            : 'other';
    return { index: i, name, kind, size: a.contentLength };
  });
  return {
    digest: await hash(bytes),
    body: body?.trim() ? body : rtfText,
    fromRtf: !body?.trim() && !html && !!rtfText,
    html,
    headers,
    subject,
    senderName,
    senderEmail,
    senderSmtpAddress,
    clientSubmitTime,
    messageDeliveryTime,
    attachments,
    recipients: (m.recipients || []).map(({ recipType, smtpAddress, email, name }) => ({
      recipType,
      smtpAddress,
      email,
      name,
    })),
  };
}
