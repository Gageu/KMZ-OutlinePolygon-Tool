import { collectDirectory, loadAttachment, loadMessage, readerLane, resolveEntryFile } from './loader.js';
import {
  attachmentParts,
  changePart,
  detectedPdfMarks,
  effectiveKind,
  filterInitialEmailMarks,
  hasEmailSection,
  initParts,
  needsMappingUI,
  normalizeCrop,
  sanitizeMark,
  syncPartsCount,
} from './parts.js';
import {
  buildDocxPart,
  clearSource,
  paragraphBounds,
  paragraphsForChars,
  parseDocx,
  renderCroppedPdf,
  renderPart,
  sourceDocument,
  wordRange,
} from './attachments.js';
import { fontkit } from './vendor/tools.js';
import { icon } from '../src/icons.js';
import {
  pathOf,
  fileNumberFromPath,
  byName,
  byContent,
  align,
  layout,
  issue,
  invalidate,
  approval,
  exportable,
} from './model.js';
import { makeCanvas, openScan, withScan, render, recognize } from './scan.js';
import { record, restore, hash, access } from './store.js';
import { documentSheets, fileStamp, sheet, approvedPDF, writeApproved } from './output.js';

const $ = (selector) => document.querySelector(selector);
const collator = new Intl.Collator(undefined, { numeric: true });
const supportsDirPicker = typeof window.showDirectoryPicker === 'function';
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const fontData = new Uint8Array(await (await fetch('./vendor/body.woff')).arrayBuffer());
const font = fontkit.create(fontData);
const states = {
  waiting: 'Queued',
  reading: 'Reading',
  ready: 'To review',
  flagged: 'Follow-up',
  unpaired: 'Pair needed',
  error: 'Unreadable',
  approved: 'Approved',
};
let batch,
  current,
  active = null,
  zoom = 100,
  view = 0,
  drag = null,
  pending = 0,
  storageError = false,
  previewCleanup = null,
  ensureScanPage = null,
  wordPickerPart = null;

const busy = $('#busy'),
  filter = $('#filter'),
  jump = $('#jump'),
  pair = $('#pair'),
  check = $('#checked'),
  wordPicker = $('#wordPicker');

function alertUser(message) {
  $('#alert').textContent = message;
  $('#alert').hidden = false;
}
$('#alert').onclick = () => ($('#alert').hidden = true);
busy.oncancel = (e) => e.preventDefault();
function activity(title, detail = '') {
  $('#activity').textContent = title;
  $('#step').textContent = detail;
  if (!busy.open) busy.showModal();
}
function failedSave() {
  storageError = true;
  $('#saved').textContent = 'Autosave unavailable';
  alertUser('Browser storage unavailable. Keep this tab open and save approved PDFs before leaving.');
}
async function save(s) {
  if (!s.key || s.provisional || ['waiting', 'reading'].includes(s.status) || batch?.demo) return;
  pending++;
  $('#saved').textContent = 'Saving…';
  try {
    await access(s.key, record(s));
  } catch {
    failedSave();
  } finally {
    pending--;
    if (!pending && !storageError) $('#saved').textContent = 'Saved locally';
  }
}
window.addEventListener('beforeunload', (e) => {
  if (pending || (storageError && batch)) {
    e.preventDefault();
    e.returnValue = true;
  }
});

const pickedDirs = { messages: null, scans: null };
const dirScanToken = { messages: 0, scans: 0 };

function syncPickerMode() {
  const filesMode = $('#pickFiles').checked;
  const useNativeDir = supportsDirPicker && !filesMode;
  $('#dirPickers').hidden = !useNativeDir;
  $('#filePickers').hidden = useNativeDir;
  for (const [id, accept] of [
    ['#messages', '.msg'],
    ['#scans', '.pdf'],
  ]) {
    const el = $(id);
    el.required = !useNativeDir;
    if (!useNativeDir) {
      el.value = '';
      if (filesMode) {
        el.removeAttribute('webkitdirectory');
        el.accept = accept;
      } else {
        el.setAttribute('webkitdirectory', '');
        el.removeAttribute('accept');
      }
    }
  }
}
syncPickerMode();

async function pickFolder(kind) {
  const isMsg = kind === 'messages';
  const infoEl = $(isMsg ? '#msgDirInfo' : '#scanDirInfo');
  const pattern = isMsg ? /\.msg$/i : /\.pdf$/i;
  const unit = isMsg ? '.msg' : '.pdf';
  try {
    const dir = await window.showDirectoryPicker({
      mode: 'read',
      id: isMsg ? 'comment-messages' : 'comment-scans',
    });
    const token = ++dirScanToken[kind];
    infoEl.textContent = 'Scanning ' + dir.name + '…';
    const entries = await collectDirectory(
      dir,
      pattern,
      (count) => {
        if (dirScanToken[kind] === token)
          infoEl.textContent = 'Scanning ' + dir.name + '… (' + count + ' ' + unit + ' found)';
      },
      () => dirScanToken[kind] !== token,
    );
    if (dirScanToken[kind] !== token) return;
    pickedDirs[kind] = { name: dir.name, entries };
    infoEl.textContent =
      dir.name + ' · ' + entries.length + ' ' + unit + ' file' + (entries.length === 1 ? '' : 's');
  } catch (e) {
    if (e.name !== 'AbortError') alertUser(e.message || 'Could not open folder.');
  }
}
$('#pickMsgDir').onclick = () => pickFolder('messages');
$('#pickScanDir').onclick = () => pickFolder('scans');

$('#begin').onclick = $('#open').onclick = () => {
  syncPickerMode();
  $('#folders').showModal();
};
$('#cancel').onclick = () => $('#folders').close();
$('#pickFiles').onchange = syncPickerMode;
$('#folders form').onsubmit = (e) => {
  e.preventDefault();
  const useNativeDir = supportsDirPicker && !$('#pickFiles').checked;
  if (useNativeDir) {
    const msgEntries = pickedDirs.messages?.entries || [];
    const scanEntries = pickedDirs.scans?.entries || [];
    if (!msgEntries.length || !scanEntries.length) {
      alertUser('Choose both an MSG folder and a scanned PDF folder with at least one matching file each.');
      return;
    }
    $('#folders').close();
    start(msgEntries, scanEntries, false);
    return;
  }
  $('#folders').close();
  start(
    [...$('#messages').files].filter((f) => /\.msg$/i.test(f.name)),
    [...$('#scans').files].filter((f) => /\.pdf$/i.test(f.name)),
    false,
  );
};
$('#sample').onclick = async () => {
  try {
    const files = async (ext) =>
      Promise.all(
        [1, 2, 3].map(async (n) => {
          const name = 'Comment-00' + n + '.' + ext;
          const response = await fetch('./samples/' + name);
          if (!response.ok) throw Error('Sample file missing.');
          return new File([await response.blob()], name);
        }),
      );
    await start(await files('msg'), await files('pdf'), true);
  } catch (e) {
    alertUser(e.message);
  }
};

async function start(msgFiles, scans, demo) {
  if (!msgFiles.length || !scans.length)
    return alertUser('Select folders with at least one MSG and one PDF.');
  if (storageError && batch && !confirm('Unsaved work will be lost. Open another batch?')) return;
  const sort = (a, b) => collator.compare(a.path, b.path);
  const toEntry = (item) => (item instanceof File ? { file: item, path: pathOf(item) } : { ...item });
  const includeCodes = $(demo ? '#sampleCodes' : '#includeCodes').checked;
  const messages = msgFiles.map(toEntry).sort(sort);
  const items = scans
    .map((raw) => {
      const entry = toEntry(raw);
      return {
        ...entry,
        fileNumber: fileNumberFromPath(entry.path),
        status: 'waiting',
        notes: '',
        marks: [],
        includeCodes,
      };
    })
    .sort(sort);
  batch?.foreground.close();
  batch?.background.close();
  batch?.hasher.close();
  previewCleanup?.();
  previewCleanup = null;
  clearSource();
  const run = (batch = {
    items,
    messages,
    demo,
    indexing: true,
    background: readerLane(),
    foreground: readerLane(),
    hasher: readerLane(),
    active: 0,
    indexed: 0,
    jumpOptions: [],
    jumpFilter: null,
  });
  $('#alert').hidden = true;
  $('#welcome').hidden = true;
  $('#workspaceReview').hidden = false;
  $('#mode').hidden = false;
  $('#mode').textContent = (demo ? 'Sample · ' : '') + (includeCodes ? 'Numbers + codes' : 'Numbers only');
  $('#marks').classList.toggle('numbers', !includeCodes);
  $('#saved').textContent = demo ? 'Sample · not saved' : 'Local only';
  filter.replaceChildren(new Option('All comments (' + items.length + ')', 'all'));
  filter.value = 'all';
  pair.replaceChildren(new Option('Select a message…', ''), ...messages.map((m, i) => new Option(m.path, i)));
  show(items[0]);
  run.index = indexMessages(run);
  resume(run);
}

