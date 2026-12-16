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
  const html = body?.trim() ? '' : m.bodyHtml || (m.html && new TextDecoder().decode(m.html));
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
    body,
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
