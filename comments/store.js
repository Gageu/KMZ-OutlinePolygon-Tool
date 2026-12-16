import { fileNumberFromPath, invalidate, issue, layout } from './model.js';
import { normalizeCrop, sanitizeMark, serializeParts } from './parts.js';

export async function hash(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function record(s) {
  const safe = (mark) => sanitizeMark(mark, s.includeCodes);
  const stable = !!s.alignment && !s.provisional;
  return {
    message: stable ? s.message?.path : undefined,
    digest: stable ? s.message?.digest : undefined,
    status: s.status,
    includeCodes: s.includeCodes,
    approvedAt: stable ? s.approvedAt : undefined,
    marks: stable ? (s.marks || []).map(safe) : [],
    alignment: stable ? { ...s.alignment, spans: s.alignment.spans.map(safe) } : undefined,
    parts: stable ? serializeParts(s) : undefined,
    fileNumber: s.fileNumber,
    notes: s.notes,
    count: s.count,
    method: stable ? s.method : undefined,
    warning: s.warning,
  };
}

export function restore(s, data, messages, font) {
  if (!data || data.includeCodes !== s.includeCodes) return false;
  const message = messages.find((m) => m.path === data.message && m.digest === data.digest);
  if (!message || !data.alignment) {
    if (!data.message) {
      s.notes = data.notes;
      s.keepFlag = data.status === 'flagged';
    }
    return false;
  }
  const built = layout(message, data.alignment, font);
  Object.assign(s, data, {
    message,
    layout: built,
    provisional: false,
    legacyAttachments: false,
    fileNumber:
      data.fileNumber !== undefined ? data.fileNumber : (s.fileNumber ?? fileNumberFromPath(s.path)),
  });

  if (Array.isArray(data.parts)) {
    let needsReplacement = false;
    s.parts = data.parts.map((part) => {
      const copy = { ...part };
      if (copy.crop) copy.crop = normalizeCrop(copy.crop);
      if (Array.isArray(copy.marks)) copy.marks = copy.marks.map((m) => sanitizeMark(m, s.includeCodes));
      if (copy.replacementName) {
        copy.replacementReady = false;
        needsReplacement = true;
      }
      return copy;
    });
    if (needsReplacement && s.status === 'approved') {
      invalidate(s, 'flagged');
      s.warning = 'Re-select the local replacement attachment file before re-approving.';
    }
  } else if (message.files?.length) {
    // Legacy v1 save on a message that has attachments: preserve edits and flag for review.
    const total = Math.max(data.count || 0, built.pages || 1);
    const hasBody = !!message.body.trim();
    s.parts = [];
    for (let p = 1; p <= total; p++) {
      s.parts.push({ scanPage: p, source: hasBody && p <= built.pages ? 'email' : 'review' });
    }
    s.legacyAttachments = true;
    const note = 'Saved before attachment support. Verify attached files and re-approve.';
    if (s.status === 'approved') {
      invalidate(s, 'flagged');
      s.warning = note;
    } else if (!s.warning) {
      s.warning = note;
    }
  } else {
    const total = Math.max(data.count || 0, 0);
    s.parts = Array.from({ length: total }, (_, i) => ({ scanPage: i + 1, source: 'email' }));
  }

  // If saved marks or characters no longer validate against the refreshed message
  // layout (e.g. after upgrading HTML/RTF extraction), return to review so the
  // reviewer can check line ranges and re-approve instead of locking the checkbox.
  if (s.status === 'approved') {
    const hasUnhydratedDocx = (s.parts || []).some(
      (p) => p.source === 'attachment' && (p.replacementKind || p.kind) === 'docx' && !p.layout,
    );
    if (!hasUnhydratedDocx) {
      const problem = issue(s);
      if (problem) {
        invalidate(s, 'ready');
        s.warning = 'Review saved marks after update: ' + problem;
      }
    }
  }

  return true;
}

let database;
export async function access(key, data) {
  database ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('comment-review', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('reviews');
    req.onerror = () => reject(req.error);
    req.onsuccess = () => resolve(req.result);
  });
  const db = await database;
  return new Promise((resolve, reject) => {
    const tx = db.transaction('reviews', data ? 'readwrite' : 'readonly');
    const records = tx.objectStore('reviews');
    const request = data ? records.put(data, key) : records.get(key);
    tx.oncomplete = () => resolve(request.result);
    tx.onabort = () => reject(tx.error);
  });
}