// The selected scan can jump ahead of both background passes. Neither pass
// gates the scan viewer, manual pairing or a filename-based draft.
async function indexMessages(run) {
  await new Promise((r) => setTimeout(r, 0));
  for (const [i, message] of run.messages.entries()) {
    if (batch !== run) return;
    await loadMessage(message, run.background);
    if (batch !== run) return;
    run.indexed++;
    if (message.error && pair.options[i + 1]) pair.options[i + 1].text += ' · unreadable';
    if (i % 10 === 0 || run.indexed === run.messages.length) {
      progress();
      if (current?.waitingForIndex && !current.layout) digital();
    }
  }
  const failed = run.messages.filter((m) => m.error);
  if (failed.length)
    alertUser(failed.length + ' message(s) could not be read. ' + failed[0].path + ' · ' + failed[0].error);
}

function inspect(run, s) {
  if (s.inspecting) return s.inspecting;
  s.inspecting = (async () => {
    const candidate = byName(s, run.messages);
    if (s === current && candidate) loadMessage(candidate, run.foreground);
    const file = await resolveEntryFile(s);
    if (run !== batch) return;
    const digest = await run.hasher.hash(file);
    if (run !== batch) return;
    s.key = 'v1/' + (s.includeCodes ? 'codes/' : 'numbers/') + s.path + '/' + digest;
    const saved = run.demo ? null : await access(s.key).catch(failedSave);
    if (run !== batch) return;
    if (saved?.message) {
      const old = run.messages.find((m) => m.path === saved.message);
      await loadMessage(old, s === current ? run.foreground : run.background);
    }
    if (run !== batch || s.error) return;
    if (restore(s, saved, run.messages, font)) {
      s.available = true;
      syncPartsCount(s);
      if (s === current) {
        hydrateItemParts(run, s, run.foreground);
        refresh(s);
      } else {
        queueUpdate(s);
      }
      return;
    }
    s.available = true;
    if (s === current) {
      details();
      earlyDraft(run, s, candidate);
    }
    pump(run);
  })().catch((e) => {
    if (batch !== run) return;
    s.available = true;
    s.error = e.message || 'Could not inspect scan.';
    s.status = 'error';
    refresh(s);
  });
  return s.inspecting;
}

async function resume(run) {
  await new Promise((r) => setTimeout(r, 0));
  for (const s of run.items) {
    if (batch !== run) return;
    await inspect(run, s);
    await new Promise((r) => setTimeout(r, 0));
  }
  if (batch === run) {
    run.indexing = false;
    queueUpdate();
  }
}

async function earlyDraft(run, s, candidate = byName(s, run.messages)) {
  if (!s.available || s.message || s.error || s.manual || !['waiting', 'reading'].includes(s.status)) return;
  if (candidate) {
    const m = await loadMessage(candidate, run.foreground);
    if (batch !== run || s.message || s.manual || s.error) return;
    if (m) pairPreview(s, m, 'File name');
    else s.warning = 'Could not read ' + candidate.path + ' · ' + candidate.error;
  }
  if (current === s) details();
}

function pairPreview(s, message, method) {
  s.message = message;
  s.method = method;
  s.provisional = true;
  s.layout = layout(message, align([], message), font);
}

function pump(run) {
  if (run !== batch) return;
  const waiting = (s) => s.available && s.status === 'waiting' && !s.manual && !s.error;
  // Reserve one slot for the selected scan; at most one background scan runs at a time.
  while (run.active < 2) {
    const s = waiting(current) ? current : run.active === 0 ? run.items.find(waiting) : null;
    if (!s) return;
    run.active++;
    s.status = 'reading';
    queueUpdate(s);
    if (s === current) details();
    processScan(run, s)
      .catch((e) => {
        if (run !== batch || s.manual || s.error) return;
        s.progress = '';
        s.warning = e.message;
        s.status = s.keepFlag ? 'flagged' : 'unpaired';
        refresh(s);
      })
      .finally(() => {
        run.active--;
        pump(run);
      });
  }
}

async function processScan(run, s) {
  const valid = () => batch === run && !s.manual && !s.error;
  const candidate = byName(s, run.messages);
  const named = candidate ? loadMessage(candidate, s === current ? run.foreground : run.background) : null;
  try {
    const file = await resolveEntryFile(s);
    if (!valid()) return;
    const pages = await recognize(
      file,
      (n, total) => {
        s.count = total;
        s.progress = 'Reading page ' + n + ' of ' + total + '…';
        if (s === current) $('#info').textContent = s.progress;
      },
      s.includeCodes,
      valid,
    );
    if (!valid() || pages === null) return;
    s.analysis = pages;
  } catch (e) {
    if (!valid()) return;
    s.analysis = [];
    s.warning = 'Recognition unavailable. Check all pages manually. ' + e.message;
  }
  if (!valid()) return;
  let match = named ? await named : null;
  if (!valid()) return;
  if (!match) {
    if (candidate?.error) {
      s.warning = 'Could not read ' + candidate.path + ' · ' + candidate.error;
    }
    s.waitingForIndex = true;
    s.progress = 'Matching text once messages finish indexing. You can select the MSG now.';
    if (current === s) details();
    // Do not occupy an OCR slot while the remaining messages are indexed.
    run.index.then(() => {
      s.waitingForIndex = false;
      if (!valid()) return;
      match = byContent(s.analysis, run.messages);
      if (match) draft(s, match, 'Text match');
      else {
        s.progress = '';
        s.status = s.keepFlag ? 'flagged' : 'unpaired';
        refresh(s);
      }
    });
  } else {
    draft(s, match, 'File name');
  }
}

function draft(s, message, method) {
  s.message = message;
  s.method = method;
  s.provisional = false;
  s.waitingForIndex = false;
  s.legacyAttachments = false;
  s.alignment = align(s.analysis || [], message);
  s.layout = layout(message, s.alignment, font);
  s.parts = initParts(s);
  s.marks = filterInitialEmailMarks({
    ...s,
    marks: s.layout.marks.map((m) => sanitizeMark(m, s.includeCodes)),
  });
  s.progress = '';
  invalidate(s, s.keepFlag ? 'flagged' : 'ready');
  s.keepFlag = false;
  save(s);
  refresh(s);
}

