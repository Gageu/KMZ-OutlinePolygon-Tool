import { readMessage } from './model.js';

// One serial background reader and a separate lane for the selected MSG or
// attachment. Files cross the worker boundary as File handles, never buffers.
export function readerLane() {
  let worker,
    tail = Promise.resolve(),
    cancel,
    closed = false;
  function request(payload) {
    if (closed) return Promise.reject(Error('Batch closed.'));
    worker ??= new Worker(new URL('./messageWorker.js', import.meta.url), { type: 'module' });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => cancel('Reading this file timed out.'), 60000);
      cancel = (reason) => {
        clearTimeout(timer);
        cancel = null;
        worker?.terminate();
        worker = null;
        reject(Error(reason));
      };
      worker.onerror = (e) => cancel?.(e.message || 'File reader unavailable.');
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        cancel = null;
        if (data.error) reject(Error(data.error));
        else resolve(data.result);
      };
      worker.postMessage(payload);
    });
  }
  function enqueue(payload) {
    const result = tail.then(() => request(payload));
    tail = result.catch(() => {});
    return result;
  }
  return {
    read(file, index) {
      return enqueue({ file, index });
    },
    hash(file) {
      return enqueue({ file, hashOnly: true });
    },
    close() {
      closed = true;
      cancel?.('Batch closed.');
      worker?.terminate();
      worker = null;
    },
  };
}

export async function resolveEntryFile(entry) {
  if (!entry) return null;
  if (!entry.file && entry.handle) entry.file = await entry.handle.getFile();
  return entry.file || null;
}

// Walk a FileSystemDirectoryHandle without calling getFile() upfront so large
// folders open rapidly and keep relative paths identical to webkitdirectory.
export async function collectDirectory(directory, pattern, onProgress, isCancelled = () => false) {
  const results = [];
  let scanned = 0;
  async function walk(dir, prefix) {
    for await (const [name, handle] of dir.entries()) {
      if (isCancelled()) return;
      const rel = prefix ? prefix + '/' + name : name;
      if (handle.kind === 'directory') {
        await walk(handle, rel);
      } else if (handle.kind === 'file' && pattern.test(name)) {
        results.push({ handle, path: rel });
      }
      scanned++;
      if (scanned % 80 === 0) {
        onProgress?.(results.length);
        await new Promise((r) => setTimeout(r, 0));
      }
    }
  }
  await walk(directory, '');
  onProgress?.(results.length);
  return results;
}

export function plainText(html) {
  if (!html) return '';
  if (typeof document !== 'undefined') {
    // An inert template prevents external image requests and script execution.
    const template = document.createElement('template');
    template.innerHTML = html;
    const fragment = template.content;
    fragment.querySelectorAll('script,style,head,title,noscript').forEach((el) => el.remove());
    fragment
      .querySelectorAll('br,p,div,tr,li,h1,h2,h3,h4,h5,h6,blockquote,hr')
      .forEach((el) => el.after('\n'));
    return fragment.textContent
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }
  return html
    .replace(/<(script|style|head|title|noscript)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/?(br|p|div|tr|li|h[1-6]|blockquote|hr)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function loadMessage(entry, lane) {
  if (!entry) return Promise.resolve(null);
  if (!entry.promise) {
    entry.promise = resolveEntryFile(entry)
      .then((file) => {
        if (!file) throw Error('Original MSG file unavailable.');
        return lane.read(file);
      })
      .then((data) => {
        const fromHtml = !data.body?.trim() && !!data.html;
        if (fromHtml) data.body = plainText(data.html);
        Object.assign(entry, readMessage(data), {
          digest: data.digest,
          fromHtml,
          fromRtf: !!data.fromRtf,
        });
        return entry;
      })
      .catch((e) => {
        entry.error = e.message;
        return null;
      });
  }
  return entry.promise;
}

export async function loadAttachment(entry, index, lane) {
  const file = await resolveEntryFile(entry);
  if (!file) throw Error('Original MSG file unavailable.');
  return lane.read(file, index);
}
