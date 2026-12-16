import { layout } from './model.js';

export async function hash(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('');
}

export function record(s) {
  const safe = (mark) =>
    s.includeCodes ? mark : { ...mark, code: undefined, raw: mark.raw?.match(/^\d+$/)?.[0] };
  return {
    message: s.message?.path,
    digest: s.message?.digest,
    status: s.status,
    includeCodes: s.includeCodes,
    approvedAt: s.approvedAt,
    marks: s.marks.map(safe),
    alignment: s.alignment && { ...s.alignment, spans: s.alignment.spans.map(safe) },
    notes: s.notes,
    count: s.count,
    method: s.method,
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
  Object.assign(s, data, { message, layout: layout(message, data.alignment, font) });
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