function refresh(s) {
  if (s === current) details();
  queueUpdate(s);
}
function filtered() {
  return batch.items.filter((s) => filter.value === 'all' || s.status === filter.value);
}
function optionLabel(s, index) {
  return index + 1 + ' · ' + s.path + ' — ' + states[s.status];
}
function updateFilterCounts() {
  const { items } = batch;
  const counts = {};
  for (const s of items) counts[s.status] = (counts[s.status] || 0) + 1;
  if (filter.options.length !== Object.keys(states).length + 1) {
    const f = filter.value || 'all';
    filter.replaceChildren(
      new Option('All comments (' + items.length + ')', 'all'),
      ...Object.entries(states).map(
        ([key, label]) => new Option(label + ' (' + (counts[key] || 0) + ')', key),
      ),
    );
    filter.value = f;
  } else {
    filter.options[0].text = 'All comments (' + items.length + ')';
    Object.entries(states).forEach(([key, label], i) => {
      filter.options[i + 1].text = label + ' (' + (counts[key] || 0) + ')';
    });
  }
  $('#export').disabled = batch.indexing || !counts.approved;
  return counts;
}
function queue() {
  const { items } = batch;
  const counts = updateFilterCounts();
  const f = filter.value || 'all';
  const options = [];
  batch.jumpOptions = [];
  batch.jumpFilter = f;
  items.forEach((s, i) => {
    if (s === current || f === 'all' || f === s.status) {
      const opt = new Option(optionLabel(s, i), i, false, s === current);
      options.push(opt);
      if (f === 'all') batch.jumpOptions[i] = opt;
    }
  });
  jump.replaceChildren(...options);
  $('#prev').disabled = jump.selectedIndex <= 0;
  $('#next').disabled = jump.selectedIndex >= options.length - 1;
  progress(counts);
}
function queueUpdate(s) {
  if (!batch) return;
  const counts = updateFilterCounts();
  const f = filter.value || 'all';
  if (s && f === 'all' && batch.jumpFilter === 'all' && batch.jumpOptions.length === batch.items.length) {
    const i = batch.items.indexOf(s);
    if (i >= 0 && batch.jumpOptions[i]) batch.jumpOptions[i].text = optionLabel(s, i);
    progress(counts);
    return;
  }
  if (s && f !== 'all') {
    queue();
    return;
  }
  progress(counts);
}
function progress(counts) {
  if (!batch) return;
  if (!counts) {
    counts = {};
    for (const s of batch.items) counts[s.status] = (counts[s.status] || 0) + 1;
  }
  const waiting = (counts.waiting || 0) + (counts.reading || 0);
  $('#progress').textContent =
    (counts.approved || 0) +
    ' approved · ' +
    (counts.flagged || 0) +
    ' flagged' +
    (waiting ? ' · ' + waiting + ' preparing' : '') +
    (batch.indexed < batch.messages.length
      ? ' · ' + batch.indexed + '/' + batch.messages.length + ' MSG'
      : '');
}
filter.onchange = () => {
  const list = filtered();
  if (!list.length) {
    filter.value = 'all';
    queue();
    alertUser('No comments with this status.');
    return;
  }
  show(list[0]);
};
jump.onchange = () => show(batch.items[Number(jump.value)]);
function move(offset) {
  const option = jump.options[jump.selectedIndex + offset];
  if (option) show(batch.items[+option.value]);
}
$('#prev').onclick = () => move(-1);
$('#next').onclick = () => move(1);
function advance() {
  const list = filtered().filter((s) => s !== current);
  const i = batch.items.indexOf(current);
  const remaining = (s) => filter.value !== 'all' || !['flagged', 'approved', 'error'].includes(s.status);
  const next = list.find((s) => remaining(s) && batch.items.indexOf(s) > i) || list.find(remaining);
  if (next) show(next);
  else {
    filter.value = 'all';
    details();
    queue();
    alertUser('End of this queue. Use the status filter to revisit comments.');
  }
}
document.onkeydown = (e) => {
  if (!current || document.querySelector('dialog[open]')) return;
  if (e.altKey && ['ArrowRight', 'ArrowLeft'].includes(e.key)) {
    e.preventDefault();
    move(e.key === 'ArrowRight' ? 1 : -1);
  }
  if (e.ctrlKey && e.key === 'Enter' && !e.repeat) $('#approve').click();
};

function show(s) {
  current = s;
  active = null;
  drag = null;
  $('#details').scrollTop = 0;
  $('#source').scrollTop = $('#draft').scrollTop = 0;
  $('#source').scrollLeft = $('#draft').scrollLeft = 0;
  if (matchMedia('(max-width:780px)').matches) window.scrollTo(0, 0);
  if (
    filter.value === 'all' &&
    batch.jumpFilter === 'all' &&
    batch.jumpOptions.length === batch.items.length
  ) {
    const idx = batch.items.indexOf(s);
    jump.selectedIndex = idx;
    $('#prev').disabled = idx <= 0;
    $('#next').disabled = idx >= batch.items.length - 1;
    queueUpdate(s);
  } else {
    queue();
  }
  details();
  preview(s, ++view);
  inspect(batch, s);
  earlyDraft(batch, s);
  if (s.parts?.length && !s.provisional) hydrateItemParts(batch, s, batch.foreground);
  pump(batch);
}

// Lazy scan renderer: draws page 1 immediately and renders additional pages
// on demand as the reviewer scrolls or jumps to a mark.
async function preview(s, id) {
  previewCleanup?.();
  previewCleanup = null;
  ensureScanPage = null;
  const source = $('#source');
  source.textContent = 'Opening scan…';
  $('#scanPages').textContent = '';
  s.visible = false;
  s.failedPage = s.pendingPage = 0;
  buttons();
  try {
    const file = await resolveEntryFile(s);
    if (id !== view) return;
    const handle = await openScan(file);
    if (id !== view) {
      handle.close();
      return;
    }
    const { pdf } = handle;
    let observer = null;
    let closed = false;
    previewCleanup = () => {
      closed = true;
      observer?.disconnect();
      handle.close();
    };
    source.replaceChildren();
    s.count = pdf.numPages;
    $('#scanPages').textContent = pages(pdf.numPages);
    if (syncPartsCount(s) && s === current) {
      partsUI();
      buttons();
    }

    const holders = [];
    // Rendering and recognition are independent. A successful OCR pass
    // doesn't tell us whether the reviewer can see every original page.
    const pageStates = Array(pdf.numPages).fill('waiting');
    let renderChain = Promise.resolve();

    function updatePages() {
      s.failedPage = pageStates.indexOf('failed') + 1;
      s.pendingPage = pageStates.findIndex((state) => state !== 'ready') + 1;
      s.visible = !s.pendingPage;
      if (!s.visible) check.checked = false;
      buttons();
    }

    const drawPage = (pageNum, retry = false) => {
      const index = pageNum - 1;
      if (pageStates[index] === 'loading') return renderChain;
      if (closed || id !== view || pageStates[index] !== (retry ? 'failed' : 'waiting')) return;
      const holder = holders[index];
      pageStates[index] = 'loading';
      if (retry) {
        holder.textContent = 'Retrying page ' + pageNum + '…';
        source.focus({ preventScroll: true });
        updatePages();
      }
      renderChain = renderChain.then(async () => {
        if (closed || id !== view) return;
        try {
          const canvas = await render(pdf, pageNum);
          if (closed || id !== view) {
            canvas.width = 0;
            return;
          }
          canvas.setAttribute('aria-label', 'Scan page ' + pageNum);
          holder.replaceChildren(canvas);
          pageStates[index] = 'ready';
          if (retry && document.activeElement === source) holder.scrollIntoView({ block: 'start' });
        } catch {
          if (closed || id !== view) return;
          pageStates[index] = 'failed';
          holder.innerHTML = `<div class="draftNotice">
            <strong>Page ${pageNum} could not be displayed.</strong>
            <p>Retry to check the original scan, or flag this comment for follow-up.</p>
            <button type="button" class="outline">Retry page ${pageNum}</button></div>`;
          holder.querySelector('button').onclick = () => drawPage(pageNum, true);
        }
        updatePages();
      });
      return renderChain;
    };
    ensureScanPage = drawPage;

    for (let i = 1; i <= pdf.numPages; i++) {
      const box = document.createElement('div');
      box.className = 'scanPage';
      box.dataset.scanPage = String(i);
      box.textContent = 'Scan page ' + i + '…';
      holders.push(box);
      source.append(box);
    }

    await drawPage(1);
    if (closed || id !== view) return;
    if (pdf.numPages > 1) {
      if (typeof IntersectionObserver !== 'undefined') {
        observer = new IntersectionObserver(
          (list) => {
            for (const entry of list) {
              if (entry.isIntersecting) drawPage(Number(entry.target.dataset.scanPage));
            }
          },
          { root: source, rootMargin: '800px 0px' },
        );
        for (let i = 1; i < holders.length; i++) observer.observe(holders[i]);
      } else {
        for (let i = 2; i <= pdf.numPages; i++) await drawPage(i);
      }
    }
  } catch (e) {
    if (id !== view) return;
    source.textContent = 'Could not open PDF. ' + e.message;
    s.error = 'Scan unavailable. Check the original PDF.';
    invalidate(s, 'error');
    refresh(s);
  }
}

function pages(n) {
  return n + ' page' + (n === 1 ? '' : 's');
}

function attachmentSourceKey(item, part) {
  if (part.replacementKey) return part.replacementKey;
  return (item.message?.digest || item.message?.path || '') + ':' + part.fileIndex;
}

async function resolvePdfPart(run, item, part, lane = run.foreground) {
  const key = attachmentSourceKey(item, part);
  const doc = await sourceDocument(key, async () => {
    const bytes = part.replacementBytes || (await loadAttachment(item.message, part.fileIndex, lane));
    const numPages = await withScan(bytes, (pdf) => pdf.numPages);
    return { kind: 'pdf', bytes, numPages };
  });
  part.pageCount = doc.numPages;
  part.pdfPage = Math.max(1, Math.min(doc.numPages, Math.round(Number(part.pdfPage) || 1)));
  const crop = (part.crop = normalizeCrop(part.crop));
  const cropKey = key + ':p' + part.pdfPage + ':' + [crop.top, crop.bottom, crop.left, crop.right].join(',');
  const rendered = await renderPart(cropKey, () =>
    withScan(doc.bytes, (pdf) => renderCroppedPdf(pdf, part.pdfPage, crop, makeCanvas)),
  );
  part.rendered = rendered;
  return rendered;
}

