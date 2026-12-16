import { MsgReader, fontkit } from './vendor/tools.js';
import { icon } from '../src/icons.js';
import {
  readMessage,
  pathOf,
  byName,
  byContent,
  align,
  layout,
  issue,
  invalidate,
  approval,
  exportable,
} from './model.js';
import { withScan, render, recognize } from './scan.js';
import { record, restore, hash, access } from './store.js';
import { sheet, approvedPDF, writeApproved } from './output.js';

const $ = (selector) => document.querySelector(selector);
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
  active = -1,
  zoom = 100,
  view = 0,
  drag,
  pending = 0,
  storageError = false;
const busy = $('#busy'),
  filter = $('#filter'),
  jump = $('#jump'),
  pair = $('#pair'),
  check = $('#checked');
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
  if (!s.key || batch.demo) return;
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

$('#begin').onclick = $('#open').onclick = () => $('#folders').showModal();
$('#cancel').onclick = () => $('#folders').close();
$('#folders form').onsubmit = (e) => {
  e.preventDefault();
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
  const messages = [],
    errors = [];
  const sort = (a, b) => a.path.localeCompare(b.path, undefined, { numeric: true });
  const includeCodes = $(demo ? '#sampleCodes' : '#includeCodes').checked;
  const items = scans
    .map((file) => ({ file, path: pathOf(file), status: 'waiting', notes: '', marks: [], includeCodes }))
    .sort(sort);
  activity('Reading messages');
  try {
    for (const file of msgFiles) {
      $('#step').textContent =
        messages.length + errors.length + 1 + ' of ' + msgFiles.length + ' · ' + file.name;
      try {
        const bytes = await file.arrayBuffer();
        const digest = await hash(bytes);
        const data = new MsgReader(bytes).getFileData();
        messages.push({ ...readMessage(data), path: pathOf(file), digest });
      } catch (e) {
        errors.push(pathOf(file) + ' (' + e.message + ')');
      }
    }
    if (!messages.length) throw Error('No readable MSG files. ' + errors[0]);
    messages.sort(sort);
    const run = { items, messages, demo, indexing: true };
    batch = run;
    $('#alert').hidden = true;
    if (errors.length) alertUser(errors.length + ' unreadable messages. ' + errors.slice(0, 3).join(', '));
    $('#welcome').hidden = true;
    $('#workspaceReview').hidden = false;
    $('#mode').hidden = false;
    $('#mode').textContent = (demo ? 'Sample · ' : '') + (includeCodes ? 'Numbers + codes' : 'Numbers only');
    $('#marks').classList.toggle('numbers', !includeCodes);
    $('#saved').textContent = demo ? 'Sample · not saved' : 'Local only';
    filter.replaceChildren(new Option('All', 'all'));
    pair.replaceChildren(
      new Option('Select a message…', ''),
      ...messages.map((m, i) => new Option(m.path, i)),
    );
    show(items[0]);
    prepare(run).catch((e) => alertUser(e.message));
  } catch (e) {
    alertUser(e.message);
  } finally {
    busy.close();
  }
}

// Check prior decisions independently so a large resumed batch doesn't have
// to wait for OCR on the first outstanding comment.
async function prepare(run) {
  const { items, messages, demo } = run;
  for (const [index, s] of items.entries()) {
    if (run !== batch) return;
    if (index % 10 === 0)
      $('#progress').textContent = 'Checking previous reviews · ' + (index + 1) + ' of ' + items.length;
    try {
      s.key =
        'v1/' +
        (s.includeCodes ? 'codes/' : 'numbers/') +
        s.path +
        '/' +
        (await hash(await s.file.arrayBuffer()));
      const saved = demo ? null : await access(s.key).catch(failedSave);
      if (!restore(s, saved, messages, font)) continue;
    } catch (e) {
      s.status = 'error';
      s.error = e.message;
    }
    if (run !== batch) return;
    if (s === current) refresh(s);
  }
  if (run !== batch) return;
  run.indexing = false;
  queue();
  while (run === batch) {
    const s = current.status === 'waiting' ? current : items.find((i) => i.status === 'waiting');
    if (!s) return;
    s.status = 'reading';
    refresh(s);
    try {
      s.analysis = await recognize(
        s.file,
        (n, total) => {
          s.count = total;
          s.progress = 'Reading page ' + n + ' of ' + total + '…';
          if (s === current) $('#info').textContent = s.progress;
        },
        s.includeCodes,
      );
      if (run !== batch) return;
    } catch (e) {
      if (run !== batch) return;
      s.analysis = [];
      s.warning = 'Recognition unavailable. Check the scan and add marks manually. ' + e.message;
    }
    const named = byName(s, messages);
    const match = named || byContent(s.analysis, messages);
    if (match) draft(s, match, named ? 'File name' : 'Text match');
    else {
      s.status = s.keepFlag ? 'flagged' : 'unpaired';
      refresh(s);
    }
  }
}

