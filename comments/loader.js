import { readMessage } from './model.js';

// One serial background reader and a separate lane for the selected MSG or
// attachment. Files cross the worker boundary as File handles, never buffers.
export function readerLane() {
  let worker,
    tail = Promise.resolve(),
    cancel,
    closed = false;
  function request(file, index) {
    if (closed) return Promise.reject(Error('Batch closed.'));
    worker ??= new Worker(new URL('./messageWorker.js', import.meta.url), { type: 'module' });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => cancel('Reading this MSG timed out.'), 60000);
      cancel = (reason) => {
        clearTimeout(timer);
        cancel = null;
        worker?.terminate();
        worker = null;
        reject(Error(reason));
      };
      worker.onerror = (e) => cancel?.(e.message || 'Message reader unavailable.');
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        cancel = null;
        if (data.error) reject(Error(data.error));
        else resolve(data.result);
      };
      worker.postMessage({ file, index });
    });
  }
  return {
    read(file, index) {
      const result = tail.then(() => request(file, index));
      tail = result.catch(() => {});
      return result;
    },
    close() {
      closed = true;
      cancel?.('Batch closed.');
      worker?.terminate();
      worker = null;
    },
  };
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
    entry.promise = lane
      .read(entry.file)
      .then((data) => {
        const fromHtml = !data.body?.trim() && !!data.html;
        if (fromHtml) data.body = plainText(data.html);
        Object.assign(entry, readMessage(data), { digest: data.digest, fromHtml });
        return entry;
      })
      .catch((e) => {
        entry.error = e.message;
        return null;
      });
  }
  return entry.promise;
}

export function loadAttachment(entry, index, lane) {
  if (!entry?.file) return Promise.reject(Error('Original MSG file unavailable.'));
  return lane.read(entry.file, index);
}