async function hydratePart(run, item, part, { lane = run.foreground, autoSelectDocx = false } = {}) {
  const kind = effectiveKind(part);
  if (part.source !== 'attachment' || (kind !== 'pdf' && kind !== 'docx')) return;
  if (part.replacementName && !part.replacementReady) return;
  const ticket = (part.loadTicket = Symbol());
  part.loading = true;
  part.error = '';
  if (item === current) {
    partsUI();
    digital();
    buttons();
  }
  try {
    if (kind === 'pdf') {
      await resolvePdfPart(run, item, part, lane);
    } else if (kind === 'docx') {
      const key = attachmentSourceKey(item, part);
      const docx = await sourceDocument(key, async () => {
        const bytes = part.replacementBytes || (await loadAttachment(item.message, part.fileIndex, lane));
        return parseDocx(bytes);
      });
      if (batch !== run || part.loadTicket !== ticket) return;
      part.docx = docx;
      if (autoSelectDocx || part.startChar == null || part.endChar == null) {
        let prevEnd = 0;
        for (const p of item.parts || []) {
          if (p.scanPage >= part.scanPage) break;
          if (p.source === 'attachment' && p.fileIndex === part.fileIndex && p.endChar) {
            prevEnd = Math.max(prevEnd, p.endChar);
          }
        }
        const range = wordRange(item.analysis?.[part.scanPage - 1], docx, prevEnd);
        part.startChar = range.startChar;
        part.endChar = range.endChar;
        part.fromPara = range.fromPara;
        part.toPara = range.toPara;
        part.rangeMatched = range.matched;
      }
      const built = buildDocxPart(part, docx, item.analysis?.[part.scanPage - 1], font);
      part.alignment = built.alignment;
      part.layout = built.layout;
      if (autoSelectDocx) {
        part.marks = built.layout.marks.map((m) => sanitizeMark(m, item.includeCodes));
      }
    }
  } catch (e) {
    if (batch !== run || part.loadTicket !== ticket) return;
    part.error = e.message || 'Could not read attachment.';
  } finally {
    if (batch === run && part.loadTicket === ticket) {
      part.loading = false;
      if (item === current) {
        partsUI();
        entries();
        digital();
        buttons();
      }
    }
  }
}

async function hydrateItemParts(run, item, lane = run.foreground) {
  const list = attachmentParts(item).filter((p) => {
    const kind = effectiveKind(p);
    if (p.replacementName && !p.replacementReady) return false;
    return (kind === 'docx' && !p.layout) || (kind === 'pdf' && !p.rendered);
  });
  for (const part of list) {
    if (batch !== run) return;
    await hydratePart(run, item, part, { lane, autoSelectDocx: false });
  }
}

function details() {
  const s = current;
  active = null;
  check.checked = s.status === 'approved';
  pair.value = s.message ? String(batch.messages.indexOf(s.message)) : '';
  pair.disabled = !s.available || !!s.error || !!s.loading;
  $('#fileNumber').value = s.fileNumber ?? '';
  $('#fileNumber').disabled = !s.available || !!s.error || !!s.loading || !!s.provisional;
  $('#notes').value = s.notes;
  $('#notes').disabled = !s.available || !!s.error || !!s.loading;

  const canTakeOver =
    s.available &&
    !s.error &&
    !s.loading &&
    (s.provisional || ['waiting', 'reading'].includes(s.status)) &&
    !!s.message;
  $('#manualRow').hidden = !canTakeOver;
  $('#manual').disabled = !canTakeOver;
  $('#manual').textContent = s.provisional ? 'Review manually now' : 'Stop OCR & review manually';

  const fileCount = s.message?.files?.length || 0;
  const attachedCount = attachmentParts(s).length;
  const ignoredCount = Math.max(0, fileCount - attachedCount);
  const infoParts = [];
  if (s.loading) {
    infoParts.push('Opening selected message…');
  } else if (s.message) {
    infoParts.push(
      s.provisional
        ? s.method + ' preview · Reading scan in background…'
        : s.method + ' · Check the pairing.',
    );
    if (s.message.fromHtml) infoParts.push('Text extracted from HTML body.');
    if (s.message.fromRtf) infoParts.push('Text extracted from RTF body.');
    if (fileCount && !attachedCount) infoParts.push(fileCount + ' attachment(s) ignored by default.');
    else if (attachedCount) {
      infoParts.push(
        attachedCount +
          ' attachment page(s) included' +
          (ignoredCount ? ', ' + ignoredCount + ' other attachment(s) ignored.' : '.'),
      );
    }
    if (s.alignment && hasEmailSection(s) && !s.alignment.breaks.length && s.message.body.trim()) {
      infoParts.push('No email body lines matched automatically.');
    }
    if (s.progress) infoParts.push(s.progress);
    if (s.warning) infoParts.push(s.warning);
  } else {
    infoParts.push(
      s.error ||
        s.warning ||
        (s.status === 'unpaired'
          ? 'No unique match. Choose the correct MSG above.'
          : s.progress ||
            (s.available ? 'Waiting for recognition… You can select the MSG now.' : 'Checking saved work…')),
    );
  }
  $('#info').textContent = infoParts.filter(Boolean).join(' ');

  partsUI();
  entries();
  digital();
  buttons();
}