function draft(s, message, method) {
  s.message = message;
  s.method = method;
  s.alignment = align(s.analysis || [], message);
  s.layout = layout(message, s.alignment, font);
  s.marks = s.layout.marks;
  invalidate(s, s.keepFlag ? 'flagged' : 'ready');
  s.keepFlag = false;
  save(s);
  refresh(s);
}

function refresh(s) {
  if (s === current) details();
  queue();
}
function filtered() {
  return batch.items.filter((s) => filter.value === 'all' || s.status === filter.value);
}
function queue() {
  const { items } = batch,
    counts = {};
  for (const s of items) counts[s.status] = (counts[s.status] || 0) + 1;
  const f = filter.value || 'all';
  filter.replaceChildren(
    new Option('All comments (' + items.length + ')', 'all'),
    ...Object.entries(states).map(([key, label]) => new Option(label + ' (' + (counts[key] || 0) + ')', key)),
  );
  filter.value = f;
  const options = [];
  items.forEach((s, i) => {
    if (s === current || f === 'all' || f === s.status)
      options.push(new Option(i + 1 + ' · ' + s.path + ' — ' + states[s.status], i, false, s === current));
  });
  jump.replaceChildren(...options);
  $('#prev').disabled = jump.selectedIndex <= 0;
  $('#next').disabled = jump.selectedIndex >= options.length - 1;
  const waiting = (counts.waiting || 0) + (counts.reading || 0);
  $('#progress').textContent =
    (counts.approved || 0) +
    ' approved · ' +
    (counts.flagged || 0) +
    ' flagged' +
    (waiting ? ' · ' + waiting + ' preparing' : '');
  $('#export').disabled = batch.indexing || !counts.approved;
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
  active = -1;
  drag = null;
  $('#details').scrollTop = 0;
  $('#source').scrollTop = $('#draft').scrollTop = 0;
  $('#source').scrollLeft = $('#draft').scrollLeft = 0;
  if (matchMedia('(max-width:780px)').matches) window.scrollTo(0, 0);
  queue();
  details();
  preview(s, ++view);
}
async function preview(s, id) {
  const source = $('#source');
  source.textContent = 'Opening scan…';
  $('#scanPages').textContent = '';
  s.visible = false;
  buttons();
  try {
    await withScan(s.file, async (pdf) => {
      if (id !== view) return;
      source.replaceChildren();
      s.count = pdf.numPages;
      $('#scanPages').textContent = pages(pdf.numPages);
      for (let i = 1; i <= pdf.numPages; i++) {
        const canvas = await render(pdf, i);
        if (id !== view) return;
        canvas.setAttribute('aria-label', 'Scan page ' + i);
        source.append(canvas);
      }
    });
    if (id === view) {
      s.visible = true;
      buttons();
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
function details() {
  const s = current;
  active = -1;
  check.checked = false;
  pair.value = s.message ? String(batch.messages.indexOf(s.message)) : '';
  pair.disabled = ['waiting', 'reading', 'error'].includes(s.status);
  $('#notes').value = s.notes;
  $('#notes').disabled = pair.disabled;
  $('#info').textContent = s.message
    ? [
        s.method + ' · Check the pairing.',
        s.message.attachments ? s.message.attachments + ' attachment(s) excluded.' : '',
        !s.alignment.breaks.length ? 'No body lines matched.' : '',
        s.warning,
      ]
        .filter(Boolean)
        .join(' ')
    : s.error ||
      s.warning ||
      (s.status === 'unpaired'
        ? 'No unique match. Choose the correct MSG.'
        : s.progress || 'Waiting for recognition…');
  entries();
  digital();
  buttons();
}

pair.onchange = async () => {
  const s = current,
    message = batch.messages[+pair.value];
  if (
    !pair.value ||
    message === s.message ||
    (s.message && !confirm('Changing the message replaces the draft and clears approval. Continue?'))
  ) {
    pair.value = s.message ? String(batch.messages.indexOf(s.message)) : '';
    return;
  }
  if (!s.analysis) {
    activity('Rechecking scan');
    try {
      s.analysis = await recognize(s.file, () => {}, s.includeCodes);
    } catch {
      s.warning = 'Recognition unavailable. Add marks manually.';
    } finally {
      busy.close();
    }
  }
  draft(s, message, 'Manual match');
};

function entries() {
  $('#marks').innerHTML = current.marks
    .map(
      (m, i) =>
        '<div class="entry' +
        (i === active ? ' active' : '') +
        '" data-id="' +
        i +
        '">' +
        '<button class="locate" title="Show scan and digital lines">' +
        icon('scan') +
        (m.page ? 'Scan p. ' + m.page + ' · OCR ' + esc(m.raw || 'unclear') : 'Manual mark ' + (i + 1)) +
        '</button>' +
        [
          ['first', 'From'],
          ['last', 'To'],
          ['number', 'Number'],
          ['code', 'Code'],
        ]
          .filter(([k]) => k !== 'code' || current.includeCodes)
          .map(
            ([k, label]) =>
              '<label>' +
              label +
              '<input data-field="' +
              k +
              '" value="' +
              esc(m[k] || '') +
              '" ' +
              (k === 'first' || k === 'last'
                ? 'type="number" min="1" max="' + current.layout.body.length + '"'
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
        '</button></div>',
    )
    .join('');
}

function digital() {
  const s = current;
  $('#draftPages').textContent = s.layout ? pages(s.layout.pages) : '';
  if (!s.layout) {
    $('#draft').textContent =
      s.error ||
      (s.status === 'unpaired'
        ? 'Choose an original message to build the draft.'
        : 'Preparing the digital copy…');
    return;
  }
  const result = [];
  for (let p = 1; p <= s.layout.pages; p++) {
    const { rows, labels } = sheet(s, p, font);
    let svg = '<svg viewBox="0 0 612 792" aria-label="Digital page ' + p + '">';
    for (const { heading, text, id, y } of rows) {
      const selected = s.marks[active];
      const highlight = selected && selected.first <= id && selected.last >= id;
      svg +=
        '<g ' +
        (heading ? '' : 'data-row="' + id + '"') +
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
    for (const m of labels)
      svg +=
        '<g data-index="' +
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
    result.push(svg + '<text x="295" y="769" font-size="9">' + p + ' / ' + s.layout.pages + '</text></svg>');
  }
  $('#draft').innerHTML = result.join('');
}

function buttons() {
  const s = current;
  const problem = issue(s);
  $('#status').textContent = states[s.status];
  $('#status').dataset.status = s.status;
  $('#warning').textContent =
    s.error ||
    (s.layout
      ? problem || (!s.marks.length ? 'No marks. Verify the scan before approving an unmarked copy.' : '')
      : '');
  $('#add').disabled = !s.layout;
  check.disabled = !s.visible || !!problem || s.status === 'approved';
  $('#approve').disabled = check.disabled || !check.checked;
  $('#flag').disabled = ['waiting', 'reading'].includes(s.status);
  $('#flag').textContent = s.status === 'flagged' ? 'Return to review' : 'Flag for follow-up & next';
}
function edit() {
  check.checked = false;
  if (current.status === 'approved') {
    invalidate(current);
    queue();
  }
  buttons();
  save(current);
}
check.onchange = buttons;
$('#notes').oninput = (e) => {
  current.notes = e.target.value;
  edit();
};
$('#marks').oninput = (e) => {
  const field = e.target.dataset.field;
  if (!field) return;
  active = +e.target.closest('.entry').dataset.id;
  current.marks[active][field] = ['first', 'last'].includes(field) ? Number(e.target.value) : e.target.value;
  digital();
  edit();
};
function locate(i) {
  active = i;
  const m = current.marks[i];
  entries();
  digital();
  $('#marks').children[i].scrollIntoView({ block: 'nearest' });
  $('#draft [data-row="' + m.first + '"]')?.scrollIntoView({ block: 'center' });
  const page = $('#source').children[m.page - 1];
  if (page) {
    const area = $('#source');
    area.scrollTop +=
      page.getBoundingClientRect().top -
      area.getBoundingClientRect().top +
      page.clientHeight * m.center -
      area.clientHeight / 2;
    area.scrollLeft = area.scrollWidth;
  }
}
$('#marks').onclick = (e) => {
  const button = e.target.closest('button');
  if (!button) return;
  const i = +button.closest('.entry').dataset.id;
  if (button.matches('.remove')) {
    current.marks.splice(i, 1);
    active = -1;
    entries();
    digital();
    edit();
  } else locate(i);
};
function add(first, last) {
  active = current.marks.length;
  current.marks.push({ first, last, number: '', code: '' });
  entries();
  digital();
  edit();
  $('#marks')
    .children[active].querySelector(first ? '[data-field=number]' : 'input')
    .focus();
}
$('#add').onclick = () => add(0, 0);
$('#draft').onpointerdown = (e) => {
  if (e.button !== 0) return;
  const row = e.target.closest('[data-row]');
  if (row) drag = +row.dataset.row;
  const label = e.target.closest('[data-index]');
  if (label) locate(+label.dataset.index);
};
document.onpointerup = (e) => {
  const row = e.target.closest('[data-row]');
  if (drag && row) add(Math.min(drag, +row.dataset.row), Math.max(drag, +row.dataset.row));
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
  };

$('#approve').onclick = () => {
  if (!current.visible) return;
  Object.assign(current, approval(current, check.checked));
  save(current);
  advance();
};
$('#flag').onclick = () => {
  if (current.status === 'flagged') {
    invalidate(current, current.error ? 'error' : current.layout ? 'ready' : 'unpaired');
    details();
    queue();
    save(current);
  } else {
    invalidate(current, 'flagged');
    save(current);
    advance();
  }
};

$('#export').onclick = async () => {
  let done = 0;
  try {
    const items = exportable(batch.items);
    if (!window.showDirectoryPicker)
      throw Error('Use desktop Chrome or Edge on localhost for folder export.');
    const folder = await window.showDirectoryPicker({ mode: 'readwrite', id: 'approved-comments' });
    activity('Saving approved PDFs', '0 of ' + items.length);
    await writeApproved(
      folder,
      items,
      (s) => approvedPDF(s, fontData, font),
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