function partsUI() {
  const s = current;
  const box = $('#pagesBox');
  if (!s || s.provisional || !s.alignment || !needsMappingUI(s)) {
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const parts = s.parts || [];
  const unresolved = parts.filter((p) => p.source === 'review');
  const nonEmail = parts.some((p) => p.source !== 'email');
  const expanded = nonEmail || s.legacyAttachments || !!s.showParts;

  const toggle = $('#toggleParts');
  if (!nonEmail && !s.legacyAttachments) {
    toggle.hidden = false;
    toggle.textContent = expanded ? 'Hide pages' : 'Edit pages';
  } else if (unresolved.length && s.message.body.trim()) {
    toggle.hidden = false;
    toggle.textContent = 'Set all to email';
  } else if (s.legacyAttachments && !unresolved.length) {
    toggle.hidden = false;
    toggle.textContent = 'Confirm email only';
  } else {
    toggle.hidden = true;
  }

  const files = s.message?.files || [];
  if (unresolved.length) {
    $('#partsHint').textContent =
      unresolved.length +
      ' scan page(s) need a source choice. Pick Email, Skip, or a specific attachment portion.';
  } else if (s.legacyAttachments) {
    $('#partsHint').textContent =
      'Saved before attachment review existed. Confirm each scan page below before re-approving.';
  } else if (!expanded) {
    $('#partsHint').textContent =
      files.length + ' attachment(s) ignored because every scan page matched the email.';
  } else {
    $('#partsHint').textContent =
      'Only the pages and ranges chosen below are included in the digital copy and output PDF.';
  }

  const container = $('#parts');
  if (!expanded) {
    container.replaceChildren();
    return;
  }

  const kindLabel = (k) =>
    k === 'pdf' ? 'PDF' : k === 'docx' ? 'Word' : k === 'doc' ? 'Legacy .doc' : 'Other';
  container.innerHTML = parts
    .map((part) => {
      const value = part.source === 'attachment' ? 'att:' + part.fileIndex : part.source;
      const eff = effectiveKind(part);
      let controls = '';
      if (part.source === 'attachment') {
        const blocks = [];
        if (part.loading) {
          blocks.push('<p class="hint">Loading attachment…</p>');
        }
        if (part.error) {
          blocks.push('<div class="partError">' + esc(part.error) + '</div>');
        }
        if (part.replacementName) {
          blocks.push(
            '<div class="partActions"><span class="hint">' +
              (part.replacementReady ? 'Local file: ' : 'Re-select local file: ') +
              esc(part.replacementName) +
              '</span><button type="button" class="outline smallBtn pickReplacement">Change…</button></div>',
          );
        }
        if (eff === 'pdf' && (!part.replacementName || part.replacementReady)) {
          const crop = normalizeCrop(part.crop);
          blocks.push(
            '<div class="paraGrid">' +
              '<label>PDF page' +
              (part.pageCount ? ' (1–' + part.pageCount + ')' : '') +
              '<input type="number" data-part-field="pdfPage" min="1"' +
              (part.pageCount ? ' max="' + part.pageCount + '"' : '') +
              ' value="' +
              esc(part.pdfPage || 1) +
              '"/></label>' +
              '<div class="partActions" style="align-self:end">' +
              '<button type="button" class="outline smallBtn addPartMark">' +
              icon('plus') +
              'Mark</button></div></div>' +
              '<div class="cropGrid">' +
              ['top', 'bottom', 'left', 'right']
                .map(
                  (edge, i) =>
                    '<label>' +
                    ['Top %', 'Bot %', 'Left %', 'Right %'][i] +
                    '<input type="number" data-crop="' +
                    edge +
                    '" min="0" max="100" value="' +
                    crop[edge] +
                    '"/></label>',
                )
                .join('') +
              '</div>',
          );
        } else if (eff === 'docx' && (!part.replacementName || part.replacementReady)) {
          const maxP = part.docx?.paragraphs?.length || 1;
          blocks.push(
            '<div class="paraGrid">' +
              '<label>From para<input type="number" data-part-field="fromPara" min="1" max="' +
              maxP +
              '" value="' +
              esc(part.fromPara || 1) +
              '"/></label>' +
              '<label>To para<input type="number" data-part-field="toPara" min="1" max="' +
              maxP +
              '" value="' +
              esc(part.toPara || maxP) +
              '"/></label></div>' +
              '<div class="partActions">' +
              '<button type="button" class="outline smallBtn pickWordText"' +
              (part.docx ? '' : ' disabled') +
              '>Select exact text…</button>' +
              '<button type="button" class="outline smallBtn addPartMark"' +
              (part.layout?.body.length ? '' : ' disabled') +
              '>' +
              icon('plus') +
              'Mark</button></div>' +
              '<p class="hint">Plain text from Word; rich formatting is omitted.</p>',
          );
        } else if (eff !== 'pdf' && eff !== 'docx') {
          blocks.push(
            '<div class="partError">' +
              (part.kind === 'doc'
                ? 'Legacy .doc cannot be converted in the browser. Save a clean PDF or DOCX locally and load it here, or flag for follow-up.'
                : 'Unsupported attachment type. Load a local clean PDF or DOCX copy, skip this page, or flag for follow-up.') +
              '</div>' +
              '<div class="partActions"><button type="button" class="outline smallBtn pickReplacement">Load clean PDF/DOCX…</button></div>',
          );
        }
        controls = '<div class="partControls">' + blocks.join('') + '</div>';
      }

      return (
        '<div class="partRow" data-scan-page="' +
        part.scanPage +
        '">' +
        '<div class="partHead">' +
        '<button type="button" class="partJump" title="Show this scan page">Scan p. ' +
        part.scanPage +
        '</button>' +
        (part.source === 'review' ? '<span class="partBadge">Needs review</span>' : '') +
        '</div>' +
        '<select data-part-source aria-label="Source for scan page ' +
        part.scanPage +
        '">' +
        (part.source === 'review' ? '<option value="review" selected disabled>Choose source…</option>' : '') +
        '<option value="email"' +
        (value === 'email' ? ' selected' : '') +
        '>Email</option>' +
        '<option value="skip"' +
        (value === 'skip' ? ' selected' : '') +
        '>Skip page (exclude)</option>' +
        files
          .map(
            (f) =>
              '<option value="att:' +
              f.index +
              '"' +
              (value === 'att:' + f.index ? ' selected' : '') +
              '>' +
              esc(f.name + ' (' + kindLabel(f.kind) + ')') +
              '</option>',
          )
          .join('') +
        '</select>' +
        controls +
        '</div>'
      );
    })
    .join('');
}

$('#toggleParts').onclick = () => {
  const s = current;
  if (!s || s.provisional) return;
  const unresolved = (s.parts || []).filter((p) => p.source === 'review');
  if (unresolved.length && s.message?.body?.trim()) {
    for (const p of unresolved) changePart(s, p.scanPage, { source: 'email' });
    s.legacyAttachments = false;
    edit();
    partsUI();
    entries();
    digital();
    return;
  }
  if (s.legacyAttachments && !unresolved.length) {
    s.legacyAttachments = false;
    edit();
    partsUI();
    return;
  }
  s.showParts = !s.showParts;
  partsUI();
};

$('#parts').onchange = async (e) => {
  const row = e.target.closest('.partRow');
  if (!row || !current || current.provisional) return;
  const scanPage = Number(row.dataset.scanPage);
  const part = current.parts?.find((p) => p.scanPage === scanPage);
  if (!part) return;

  if (e.target.matches('[data-part-source]')) {
    const val = e.target.value;
    let choice;
    if (val.startsWith('att:')) choice = { source: 'attachment', fileIndex: Number(val.slice(4)) };
    else choice = { source: val };
    const next = changePart(current, scanPage, choice);
    active = null;
    edit();
    partsUI();
    entries();
    digital();
    if (next?.source === 'attachment') {
      await hydratePart(batch, current, next, { autoSelectDocx: true });
      save(current);
    }
    return;
  }

  if (e.target.matches('[data-part-field="pdfPage"]')) {
    part.pdfPage = Math.max(1, Math.round(Number(e.target.value) || 1));
    part.rendered = null;
    edit();
    await hydratePart(batch, current, part);
    return;
  }

  if (e.target.matches('[data-crop]')) {
    part.crop = normalizeCrop({ ...part.crop, [e.target.dataset.crop]: e.target.value });
    part.rendered = null;
    edit();
    if (part.crop.top < part.crop.bottom && part.crop.left < part.crop.right) {
      await hydratePart(batch, current, part);
    } else {
      buttons();
    }
    return;
  }

  if (e.target.matches('[data-part-field="fromPara"], [data-part-field="toPara"]')) {
    if (!part.docx) return;
    const fromInput = row.querySelector('[data-part-field="fromPara"]');
    const toInput = row.querySelector('[data-part-field="toPara"]');
    const bounds = paragraphBounds(part.docx, fromInput.value, toInput.value);
    Object.assign(part, bounds);
    const built = buildDocxPart(part, part.docx, current.analysis?.[scanPage - 1], font);
    part.alignment = built.alignment;
    part.layout = built.layout;
    part.marks = built.layout.marks.map((m) => sanitizeMark(m, current.includeCodes));
    edit();
    partsUI();
    entries();
    digital();
  }
};

$('#parts').onclick = (e) => {
  const row = e.target.closest('.partRow');
  if (!row || !current) return;
  const scanPage = Number(row.dataset.scanPage);
  const part = current.parts?.find((p) => p.scanPage === scanPage);
  if (!part) return;

  if (e.target.closest('.partJump')) {
    showOriginal();
    scrollToScanPage(scanPage, 0.05);
    return;
  }
  if (e.target.closest('.addPartMark')) {
    const kind = effectiveKind(part);
    if (kind === 'pdf') addPdfMark(part, 15, 35);
    else if (kind === 'docx') addLineMark(String(part.scanPage), 0, 0);
    return;
  }
  if (e.target.closest('.pickWordText')) {
    openWordPicker(part);
    return;
  }
  if (e.target.closest('.pickReplacement')) {
    pickLocalReplacement(part);
  }
};

function pickLocalReplacement(part) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept =
    '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  input.onchange = async () => {
    const file = input.files?.[0];
    if (!file || !current) return;
    const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
    const isDocx =
      /\.docx$/i.test(file.name) ||
      file.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    if (!isPdf && !isDocx) {
      alertUser('Choose a clean .pdf or .docx file.');
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const digest = await hash(bytes);
      part.replacementName = file.name;
      part.replacementKind = isPdf ? 'pdf' : 'docx';
      part.replacementKey = 'local:' + digest + ':' + file.name;
      part.replacementBytes = bytes;
      part.replacementReady = true;
      part.error = '';
      part.rendered = null;
      part.layout = null;
      part.docx = null;
      if (isPdf) {
        part.pdfPage = part.pdfPage || 1;
        part.crop = normalizeCrop(part.crop);
        if (!part.marks?.length) part.marks = detectedPdfMarks(current, part.scanPage);
      }
      edit();
      await hydratePart(batch, current, part, { autoSelectDocx: isDocx && part.startChar == null });
      save(current);
    } catch (err) {
      part.error = err.message || 'Could not read replacement file.';
      partsUI();
      buttons();
    }
  };
  input.click();
}

function openWordPicker(part) {
  if (!part?.docx) return;
  wordPickerPart = part;
  const docx = part.docx;
  const start = Math.max(0, Math.min(docx.text.length, part.startChar ?? 0));
  const end = Math.max(start, Math.min(docx.text.length, part.endChar ?? docx.text.length));
  $('#wordTitle').textContent =
    'Scan p. ' + part.scanPage + ' · ' + (part.replacementName || part.fileName || 'Word attachment');
  const body = $('#wordBody');
  body.innerHTML =
    esc(docx.text.slice(0, start)) +
    '<mark>' +
    esc(docx.text.slice(start, end)) +
    '</mark>' +
    esc(docx.text.slice(end));
  $('#wordStatus').textContent =
    'Current selection: paragraphs ' +
    (part.fromPara || 1) +
    '–' +
    (part.toPara || docx.paragraphs.length) +
    ' (' +
    (end - start) +
    ' characters).';
  wordPicker.showModal();
  body.querySelector('mark')?.scrollIntoView({ block: 'center' });
}

function getWordBodySelectionOffsets() {
  const body = $('#wordBody');
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
  const range = sel.getRangeAt(0);
  if (!body.contains(range.startContainer) || !body.contains(range.endContainer)) return null;
  const pre = document.createRange();
  pre.selectNodeContents(body);
  pre.setEnd(range.startContainer, range.startOffset);
  const start = pre.toString().length;
  const len = range.toString().length;
  if (!len) return null;
  return { start, end: start + len };
}

function applyWordSelection(startChar, endChar) {
  const part = wordPickerPart;
  if (!part?.docx || !current) return;
  const bounds = paragraphsForChars(part.docx, startChar, endChar);
  Object.assign(part, bounds);
  const built = buildDocxPart(part, part.docx, current.analysis?.[part.scanPage - 1], font);
  part.alignment = built.alignment;
  part.layout = built.layout;
  part.marks = built.layout.marks.map((m) => sanitizeMark(m, current.includeCodes));
  wordPicker.close();
  edit();
  partsUI();
  entries();
  digital();
}

$('#wordCancel').onclick = () => wordPicker.close();
$('#wordAll').onclick = () => {
  if (!wordPickerPart?.docx) return;
  applyWordSelection(0, wordPickerPart.docx.text.length);
};
$('#wordApply').onclick = () => {
  const offsets = getWordBodySelectionOffsets();
  if (!offsets) {
    $('#wordStatus').textContent = 'Highlight text inside the box above first, or choose Full document.';
    return;
  }
  applyWordSelection(offsets.start, offsets.end);
};

async function manualPair(message) {
  const s = current,
    run = batch;
  if (!message || !s?.available || s.error) return;
  const changed = s.message && message !== s.message;
  if (
    changed &&
    !s.provisional &&
    s.alignment &&
    !confirm('Changing the message replaces the draft and clears approval. Continue?')
  ) {
    details();
    return;
  }
  const ticket = (s.selection = Symbol());
  s.loading = true;
  if (s === current) {
    $('#info').textContent = 'Opening ' + message.path + '…';
    buttons();
  }
  try {
    const loaded = await loadMessage(message, run.foreground);
    if (run !== batch || s.selection !== ticket) return;
    if (!loaded) {
      alertUser(message.path + ' · ' + (message.error || 'Could not read message.'));
      return;
    }
    s.manual = true;
    s.provisional = false;
    if (!s.analysis) s.warning = 'Manual review. Check all pages and add any missing marks.';
    draft(s, message, 'Manual match');
  } finally {
    if (run === batch && s.selection === ticket) {
      s.loading = false;
      if (s === current) details();
    }
  }
}

pair.onchange = () => {
  if (pair.value === '') {
    details();
    return;
  }
  const message = batch.messages[+pair.value];
  if (message !== current.message || current.provisional) manualPair(message);
};
$('#manual').onclick = () => {
  if (current?.message) manualPair(current.message);
};

function getMarkList(s, partKey) {
  if (partKey === 'email') return { marks: s.marks, kind: 'email', maxLine: s.layout?.body.length || 1 };
  const part = s.parts?.find((p) => String(p.scanPage) === String(partKey));
  if (!part) return null;
  const kind = effectiveKind(part);
  return {
    part,
    marks: (part.marks ||= []),
    kind,
    maxLine: kind === 'docx' ? part.layout?.body.length || 1 : 100,
  };
}

function entries() {
  const s = current;
  if (!s || s.provisional || !s.alignment) {
    $('#marks').innerHTML = '';
    return;
  }
  const blocks = [];
  const renderEntry = (partKey, m, i, kind, maxLine, title) => {
    const isActive = active && active.partKey === partKey && active.index === i;
    const rangeFields =
      kind === 'pdf'
        ? [
            ['startPct', 'Top %'],
            ['endPct', 'Bot %'],
          ]
        : [
            ['first', 'From'],
            ['last', 'To'],
          ];
    const fields = [...rangeFields, ['number', 'Number'], ['code', 'Code']].filter(
      ([k]) => k !== 'code' || s.includeCodes,
    );
    return (
      '<div class="entry' +
      (isActive ? ' active' : '') +
      '" data-part="' +
      esc(partKey) +
      '" data-id="' +
      i +
      '">' +
      '<button class="locate" aria-pressed="' + !!isActive + '" title="Show scan and digital copy">' +
      icon('scan') +
      esc(title) +
      '</button>' +
      fields
        .map(
          ([k, label]) =>
            '<label>' +
            label +
            '<input data-field="' +
            k +
            '" value="' +
            esc(m[k] ?? '') +
            '" ' +
            (['first', 'last'].includes(k)
              ? 'type="number" min="1" max="' + maxLine + '"'
              : ['startPct', 'endPct'].includes(k)
                ? 'type="number" min="0" max="100"'
                : k === 'number'
                  ? 'inputmode="numeric" maxlength="6"'
                  : 'maxlength="10"') +
            '></label>',
        )
        .join('') +
      '<button class="remove" aria-label="Remove mark ' +
      (i + 1) +
      '">' +
      icon('x') +
      '</button></div>'
    );
  };

  if (hasEmailSection(s)) {
    s.marks.forEach((m, i) => {
      const title = m.page
        ? 'Scan p. ' + m.page + ' · OCR ' + (m.raw || 'unclear')
        : 'Manual mark ' + (i + 1);
      blocks.push(renderEntry('email', m, i, 'email', s.layout?.body.length || 1, title));
    });
  }
  for (const part of attachmentParts(s)) {
    const kind = effectiveKind(part);
    if (kind !== 'pdf' && kind !== 'docx') continue;
    const name = part.replacementName || part.fileName || 'Attachment';
    const maxLine = kind === 'docx' ? part.layout?.body.length || 1 : 100;
    (part.marks || []).forEach((m, i) => {
      const suffix = kind === 'pdf' ? ' p. ' + (part.pdfPage || 1) : '';
      const ocrTag = m.raw ? ' · OCR ' + m.raw : '';
      const title = 'Scan p. ' + part.scanPage + ' · ' + name + suffix + ocrTag;
      blocks.push(renderEntry(String(part.scanPage), m, i, kind, maxLine, title));
    });
  }
  $('#marks').innerHTML = blocks.join('');
}

function digital() {
  const s = current;
  if (!s.layout) {
    $('#draftPages').textContent = '';
    const lines = [];
    if (s.error) {
      lines.push(s.error);
    } else if (s.waitingForIndex) {
      lines.push(
        'Matching scan text against Outlook messages (' +
          batch.indexed +
          ' / ' +
          batch.messages.length +
          ' indexed)…',
      );
      lines.push('You can select the original MSG manually in the Review panel at any time.');
    } else if (s.status === 'unpaired') {
      lines.push('No unique automatic match. Choose the original message in the Review panel.');
    } else {
      lines.push(s.progress || 'Preparing the digital copy…');
    }
    if (s.warning) lines.push(s.warning);
    $('#draft').innerHTML =
      '<div class="draftNotice">' + lines.map((line) => '<p>' + esc(line) + '</p>').join('') + '</div>';
    return;
  }
  let sheets = documentSheets(s, font);
  let banner = '';
  const hasReview = s.parts?.some((p) => p.source === 'review');
  if (!sheets.length) {
    if (hasReview && s.layout.rows.length) {
      banner =
        '<div class="draftBanner">Choose Email, Skip, or an attachment for each scan page in the Review panel. Showing the paired message preview below.</div>';
      sheets = Array.from({ length: s.layout.pages }, (_, idx) => {
        const p = idx + 1;
        const { rows, labels } = sheet(s, p, font);
        return { kind: 'email', partKey: 'email', localPage: p, rows, labels };
      });
    } else {
      $('#draftPages').textContent = pages(0);
      const files = s.message?.files || [];
      $('#draft').innerHTML =
        '<div class="draftNotice"><p>Select at least one email or attachment page in the Review panel to build the digital copy.</p>' +
        (files.length
          ? '<p>Attachments in this MSG: ' + esc(files.map((f) => f.name).join(', ')) + '</p>'
          : '') +
        '</div>';
      return;
    }
  }
  $('#draftPages').textContent = pages(sheets.length);

  const result = banner ? [banner] : [];
  sheets.forEach((entry, idx) => {
    const p = idx + 1;
    let svg =
      '<svg viewBox="0 0 612 792" aria-label="Digital page ' +
      p +
      '" data-sheet-part="' +
      esc(entry.partKey) +
      '">';
    if (entry.kind === 'email' || entry.kind === 'docx') {
      const selected =
        active && active.partKey === entry.partKey
          ? getMarkList(s, entry.partKey)?.marks[active.index]
          : null;
      for (const { heading, text, id, y } of entry.rows) {
        const highlight = selected && selected.first <= id && selected.last >= id;
        svg +=
          '<g ' +
          (heading ? '' : 'data-part="' + esc(entry.partKey) + '" data-row="' + id + '"') +
          '>' +
          (heading
            ? ''
            : '<rect x="10" y="' +
              (y - 11) +
              '" width="465" height="15" fill="' +
              (highlight ? '#dcf2e5' : 'transparent') +
              '"/><text x="29" y="' +
              y +
              '" text-anchor="end" fill="#829697" font-size="9">' +
              id +
              '</text>') +
          '<text xml:space="preserve" x="44" y="' +
          y +
          '">' +
          esc(text) +
          '</text></g>';
      }
    } else if (entry.kind === 'pdf') {
      const { box, part } = entry;
      if (part.rendered?.url) {
        svg +=
          '<image href="' +
          esc(part.rendered.url) +
          '" x="' +
          box.x +
          '" y="' +
          box.y +
          '" width="' +
          box.width +
          '" height="' +
          box.height +
          '" preserveAspectRatio="none"/>';
      } else {
        svg +=
          '<rect x="' +
          box.x +
          '" y="' +
          box.y +
          '" width="' +
          box.width +
          '" height="' +
          box.height +
          '" fill="#f6f9f9" stroke="#cfdada"/>' +
          '<text x="254" y="396" text-anchor="middle" fill="#607374" font-size="11">' +
          esc(part.error || (part.loading ? 'Rendering clean PDF crop…' : 'PDF attachment page')) +
          '</text>';
      }
      const selected =
        active && active.partKey === entry.partKey
          ? getMarkList(s, entry.partKey)?.marks[active.index]
          : null;
      if (selected && selected.endPct > selected.startPct) {
        const sy = box.y + (box.height * selected.startPct) / 100;
        const sh = (box.height * (selected.endPct - selected.startPct)) / 100;
        svg +=
          '<rect x="' +
          box.x +
          '" y="' +
          sy +
          '" width="' +
          box.width +
          '" height="' +
          sh +
          '" fill="#38a169" fill-opacity="0.16" stroke="#124293" stroke-dasharray="3 2" stroke-width="0.7"/>';
      }
      svg +=
        '<rect class="pdfHit" data-pdf-part="' +
        esc(entry.partKey) +
        '" data-box-y="' +
        box.y +
        '" data-box-h="' +
        box.height +
        '" x="' +
        box.x +
        '" y="' +
        box.y +
        '" width="' +
        box.width +
        '" height="' +
        box.height +
        '" fill="transparent"/>';
    } else {
      svg +=
        '<rect x="44" y="60" width="425" height="120" rx="4" fill="#fff8eb" stroke="#e5c58a"/>' +
        '<text x="60" y="96" fill="#7d4c00" font-size="11">' +
        esc(
          entry.part.error ||
            (entry.part.loading
              ? 'Loading ' + (entry.part.fileName || 'attachment') + '…'
              : 'Attachment needs resolution on Scan p. ' + entry.part.scanPage),
        ) +
        '</text>';
    }

    for (const m of entry.labels || []) {
      svg +=
        '<g data-part="' +
        esc(entry.partKey) +
        '" data-index="' +
        m.index +
        '" fill="#124293"><path stroke="#124293" stroke-width="1.6" d="M482 ' +
        m.top +
        ' V' +
        m.bottom +
        '"/><text x="491" y="' +
        m.y +
        '" font-size="' +
        m.size +
        '">' +
        esc(m.text) +
        '</text></g>';
    }
    if (p === 1) {
      const stamp = fileStamp(s, font);
      if (stamp) {
        svg +=
          '<text x="' +
          stamp.x +
          '" y="' +
          stamp.y +
          '" fill="#124293" font-size="' +
          stamp.size +
          '" data-stamp="fileNumber">' +
          esc(stamp.text) +
          '</text>';
      }
    }
    result.push(svg + '<text x="295" y="769" font-size="9">' + p + ' / ' + sheets.length + '</text></svg>');
  });
  $('#draft').innerHTML = result.join('');
}

function countAllMarks(s) {
  let n = hasEmailSection(s) ? s.marks?.length || 0 : 0;
  for (const part of attachmentParts(s)) n += part.marks?.length || 0;
  return n;
}

function buttons() {
  const s = current;
  const problem = issue(s);
  $('#status').textContent = states[s.status];
  $('#status').dataset.status = s.status;
  const jumpToPage = $('#showScanPage');
  const page = s.failedPage || s.pendingPage;
  jumpToPage.hidden = !page || (!s.failedPage && (!s.layout || s.provisional));
  jumpToPage.textContent = page ? 'Show scan page ' + page : '';
  let warning = s.error || (s.layout && problem) || '';
  if (s.failedPage) warning = `Page ${s.failedPage} did not load. Retry to check the original.`;
  else if (!warning && s.layout && !s.visible)
    warning = s.pendingPage ? 'Load all scan pages before verifying.' : 'Opening scan preview…';
  else if (!warning && s.layout && !countAllMarks(s))
    warning = 'No marks. Verify the scan before approving an unmarked copy.';
  if ($('#warning').textContent !== warning) $('#warning').textContent = warning;
  const canEdit = !!s.layout && !s.provisional && !s.loading && !s.error;
  $('#add').disabled =
    !canEdit ||
    (!hasEmailSection(s) && !attachmentParts(s).some((p) => ['pdf', 'docx'].includes(effectiveKind(p))));
  if (s.status === 'approved') check.checked = true;
  check.disabled = !s.visible || !canEdit || !!problem || s.status === 'approved';
  $('#approve').disabled = check.disabled || !check.checked;
  $('#flag').disabled = !s.available || !!s.loading;
  $('#flag').textContent = s.status === 'flagged' ? 'Return to review' : 'Flag for follow-up & next';
}

function edit() {
  if (!current || current.provisional) return;
  check.checked = false;
  if (current.status === 'approved') {
    invalidate(current);
    queueUpdate(current);
  }
  buttons();
  save(current);
}
check.onchange = buttons;
$('#fileNumber').oninput = (e) => {
  if (!current || current.provisional) return;
  current.fileNumber = e.target.value;
  digital();
  edit();
};
$('#notes').oninput = (e) => {
  current.notes = e.target.value;
  if (!current.provisional && !['waiting', 'reading'].includes(current.status)) edit();
};
$('#marks').oninput = (e) => {
  if (current?.provisional) return;
  const field = e.target.dataset.field;
  if (!field) return;
  const entryEl = e.target.closest('.entry');
  const partKey = entryEl.dataset.part;
  const idx = +entryEl.dataset.id;
  const target = getMarkList(current, partKey);
  if (!target?.marks[idx]) return;
  selectMark(partKey, idx);
  target.marks[idx][field] = ['first', 'last', 'startPct', 'endPct'].includes(field)
    ? Number(e.target.value)
    : e.target.value;
  digital();
  edit();
};

// A narrow window fits two readable pages vertically. Let reviewers give
// either document the whole space without losing their place in the queue.
const paneView = $('#paneView');
const narrow = matchMedia('(max-width: 1200px)');
const mobile = matchMedia('(max-width: 780px)');
function setView(mode) {
  paneView.value = mode;
  $('#compare').dataset.view = mode;
  $('#source').parentElement.hidden = mode === 'copy';
  $('#draft').parentElement.hidden = mode === 'scan';
  revealAssignment();
}
function fitPanes() {
  paneView.options[0].disabled = mobile.matches;
  if (!['scan', 'copy'].includes(paneView.value)) setView(narrow.matches ? 'stack' : 'side');
}
function showOriginal() {
  if (paneView.value === 'copy') setView('scan');
}
paneView.onchange = () => setView(paneView.value);
narrow.onchange = mobile.onchange = fitPanes;
window.addEventListener('resize', revealAssignment);
fitPanes();

function scrollToScanPage(pageNum, center = 0.2) {
  const area = $('#source');
  const page = area.children[pageNum - 1];
  if (!page) return;
  const selected = active;
  function position() {
    if (!page.isConnected || selected !== active) return;
    area.scrollTop +=
      page.getBoundingClientRect().top -
      area.getBoundingClientRect().top +
      page.clientHeight * center -
      area.clientHeight / 2;
    area.scrollLeft = area.scrollWidth;
  }
  position();
  // Lazy pages grow from a placeholder to their actual scanned dimensions.
  ensureScanPage?.(pageNum)?.then(position);
}

$('#showScanPage').onclick = () => {
  showOriginal();
  const pageNum = current.failedPage || current.pendingPage;
  const holder = $('#source').children[pageNum - 1];
  if (!holder) return;
  scrollToScanPage(pageNum);
  const target = holder.querySelector('button') || $('#source');
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
};

function revealAssignment() {
  if (!active) return;
  const { partKey, index } = active;
  const target = getMarkList(current, partKey);
  const mark = target?.marks[index];
  if (!mark) return;
  const scanPage = mark.page || target.part?.scanPage;
  const middle = target.kind === 'pdf' ? (mark.startPct + mark.endPct) / 200 : 0.35;
  if (scanPage && $('#source').clientWidth) scrollToScanPage(scanPage, mark.center ?? middle);

  // Center the printed label, including on PDF attachments. A line can be
  // wider than the pane when zoomed, so preserve the right margin first.
  const area = $('#draft');
  if (!area.clientWidth) return;
  const part = '[data-part="' + partKey + '"]';
  const label = area.querySelector(part + '[data-index="' + index + '"] text');
  const anchor = label || area.querySelector(part + '[data-row="' + mark.first + '"]');
  if (anchor) {
    const rect = anchor.getBoundingClientRect();
    const box = area.getBoundingClientRect();
    area.scrollTop += rect.top + rect.height / 2 - box.top - area.clientHeight / 2;
    area.scrollLeft += rect.right + 24 - box.left - area.clientWidth;
  }
}

function selectMark(partKey, i) {
  active = { partKey, index: i };
  for (const entry of document.querySelectorAll('#marks .entry')) {
    const selected = entry.dataset.part === partKey && +entry.dataset.id === i;
    entry.classList.toggle('active', selected);
    entry.querySelector('.locate').setAttribute('aria-pressed', String(selected));
  }
}

function locate(partKey, i) {
  if (!getMarkList(current, partKey)?.marks[i]) return;
  selectMark(partKey, i);
  $('#marks .entry.active')?.scrollIntoView({ block: 'nearest' });
  digital();
  revealAssignment();
  if (mobile.matches && !document.activeElement.matches(':focus-visible'))
    $('#compare').scrollIntoView({ block: 'start' });
}

$('#marks').onclick = (e) => {
  const button = e.target.closest('button');
  if (!button || current?.provisional) return;
  const entryEl = button.closest('.entry');
  const partKey = entryEl.dataset.part;
  const i = +entryEl.dataset.id;
  const target = getMarkList(current, partKey);
  if (!target) return;
  if (button.matches('.remove')) {
    target.marks.splice(i, 1);
    active = null;
    entries();
    digital();
    edit();
  } else {
    locate(partKey, i);
  }
};

function addLineMark(partKey, first, last) {
  if (current?.provisional) return;
  const target = getMarkList(current, partKey);
  if (!target) return;
  const index = target.marks.length;
  active = { partKey, index };
  target.marks.push({ first, last, number: '', code: '' });
  entries();
  digital();
  edit();
  const entryEl = $('#marks .entry[data-part="' + partKey + '"][data-id="' + index + '"]');
  entryEl?.querySelector(first ? '[data-field=number]' : 'input')?.focus();
}

function addPdfMark(part, startPct, endPct) {
  if (current?.provisional) return;
  part.marks ||= [];
  const index = part.marks.length;
  const partKey = String(part.scanPage);
  active = { partKey, index };
  part.marks.push({
    startPct: Math.max(0, Math.min(99, Math.round(startPct))),
    endPct: Math.max(1, Math.min(100, Math.round(endPct))),
    number: '',
    code: '',
    page: part.scanPage,
    center: (startPct + endPct) / 200,
  });
  entries();
  digital();
  edit();
  const entryEl = $('#marks .entry[data-part="' + partKey + '"][data-id="' + index + '"]');
  entryEl?.querySelector('[data-field=number]')?.focus();
}

$('#add').onclick = () => {
  if (!current || current.provisional) return;
  if (hasEmailSection(current) && current.layout?.body.length) {
    addLineMark('email', 0, 0);
    return;
  }
  const firstPart = attachmentParts(current).find((p) => ['pdf', 'docx'].includes(effectiveKind(p)));
  if (!firstPart) return;
  if (effectiveKind(firstPart) === 'pdf') addPdfMark(firstPart, 15, 35);
  else addLineMark(String(firstPart.scanPage), 0, 0);
};

function pdfPercentFromPointer(rectEl, clientY) {
  const rect = rectEl.getBoundingClientRect();
  if (!rect.height) return 0;
  return Math.max(0, Math.min(100, Math.round(((clientY - rect.top) / rect.height) * 100)));
}

$('#draft').onpointerdown = (e) => {
  if (e.button !== 0 || current?.provisional) return;
  const row = e.target.closest('[data-row]');
  if (row) {
    drag = { kind: 'row', partKey: row.dataset.part || 'email', start: +row.dataset.row };
    return;
  }
  const hit = e.target.closest('.pdfHit');
  if (hit) {
    drag = {
      kind: 'pdf',
      partKey: hit.dataset.pdfPart,
      el: hit,
      start: pdfPercentFromPointer(hit, e.clientY),
    };
    return;
  }
  const label = e.target.closest('[data-index]');
  if (label) locate(label.dataset.part || 'email', +label.dataset.index);
};
document.onpointerup = (e) => {
  if (!drag || current?.provisional) {
    drag = null;
    return;
  }
  if (drag.kind === 'row') {
    const row = e.target.closest('[data-row]');
    if (row && (row.dataset.part || 'email') === drag.partKey) {
      addLineMark(
        drag.partKey,
        Math.min(drag.start, +row.dataset.row),
        Math.max(drag.start, +row.dataset.row),
      );
    }
  } else if (drag.kind === 'pdf') {
    const part = current.parts?.find((p) => String(p.scanPage) === drag.partKey);
    if (part) {
      const end = pdfPercentFromPointer(drag.el, e.clientY);
      const lo = Math.min(drag.start, end);
      const hi = Math.max(lo + 2, Math.max(drag.start, end));
      addPdfMark(part, lo, Math.min(100, hi));
    }
  }
  drag = null;
};
document.onpointercancel = () => (drag = null);

for (const [id, delta] of [
  ['plus', 25],
  ['minus', -25],
  ['fit', 0],
])
  $('#' + id).onclick = () => {
    zoom = delta ? Math.min(250, Math.max(75, zoom + delta)) : 100;
    document.body.style.setProperty('--zoom', zoom + '%');
    $('#fit').textContent = zoom + '%';
    revealAssignment();
  };

$('#approve').onclick = () => {
  if (!current.visible || current.provisional || current.loading || check.disabled || !check.checked) return;
  Object.assign(current, approval(current, check.checked));
  save(current);
  queueUpdate(current);
  advance();
};
$('#flag').onclick = () => {
  if (!current?.available || current.loading) return;
  if (current.status === 'flagged') {
    current.keepFlag = false;
    invalidate(
      current,
      current.error ? 'error' : current.layout && !current.provisional ? 'ready' : 'unpaired',
    );
    details();
    queueUpdate(current);
    save(current);
  } else {
    current.keepFlag = true;
    invalidate(current, 'flagged');
    if (!current.provisional) save(current);
    queueUpdate(current);
    advance();
  }
};

$('#export').onclick = async () => {
  let done = 0;
  try {
    const approved = batch.items.filter((s) => s.status === 'approved');
    if (!approved.length) throw Error('No approved scans.');
    if (!window.showDirectoryPicker)
      throw Error('Use desktop Chrome or Edge on localhost for folder export.');
    const folder = await window.showDirectoryPicker({ mode: 'readwrite', id: 'approved-comments' });
    activity('Preparing approved PDFs', 'Checking attachments…');
    for (let i = 0; i < approved.length; i++) {
      const s = approved[i];
      if (attachmentParts(s).length) {
        $('#step').textContent = 'Loading attachments (' + (i + 1) + ' of ' + approved.length + ')';
        await hydrateItemParts(batch, s, batch.foreground);
      }
    }
    const items = exportable(batch.items);
    activity('Saving approved PDFs', '0 of ' + items.length);
    await writeApproved(
      folder,
      items,
      (s) => approvedPDF(s, fontData, font, (part) => resolvePdfPart(batch, s, part, batch.foreground)),
      (n) => {
        done = n;
        $('#step').textContent = n + ' of ' + items.length;
      },
    );
    alertUser('Saved ' + done + ' approved PDFs to ' + folder.name + '.');
  } catch (e) {
    if (e.name !== 'AbortError' || busy.open) alertUser('Saved ' + done + ' PDFs. ' + e.message);
  } finally {
    busy.close();
  }
};
