import { setupStart, guide } from './start.js';
import { MapCanvas } from './mapCanvas.js';
import { reportFrame, readImage, decodeImages } from './frames.js';
let images = {};
import { formatArea, formatDistance, LocalProjection, METERS_PER_FOOT, SQ_METERS_PER_ACRE } from './geo.js';
import {
  GroupedSession,
  autoGroup,
  countPieces,
  groupName,
  groupSets,
  maxGroups,
  moveToGroup,
  pickAt,
  pickGroup,
  pickInside,
  pickedFeatures,
  ungrouped,
  outlineSettings,
  splitAtGaps,
} from './groups.js';
import { outlineOnly } from './contacts.js';
import { MAX_VERTICES } from './polygonOptimizer.js';
import { generateShapefileZip } from './shapefileWriter.js';
import { generateGeoJson, generateKml } from './kmlWriter.js';
import { SAMPLES } from './samples.js';
import { icon } from './icons.js';
import { example, trailExample } from './example.js';
import {
  readLayer,
  referenceLayers,
  leftOut,
  includeOmitted,
  numbered,
  services,
  colors,
  point,
  assess,
  layerColor,
  symbolOf,
} from './layers.js';
import { categories, mapSites, coverageWarning, covers, originOf, originsChecked } from './catalog.js';
import { originHtml } from './origins.js';
import { products, legacy } from './cells.js';
import { areaPicker } from './areaPicker.js';
import { envelope, usa } from './overview.js';
import { reviewUI } from './reviewUI.js';
import { paths } from './workflows.js';
import { groupsAt, outlineGap, screeningLog, summary } from './evidence.js';
import { parseCoordinates } from './gis.js';
import { createProject, readProject, selected, onWorld } from './project.js';
import { renderSheet, snapshot, formats } from './figure.js';
import { resources, followup, lawChecked } from './resources.js';
import { compile, draft, wordFile, kinds, validateTemplate } from './documents.js';
import { History, sameBoundary, clearLayers } from './history.js';
import { keepFocus, remember } from './focus.js';
import { searchControls, searchState, updateSearch, validateBoundary } from './numberFields.js';
import { citationLinks, draftChecks, trackingControl } from './draftChecks.js';

const $ = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const esc = (s) =>
  String(s ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
const modal = $('#modal'),
  panel = $('#inspector'),
  work = $('#workspace'),
  sheet = $('#sheet');
all('[data-i]').forEach((el) => (el.outerHTML = icon(el.dataset.i)));
// Name icon-only controls from their tooltip. Controls with visible text keep
// that text as their name so speech input users can say what they see.
all('[title]').forEach((el) => el.textContent.trim() || el.setAttribute('aria-label', el.title));

const start = setupStart($('#start'));
let p,
  result,
  hits = [],
  near = [],
  worker,
  page = 'map',
  tab = 'layers',
  state = '',
  tool = 'pan',
  toastTimer,
  target = null,
  opened = 0,
  picking = false,
  // Pieces picked with the group tool, and the number typed for automatic groups.
  picked = new Set(),
  groupCount = null,
  // In meters, so a change of units keeps the distance.
  groupGap = null,
  // Outlines for the current settings. A large site gets a quick one, then a
  // precise one that is still `refining` when the quick one appears.
  outlines = {},
  refining = false,
  // Features the current outlines were asked to stay off.
  kept = [];
const history = new History();
const modifier = /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const map = new MapCanvas($('#viewport'), {
  onHoverCoords: (lat, lon) => ($('#coords').textContent = `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`),
  onRender: () => updateHint(),
  onPlace: (coords) => {
    if (tool === 'point') {
      p.features.push(point(coords, `Point ${p.features.length + 1}`));
      showNewPoints();
      compute();
    } else if (tool === 'group') {
      const key = pickAt(p.features, included, toCanvas, toCanvas(...coords));
      if (key) picked.has(key) ? picked.delete(key) : picked.add(key);
      showPicked();
    } else {
      map.measure.push(coords);
      map.scheduleRender();
    }
  },
  onLoop: (loop) => {
    for (const key of pickInside(p.features, included, toCanvas, loop)) picked.add(key);
    showPicked();
  },
});
const included = (f) => selected(p, f);
const toCanvas = (lon, lat) => map.toScreen(lon, lat);
const grouped = () => result?.parts.length > 1;
// Pass undoable for a removal so the message offers a way back.
function notify(msg, undoable = false) {
  clearTimeout(toastTimer);
  $('#toast').innerHTML = esc(msg) + (undoable ? '<button type="button" data-act="undo">Undo</button>' : '');
  $('#toast').hidden = false;
  // Longer messages stay long enough to read.
  toastTimer = setTimeout(
    () => ($('#toast').hidden = true),
    Math.max(undoable ? 9000 : 5000, msg.length * 70),
  );
}

// Record an edit once the current handler finishes, so callers can report it
// before or after they update the project.
let edit = null;
function changed(label, key) {
  if ($('#toast button')) $('#toast').hidden = true;
  if (!edit) queueMicrotask(recordEdit);
  edit = { label, key };
}
function recordEdit() {
  if (!edit) return;
  history.record(p, images, edit.label, edit.key);
  edit = null;
  showHistory();
}
function showHistory() {
  for (const key of ['undo', 'redo']) {
    const label = history[key + 'Label'];
    const button = $('#' + key);
    button.disabled = !label;
    const name = key === 'undo' ? 'Undo' : 'Redo';
    button.title = `${name}${label ? ': ' + label : ''} (${modifier}${key === 'undo' ? 'Z' : 'Y'})`;
    button.setAttribute('aria-label', name + (label ? ': ' + label : ''));
  }
  const { dirty } = history;
  $('#save').classList.toggle('unsaved', dirty);
  $('#save .sr').textContent = dirty ? ' · unsaved changes' : '';
  $('#save').title = `Save project file (${modifier}S)${dirty ? ' · Unsaved changes' : ''}`;
  // Titles reach browser history, so this never includes the project name.
  document.title = (dirty ? '• ' : '') + 'NEPA / SEPA Review Tool';
}
function step(direction) {
  recordEdit();
  const state = history[direction]();
  if (!state) return;
  const before = p;
  p = state.project;
  images = state.art;
  showHistory();
  if (sameBoundary(before, p)) refresh();
  else compute();
  notify(`${direction === 'undo' ? 'Undone' : 'Redone'}: ${state.label}`);
}
// The control that opened a dialog may be redrawn before the dialog closes.
function focused() {
  const el = document.activeElement,
    main = $('main');
  return el !== main && main.contains(el) ? remember(main, el) : null;
}
let opener = null;
modal.addEventListener('close', () => {
  if (modal.open) return;
  // Until the next frame, focus can still be on a button in the closed dialog.
  const el = document.activeElement;
  if (el === document.body || modal.contains(el)) opener?.()?.focus({ preventScroll: true });
  opener = null;
});
function dialog(title, content, submit) {
  modal.innerHTML = `<form><div class="line"><h2 id="modalTitle">${esc(title)}</h2><button type="button" data-act="close" aria-label="Close">${icon('x')}</button></div>${content}
    ${submit ? '<p class="formError warning" role="alert" hidden></p><div class="end"><button type="button" data-act="close">Cancel</button><button class="primary">Apply</button></div>' : ''}</form>`;
  modal.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    if (submit) {
      try {
        submit(Object.fromEntries(new FormData(e.target)));
        modal.close();
      } catch (err) {
        // Keep the form open so nothing has to be typed again.
        const alert = modal.querySelector('.formError');
        alert.textContent = err.message;
        alert.hidden = false;
      }
    }
  };
  if (modal.open) return;
  opener = focused();
  modal.showModal();
}
modal.onclick = (e) => {
  if (e.target === modal) modal.close();
};
function action(id, label, glyph = 'right', extra = '') {
  return `<button type="button" class="menu" data-act="${id}" ${extra}>${icon(glyph)}${esc(label)}</button>`;
}
const field = (name, label, value, extra = '') =>
  `<label>${label}<input name="${name}" value="${esc(value)}" ${extra}></label>`;
const options = (obj, value) =>
  Object.entries(obj)
    .map(([k, v]) => `<option value="${esc(k)}" ${k === value ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
const check = (id, label, value) =>
  `<label class="check"><input type="checkbox" data-setting="${id}" ${value ? 'checked' : ''}>${esc(label)}</label>`;
const bases = {
  ...products,
  overview: 'US overview',
  raster: 'Local map image',
  sample: 'USGS Topo · Snoqualmie',
  grid: 'Coordinate grid',
};
const reviews = reviewUI({
  esc,
  options,
  notify,
  download,
  refresh: workspace,
  work,
  side: panel,
  getData: () => ({ p, hits, near, result, waiting: unsettled() }),
  changed,
  intro: () => reviewGuide(),
});
function loadProject(data, art = {}) {
  reviews.reset();
  preview = false;
  work.replaceChildren();
  panel.replaceChildren();
  images = art;
  p = data;
  edit = null;
  target = null;
  opened++;
  waiting.length = 0;
  hiddenGuides.clear();
  groupCount = null;
  groupGap = null;
  history.reset(p, images);
  showHistory();
  setTool('pan');
  navigate('map');
  tab = 'layers';
  map.centerX = 0.16;
  map.centerY = 0.35;
  map.worldPx = 1600000;
  if (p.view) [map.centerX, map.centerY, map.worldPx] = p.view;
  compute(!p.view);
  if (!p.view && !p.features.length) map.showBox(usa);
}
let revision = 0;
const calculating = 'Calculating boundary…';
const waiting = [];
// Exports wait for the current settings instead of using an outdated boundary.
// The outline that screening and exports should use is still on its way.
const unsettled = () => state === calculating || (refining && p.precise);
async function boundaryReady() {
  if (unsettled()) await new Promise((resolve) => waiting.push(resolve));
}
const sameList = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
const toKeepClear = () => clearLayers(p).flatMap((l) => l.features);
const siteSets = () =>
  groupSets(p.groups, p.features.filter(included))
    .filter((s) => s.features.length)
    .map(({ id, features }) => ({ id, features }));
function compute(fit = false, reuse = false) {
  const requestId = ++revision;
  // A busy worker cannot take new settings until it finishes.
  if (!reuse || refining || state === calculating) {
    worker?.terminate();
    worker = null;
  }
  result = null;
  outlines = {};
  refining = false;
  hits = [];
  near = [];
  const features = p.features.filter(included);
  map.setData({ includedFeatures: features, excludedFeatures: p.features.filter((f) => !included(f)) });
  // Picks refer to feature positions, which may have changed.
  if (!reuse) {
    picked.clear();
    showPicked();
  }
  state = features.length ? calculating : 'Select or add site geometry';
  const avoid = toKeepClear(),
    moved = !sameList(avoid, kept);
  kept = avoid;
  render();
  const settle = () => waiting.splice(0).forEach((resolve) => resolve());
  if (!features.length) return settle();
  if (fit) map.fitToBounds();
  const sets = siteSets();
  const own = Object.fromEntries(sets.map(({ id }) => [id, outlineSettings(p, id)]));
  const finish = (res, error, quick = false) => {
    const failed = error || (res.verification.valid ? '' : 'Boundary verification failed');
    if (outlines.quick) {
      // Keep the quick outline when the precise one fails or runs out of time.
      refining = false;
      if (failed || res.coarse) outlines.late = true;
      else if (!kept.length && res.areaSqMeters >= outlines.quick.areaSqMeters) outlines.same = true;
      else outlines.precise = res;
      if (p.precise && outlines.precise) refresh();
      else render();
      return settle();
    }
    state = failed;
    if (!failed) outlines[quick ? 'quick' : 'precise'] = res;
    refining = quick && !failed;
    refresh();
    if (!(refining && p.precise)) settle();
    if (fit) map.fitToBounds();
  };
  // Without a worker this runs on the page, so stop at the quick outline.
  function fallback() {
    try {
      const session = new GroupedSession(sets);
      session.keepClear(avoid);
      finish(session.compute({ quick: true }, own));
      if (result && session.large && p.mode !== 'convex') {
        outlines = { quick: result, late: true };
        render();
      }
    } catch (e) {
      finish(null, e.message);
    }
  }
  try {
    const initialize = !worker;
    worker ??= new Worker(new URL('./optimizerWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.requestId !== revision) return;
      if (data.type === 'result' || data.type === 'error') finish(data.result, data.message, data.quick);
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      if (outlines.quick) finish(null, 'Precise outline unavailable');
      else fallback();
    };
    if (initialize) worker.postMessage({ type: 'setFeatures', sets, requestId });
    if (initialize ? avoid.length : moved) worker.postMessage({ type: 'keepClear', features: avoid });
    worker.postMessage({ type: 'compute', requestId, own });
  } catch {
    fallback();
  }
}
function refresh() {
  // A layer that the outline stays off was added, changed or removed.
  if (!sameList(toKeepClear(), kept)) return compute(false, true);
  result = (p.precise && outlines.precise) || outlines.quick || outlines.precise || null;
  const checks = assess(result?.rings, p.layers, p.searchMeters, result?.holes);
  hits = checks.map((c) => c.hits);
  near = checks.map((c) => c.near);
  if (result) {
    result.where = checks.map((c) => c.where);
    result.inner = checks.map((c) => c.inner);
    const sets = siteSets().map(({ id, features }) => ({
      features,
      buffer: result.parts.find((r) => r.id === id).effectiveBufferMeters,
    }));
    result.outlineOnly = outlineOnly(sets, hits);
  }
  render();
}
function figure() {
  map.setOptions({
    base: p.base,
    saved: p.offline[p.base],
    legacyImage: legacy(p, p.base),
    raster: { ...p.raster, image: images.raster },
    siteColor: p.figure.frame?.siteColor || '#143f71',
    outline: p.outline,
    sites: p.sites,
    layers: p.layers,
    rings: result?.rings || [],
    holes: result?.holes || [],
    ghosts: result?.parts.map((r) => r.convexRingWgs84) || [],
    ringNames: grouped() && p.groupNames ? result.parts.map((r) => groupName(p, r.id)) : [],
    showConvexGhost: p.ghost,
    showVertexNumbers: p.labels,
    showNames: p.names,
    showExcluded: p.excluded,
    unitSystem: p.units,
  });
  $('#layout span').textContent = formats[p.figure.format][0];
  $('#layout').setAttribute('aria-label', formats[p.figure.format][0] + ' · Sheet format and templates');
  renderSheet(sheet, map, p, images);
  $('.tools').hidden = !!images.plate;
  $('#plateLabel').hidden = !images.plate;
  $('#coords').hidden = $('#projection').hidden = !!images.plate;
  if (images.plate) $('#basemap').textContent = 'Finished map · Frame settings';
}
// Rebuilding a panel while a button is held down loses the click, and doing it
// during a change event loses the field that Tab is moving to. Wait for both.
let pressing = false,
  settling = false,
  stale = false;
function letGo() {
  if (!pressing && !settling && stale) render();
}
function render() {
  stale = pressing || settling;
  if (stale) return;
  $('#sample').hidden = !p.sample;
  $('#location').textContent = p.location || 'Set project location';
  $('#project span').textContent = p.name;
  $('#flags').textContent = hits.filter((a, i) => a.length || near[i].length).length || '';
  $('#basemap').innerHTML =
    `<div class="thumb ${p.base === 'overview' ? 'overview' : p.base === 'grid' ? 'grid' : ''}">${p.base === 'overview' ? icon('globe') : ''}</div><div><h3>Basemap</h3>${esc(bases[p.base])}${p.offline[p.base] ? ' · ' + p.offline[p.base].cells.length + (p.offline[p.base].cells.length === 1 ? ' cell' : ' cells') : ''}</div>${icon('down')}`;
  panel.style.setProperty('--site', p.figure.frame?.siteColor || '#143f71');
  $('#status').textContent =
    state ||
    `${formatArea(result.areaSqMeters, p.units).primary}  ·  ${grouped() ? result.parts.length + ' outlines  ·  ' : ''}${result.verification.vertexCount} vertices${result === outlines.quick ? '  ·  quick outline' : ''}`;
  figure();
  mapGuide();
  inspector();
  workspace();
}
// One next step above the map while a project still needs a site or a basemap.
const hiddenGuides = new Set();
function mapGuide() {
  const bar = $('#mapGuide');
  const any = p.features.some(included);
  const id = images.plate || tool === 'group'
    ? ''
    : !p.features.length
      ? 'site'
      : !any
        ? 'filter'
        : p.base === 'overview'
          ? 'basemap'
          : outlines.quick && outlines.precise && !p.precise
            ? 'precise'
            : '';
  bar.hidden = !id || hiddenGuides.has(id);
  if (bar.hidden || bar.dataset.step === id) return;
  bar.dataset.step = id;
  const [title, text, actions] = {
    site: [
      'Add your site',
      'The boundary, screening and report figures all build from it. You can also zoom in and use Add site point.',
      btn('data-act="import"', 'Import data', 'upload') +
        btn('data-act="coordinates"', 'Enter coordinates', 'pin'),
    ],
    filter: [
      'All site features are filtered out',
      'Include the features that describe the site.',
      btn('data-act="features"', 'Filter features', 'layers'),
    ],
    basemap: [
      'Add a detailed basemap',
      'The US overview is generalized and unsuitable for a site figure.',
      btn('data-act="areas"', 'Download map areas', 'download') +
        btn('data-act="base:grid"', 'Use coordinate grid', 'map'),
    ],
    precise: [
      'The precise outline is ready',
      'It uses more site detail than the quick one shown now.',
      btn('data-act="usePrecise"', 'Use precise outline', 'check'),
    ],
  }[id];
  bar.innerHTML = `<p><strong>${title}</strong> ${text}</p><div class="actions">${actions}<button type="button" data-act="hideGuide" aria-label="Hide this tip">${icon('x')}</button></div>`;
}
const swatch = (symbol, color = 'inherit', extra = '') =>
  `<span class="swatch ${symbol} ${extra}" style="--ink:${color}"></span>`;
const layerSwatch = (l) => swatch(l.features.length ? symbolOf(l.features) : 'area', layerColor(l));
function row(mark, label, visible, edit, key, count = '') {
  return `<div class="layer ${visible ? '' : 'muted'}"><button data-act="${edit}">${mark}<span>${esc(label)}</span>${count !== '' ? `<small>${count}</small>` : ''}</button>
    <button aria-label="${visible ? 'Hide' : 'Show'} ${esc(label)}" data-act="toggle:${key}">${icon(visible ? 'eye' : 'off')}</button>
    <button aria-label="Options for ${esc(label)}" data-act="${edit}">${icon('more')}</button></div>`;
}
function inspector() {
  // Replacing a number field mid-entry moves its caret. Leave an uncommitted
  // value alone and update only the results. Its change event redraws the rest.
  const el = document.activeElement;
  const results = $('#boundaryResult');
  if (
    results &&
    page === 'map' &&
    tab === 'boundary' &&
    el.type === 'number' &&
    panel.contains(el) &&
    el.value !== el.defaultValue
  ) {
    results.innerHTML = boundaryResult();
    const list = panel.querySelector('.groups');
    if (list) list.innerHTML = groupList();
    panel.querySelector('[data-act=shape]').disabled = !result;
    return;
  }
  const rejected = panel.querySelectorAll('input[data-setting][aria-invalid=true]');
  keepFocus($('main'), drawInspector);
  for (const previous of rejected) {
    const next = panel.querySelector(`input[data-setting="${previous.dataset.setting}"]`);
    if (next && next.max === previous.max && next.defaultValue === previous.defaultValue) {
      next.value = previous.value;
      validateBoundary(next);
    }
  }
}
function boundaryResult() {
  if (!result) return `<p>${esc(state)}</p>`;
  const v = result.verification;
  const area = (m) => formatArea(m, p.units).primary;
  const pairs = result.overlaps.map((ids) => ids.map((id) => groupName(p, id)).join(' and '));
  const lines = [
    grouped() ? `${result.parts.length} outlines, totals below` : '',
    p.mode === 'concave' && result.usedConvexFallback ? 'Convex fallback' : '',
    `${area(result.areaSqMeters)} · ${v.vertexCount} vertices`,
    result.hollowSqMeters ? `${area(result.hollowSqMeters)} of hollow areas left out` : '',
    `Perimeter ${formatDistance(result.perimeterMeters, p.units)}`,
    `Clearance ${formatDistance(v.minClearance, p.units)}`,
    result.savingsPercent > 0 ? result.savingsPercent.toFixed(1) + '% smaller than convex' : '',
  ];
  return `<div class="stats"><strong>${icon('check')}Containment verified</strong>${lines.filter(Boolean).join('<br>')}</div>
    ${outlineNote()}${reachNotes()}
    ${pairs.length ? `<p class="warning">Outlines overlap: ${esc(pairs.join('; '))}. The total counts shared land more than once. Use a smaller buffer or fewer groups to separate them.</p>` : ''}`;
}
// Which of the two outlines a large site is using.
function outlineNote() {
  if (result.coarse)
    return '<p class="warning">This site took too long to outline in detail, so this outline is coarse. Filter project features or split the site into groups for a closer fit.</p>';
  if (!outlines.quick) return '';
  const { precise } = outlines;
  const text = result === precise
    ? 'Screening and exports use the precise outline.'
    : `Screening and exports use a quick outline of this large site. ${
        precise
          ? `The precise one is ready, at ${formatArea(precise.areaSqMeters, p.units).primary}.`
          : refining
            ? 'The precise one is being calculated in the background.'
            : outlines.same
              ? 'The precise one was no smaller, so the quick one stays in use.'
              : 'This device could not finish the precise one.'
      }`;
  return `<p class="fine">${esc(text)}</p>${precise && !p.precise ? btn('data-act="usePrecise"', 'Use precise outline', 'check') : ''}
    ${check('precise', 'Always use the precise outline', p.precise)}`;
}
// Overlaps that come from the drawn shape and not from the project itself.
function reachNotes() {
  const short = result.parts.filter((r) => r.clearVertices);
  const notes = short.map((r) => {
    const name = grouped() ? groupName(p, r.id) : 'The outline';
    const n = r.clearVertices;
    return `<p class="warning">${esc(name)} needs ${n} vertices to stay off the layers you chose.${n > MAX_VERTICES ? ` The limit is ${MAX_VERTICES}, so split it into smaller groups.` : ''}</p>
      ${n > MAX_VERTICES ? '' : btn(`data-act="clearVertices:${r.id}"`, `Use ${n} vertices`)}`;
  });
  const reached = p.layers.filter((_, i) => result.outlineOnly?.[i]?.size);
  const names = (list) => esc(list.map((l) => l.name).join(', '));
  const open = reached.filter((l) => !l.clear);
  if (p.mode === 'convex')
    return reached.length
      ? `<p class="warning">Only the drawn outline reaches some of ${names(reached)}. No project feature or its buffer comes that close. A convex hull cannot avoid them, so use the tight fit method.</p>`
      : '';
  if (open.length)
    notes.push(`<p class="warning">Only the drawn outline reaches some of ${names(open)}. No project feature or its buffer comes that close.</p>
      ${btn('data-act="keepClear"', 'Keep the outline off')}`);
  // The precise outline often clears what the quick one reaches.
  const way =
    result === outlines.quick && (outlines.precise || refining)
      ? `but this is the quick one. ${outlines.precise ? 'Try the precise outline.' : 'The precise one may stay clear.'}`
      : `across an enclosed area or between separate features. ${
          p.hollows ? 'Split the site at gaps.' : 'Leave out hollow areas, or split the site at gaps.'
        }`;
  if (!open.length && reached.length && !short.length)
    notes.push(`<p class="warning">The outline still reaches some of ${names(reached)}, ${way}</p>`);
  return notes.join('');
}
function groupList() {
  if (!p.groups.length) return '';
  return groupSets(p.groups, p.features)
    .map(({ id, name, features, vertices, buffer, hollows }) => {
      const part = result?.parts.find((r) => r.id === id);
      const n = countPieces(features.filter(included));
      const facts = [
        `${n} ${n === 1 ? 'feature' : 'features'}${n ? '' : ' included'}`,
        part && formatArea(part.areaSqMeters, p.units).primary,
        part && `${part.verification.vertexCount} vertices`,
        [vertices, buffer, hollows].some((v) => v !== undefined) && 'own settings',
      ];
      return `<li><button type="button" data-act="group:${id}" aria-label="Edit ${esc(name)}"><span>${esc(name)}
        <small>${facts.filter(Boolean).join(' · ')}</small></span>${icon('edit')}</button></li>`;
    })
    .join('');
}
// Separate outlines for separate sites, made by distance or by hand.
function groupPanel() {
  const count = countPieces(map.includedFeatures);
  const most = Math.min(maxGroups, count);
  const off = count < 2 ? 'disabled' : '';
  return `<hr><h3>Site groups</h3>
    ${p.groups.length ? `<ul class="groups">${groupList()}</ul>` : '<p>Give separate sites their own outlines.</p>'}
    <div class="groupCount"><label>Number of groups<input id="groupCount" type="number" min="2" max="${Math.max(2, most)}" step="1" value="${groupCount ?? Math.max(2, p.groups.length)}" ${off} aria-describedby="groupHelp groupError"></label>
    <button type="button" class="outline" data-act="autoGroup" ${off}>Group by distance</button></div>
    <div class="groupCount"><label>Gap (${p.units === 'metric' ? 'm' : 'ft'})<input id="groupGap" type="number" min="0" step="any" value="${groupGap === null ? (p.units === 'metric' ? 150 : 500) : +(groupGap / unitMeters()).toFixed(3)}" ${off} aria-describedby="groupHelp groupError"></label>
    <button type="button" class="outline" data-act="splitGaps" ${off}>Split at gaps</button></div>
    <div class="fieldError" id="groupError" role="alert"></div>
    <button type="button" class="outline wide" data-act="groupTool" ${off}>${icon('lasso')}Pick groups on the map</button>
    <p class="fine" id="groupHelp">${count < 2 ? 'Grouping needs at least two included features.' : 'Group by distance uses k-means on feature centers. Split at gaps keeps everything closer than the gap together. Both replace the current groups. Select a group to give it its own vertices, buffer or hollow areas.'}</p>
    ${p.groups.length ? check('groupNames', 'Label groups on the map', p.groupNames) + action('oneOutline', 'Use one outline', 'polygon') : ''}<hr>`;
}
const unitMeters = () => (p.units === 'metric' ? 1 : METERS_PER_FOOT);
function applyAutoGroups(atGaps = false) {
  const input = $(atGaps ? '#groupGap' : '#groupCount');
  const value = input.valueAsNumber;
  if (atGaps) groupGap = value > 0 ? value * unitMeters() : null;
  else groupCount = value;
  try {
    const next = atGaps
      ? splitAtGaps(p.features, included, value * unitMeters())
      : autoGroup(p.features, included, value);
    if (atGaps) groupCount = null;
    Object.assign(p, next);
    // Keep the typed number when the panel is redrawn.
    input.defaultValue = input.value;
    changed(atGaps ? 'split the site at gaps' : 'group features by distance');
    compute();
  } catch (e) {
    $('#groupError').textContent = e.message;
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
}
function showPicked() {
  map.setOptions({ picked: tool === 'group' ? pickedFeatures(p.features, picked) : [] });
  const bar = $('#groupBar');
  bar.hidden = tool !== 'group';
  if (bar.hidden) return;
  const none = picked.size ? '' : 'disabled';
  keepFocus(bar, () => {
    bar.innerHTML = `<p><strong role="status">${picked.size} picked</strong> Click features, or drag a loop around them.</p>
      <div class="actions"><button type="button" class="primary" data-act="newGroup" ${none}>New group</button>
      ${p.groups.length ? `<button type="button" class="outline" data-act="chooseGroup" ${none}>Move to…</button>` : ''}
      <button type="button" data-act="clearPicked" ${none}>Clear</button><button type="button" data-act="endGroups">Done</button></div>`;
  });
}
function movePicked(id) {
  const n = picked.size;
  const { group, ...next } = moveToGroup(p, picked, id);
  Object.assign(p, next);
  groupCount = null;
  changed(id ? 'move features to a group' : 'make a group');
  modal.close();
  compute();
  const moved = `${n} ${n === 1 ? 'feature' : 'features'}`;
  notify(
    p.groups.length ? `${id ? 'Moved' : 'Separated'} ${moved} ${id ? 'to' : 'as'} ${group.name}.` : `Every feature is in one group, so the site has one outline${
          ['vertices', 'buffer', 'hollows'].some((k) => group[k] !== undefined) ? ` with the settings of ${group.name}` : ''
        }.`,
    true,
  );
}
function editGroup(id) {
  const name = groupName(p, id);
  const own = p.groups.find((g) => g.id === id) || {};
  dialog(
    id ? 'Site group' : ungrouped.name,
    (id
      ? field('name', 'Group name', name, 'required maxlength="60"') +
        `<h3>Outline</h3><p class="fine">Leave a field empty to use the setting for the whole project.</p>
        <div class="pair">${field('vertices', 'Max vertices', own.vertices ?? '', `type="number" min="3" max="${MAX_VERTICES}" step="1" placeholder="${p.vertices}"`)}
        ${field('buffer', `Buffer (${p.units === 'metric' ? 'm' : 'ft'})`, own.buffer ?? '', `type="number" min="0" max="${p.units === 'metric' ? 12192 : 40000}" step="any" placeholder="${p.buffer}"`)}</div>
        <label>Hollow areas<select name="hollows">${options({ '': `Project setting (${p.hollows ? 'left out' : 'filled'})`, true: 'Left out', false: 'Filled' }, String(own.hollows ?? ''))}</select></label>`
      : '<p>These features were added after the groups were made. They share one outline until you move them to a group.</p>') +
      action('zoomGroup:' + id, 'Show on map', 'fit') +
      action('pickGroup:' + id, 'Pick these features to move them', 'lasso'),
    id
      ? (d) => {
          const next = d.name.trim();
          if (!next) throw Error('Enter a group name.');
          if ([...p.groups, ungrouped].some((g) => g.id !== id && g.name.toLowerCase() === next.toLowerCase()))
            throw Error('Another group has this name.');
          const settings = {
            ...(d.vertices && { vertices: Number(d.vertices) }),
            ...(d.buffer && { buffer: Number(d.buffer) }),
            ...(d.hollows && { hollows: d.hollows === 'true' }),
          };
          const same = ['vertices', 'buffer', 'hollows'].every((k) => settings[k] === own[k]);
          p.groups = p.groups.map((g) => (g.id === id ? { id, name: next, ...settings } : g));
          changed(same ? 'rename group' : 'change group settings');
          if (same) render();
          else compute(false, true);
        }
      : null,
  );
}
// The smallest hollow to leave out, shown in acres or hectares.
const hollowUnit = () => (p.units === 'metric' ? [10000, 'ha'] : [SQ_METERS_PER_ACRE, 'ac']);
function hollowSize() {
  if (!p.hollows && !p.groups.some((g) => g.hollows)) return '';
  const [size, unit] = hollowUnit();
  return (
    field(
      'hollowMin',
      `Smallest hollow to leave out (${unit})`,
      +(p.hollowMin / size).toFixed(3),
      `type="number" min="0.001" step="any" required data-setting="hollowMin" data-unit="${unit}" aria-describedby="hollowMinError"`,
    ) + '<div class="fieldError" id="hollowMinError" role="alert"></div>'
  );
}
function drawInspector() {
  if (page === 'workflow') return reviews.outline();
  all('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  const site = map.includedFeatures;
  if (tab === 'layers') {
    panel.innerHTML = `<h3>Project layers</h3>
      ${row(swatch('outline'), 'Review area', p.outline, 'boundary', 'outline')}
      ${row(
        swatch(symbolOf(site), 'var(--site)', 'site'),
        site.every((f) => f.type === 'point') ? 'Points of interest' : 'Project features',
        p.sites,
        'features',
        'sites',
        site.reduce((n, f) => n + (f.points.length || 1), 0),
      )}
      <hr><h3>Reference layers</h3>
      ${p.layers.map((l, i) => row(layerSwatch(l), l.name, l.visible, 'layer:' + i, i)).join('')}
      <button class="outline wide add" data-act="add">${icon('plus')}Add layer</button>
      <button class="outline wide areasLink" data-act="areas">${icon('download')}Download map areas</button>`;
    return;
  }
  const expanded = panel.querySelector('.keepClear')?.open;
  panel.innerHTML = `<h3>Review area</h3><p>The shape around your site features, with the buffer below. It is not a property or project limit.</p>
    <label>Method<select data-setting="mode">${options({ concave: 'Tight fit (concave)', convex: 'Convex hull' }, p.mode)}</select></label>
    <div class="pair">${field('vertices', p.groups.length ? 'Max vertices each' : 'Max vertices', p.vertices, `type="number" min="3" max="${MAX_VERTICES}" required data-setting="vertices" aria-describedby="verticesError"`)}
    ${field('buffer', `Buffer (${p.units === 'metric' ? 'm' : 'ft'})`, p.buffer, `type="number" min="0" max="${p.units === 'metric' ? 12192 : 40000}" step="any" required data-setting="buffer" data-unit="${p.units === 'metric' ? 'm' : 'ft'}" aria-describedby="bufferError"`)}</div>
    <div class="fieldError" id="verticesError" role="alert"></div>
    <div class="fieldError" id="bufferError" role="alert"></div>
    <label>Units<select data-setting="units">${options({ imperial: 'Feet & acres', metric: 'Meters & hectares' }, p.units)}</select></label>
    ${p.mode === 'concave' ? check('hollows', 'Leave out hollow areas', p.hollows) + hollowSize() : ''}
    <div id="boundaryResult" role="status" tabindex="-1">${boundaryResult()}</div>
    ${p.mode === 'concave' && p.layers.length ? `<details class="keepClear" ${expanded || p.layers.some((l) => l.clear) ? 'open' : ''}><summary>Keep the outline off layers</summary>
      <p class="fine">Simplifying avoids these layers while the vertex limit allows. Anything your features or buffer touch still counts.</p>
      ${p.layers.map((l, i) => check('clear:' + i, l.name, !!l.clear)).join('')}</details>` : ''}
    ${groupPanel()}
    ${action('features', 'Filter project features', 'layers')}
    ${check('names', 'Label project features', p.names)}${check('labels', 'Number vertices', p.labels)}${check('ghost', 'Compare convex outline', p.ghost)}${check('excluded', 'Show excluded features', p.excluded)}
    <button class="outline wide" data-act="shape" ${result ? '' : 'disabled'}>${icon('download')}PHS shapefile</button>`;
}
function navigate(next) {
  start.hide();
  page = next;
  $('main').classList.toggle('workflow', page === 'workflow');
  inspector();
  all('header [data-page]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.page === page));
  $('#mapPage').hidden = next !== 'map';
  work.hidden = next === 'map';
  work.scrollTop = 0;
  workspace();
}
function setTool(next) {
  tool = next;
  map.measure = [];
  map.setOptions({ tool });
  all('[data-tool]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tool === tool));
  picked.clear();
  showPicked();
  mapGuide();
  updateHint();
}
function updateHint() {
  let msg = '';
  if (images.plate) msg = '';
  else if (tool === 'measure') {
    const pts = map.measure;
    let distance = 0,
      enclosed = 0;
    if (pts.length) {
      const plane = new LocalProjection(pts);
      const local = pts.map((c) => plane.toLocal(...c));
      local.slice(1).forEach((a, i) => (distance += Math.hypot(a.x - local[i].x, a.y - local[i].y)));
      local.forEach((a, i) => {
        const b = local[(i + 1) % local.length];
        enclosed += (a.x * b.y - b.x * a.y) / 2;
      });
      enclosed = Math.abs(enclosed);
    }
    msg = `${formatDistance(distance, p.units)}${pts.length > 2 ? ' · ' + formatArea(enclosed, p.units).primary + ' enclosed' : ''} · Click to measure · Esc to clear`;
  } else if (tool === 'point') msg = 'Click to add points · Esc to finish';
  else if (map.missing)
    msg = map.saved
      ? 'Outside downloaded coverage · Zoom in or add cells'
      : 'Incomplete basemap · Zoom in or change basemap';
  const center = map.toWgs84(map.cssWidth / 2, map.cssHeight / 2);
  $('#coords').textContent = `${center[1].toFixed(5)}°, ${center[0].toFixed(5)}°`;
  $('#hint').hidden = !msg;
  $('#hint').textContent = msg;
}
function filters() {
  const folders = [...new Set(p.features.map((f) => f.folderId))];
  const manual = p.features
    .map((f, i) => [f, i])
    .filter(([f]) => !f.id && f.type === 'point' && f.points.length === 1);
  dialog(
    'Project features',
    `<p>${esc(p.file)} · ${p.features.length} features<br>${esc(p.inventory)} ${esc(p.warnings?.join(' '))}</p>
    <h3>Include in boundary</h3>${['point', 'line', 'polygon', 'overlay'].map((type) => check('type:' + type, type + 's (' + p.features.filter((f) => f.type === type).length + ')', p.types.includes(type))).join('')}
    ${check('hidden', 'Include hidden features', p.hidden)}
    <h3>Folders</h3>${folders.map((f, i) => check('folder:' + i, f, !p.foldersOff.includes(f))).join('')}
    ${manual.length ? '<h3>Points</h3>' + manual.map(([f, i]) => action('point:' + i, f.name, 'pin')).join('') : ''}
    <button type="button" class="primary wide" data-act="close">Done</button>`,
  );
}
function leftOutHtml(l, i) {
  const n = l.omitted?.length;
  return `${leftOut(l) ? `<p class="warning">${esc(leftOut(l))}</p>` : ''}
    ${n ? action('include:' + i, `Include ${n} switched-off ${n === 1 ? 'feature' : 'features'}`, 'eye') : ''}`;
}
function editLayer(i) {
  const l = p.layers[i],
    shown = layerColor(l);
  dialog(
    'Layer details',
    `${field('name', 'Layer name', l.name, 'required maxlength="65"')}
    <div class="pair"><label>Category<select name="kind">${options(categories, l.kind)}</select></label>
    ${field('color', 'Color', shown, 'type="color"')}</div>
    ${field('source', 'Source and date', l.source, 'required')}
    ${Object.hasOwn(services, l.service || '') ? originHtml(l.service, esc) : ''}
    <div class="leftOut" role="status">${leftOutHtml(l, i)}</div>
    <div class="actions order"><button type="button" class="outline" data-act="raise:${i}">↑ Move up</button>
    <button type="button" class="outline" data-act="lower:${i}">↓ Move down</button><span class="fine"><span role="status"></span> Lower layers draw on top.</span></div>
    ${action('remove:' + i, 'Remove layer', 'x')}`,
    ({ color, ...data }) => {
      // The field joins the lines of a source with several map cells.
      if (data.source === l.source.replace(/[\r\n]/g, '')) delete data.source;
      Object.assign(l, data);
      // An untouched color follows the category.
      if (color !== shown) l.color = color;
      if (l.color === colors[l.kind]) delete l.color;
      changed('edit layer details');
      render();
    },
  );
  layerPlace(i);
}
// Moving a layer updates its open dialog in place, so typed details and the
// focused button stay.
function layerPlace(i) {
  const button = (key) => modal.querySelector(`[data-act^="${key}:"]`);
  const up = button('raise'),
    down = button('lower'),
    count = p.layers.length;
  for (const key of ['raise', 'lower', 'remove', 'include'])
    if (button(key)) button(key).dataset.act = key + ':' + i;
  if (i && i < count - 1) up.disabled = down.disabled = false;
  else {
    const [end, other] = i ? [down, up] : [up, down];
    other.disabled = count < 2;
    if (document.activeElement === end) other.focus();
    end.disabled = true;
  }
  modal.querySelector('.order [role=status]').textContent = `Layer ${i + 1} of ${count}.`;
}
function projectMenu() {
  dialog(
    'Project',
    action('details', 'Edit project details', 'edit') +
      action('new', 'New project', 'plus') +
      action('open', 'Open saved project', 'folder') +
      action('saveCopy', 'Save a copy', 'save') +
      '<hr><h3>Examples</h3>' +
      action('sample', 'Snoqualmie River Restoration', 'map') +
      action('sample:trail', 'Kimball Creek Trail Connector', 'map') +
      SAMPLES.map((s, i) => action('example:' + i, s.label, 'map')).join(''),
  );
}
function editFigure() {
  const f = p.figure;
  dialog(
    'Edit figure',
    field('title', 'Figure title', f.title, 'required maxlength="70"') +
      `<div class="pair">${field('number', 'Figure no.', f.number, 'required maxlength="10"')}${field('date', 'Date', f.date, 'maxlength="25"')}</div>` +
      (p.sample ? '' : field('credit', 'Additional credit', f.credit, 'maxlength="85"')) +
      action('details', 'Edit project name and location', 'edit') +
      action('frames', 'Frame, logo and legend', 'layout'),
    (data) => {
      Object.assign(f, data);
      changed('edit figure');
      render();
    },
  );
}
function frameMenu() {
  const f = p.figure;
  const plate = images.plate;
  dialog(
    'Frame settings',
    `<p>${esc(f.frame?.name || 'Standard title block')} · ${plate ? 'Finished map image' : 'Interactive map'}</p>` +
      action('template', 'Load template', 'folder') +
      action('saveTemplate', 'Save template', 'save') +
      '<p>Download examples · <a href="templates/vicinity.template.json" download>Vicinity</a> · <a href="templates/report-exhibit.template.json" download>Report</a> · <a href="templates/site-plan.template.json" download>Site plan</a></p>' +
      action('report', 'Use report exhibit', 'layout') +
      action('standard', 'Reset to standard title block', 'layout') +
      '<hr>' +
      (!plate ? action('legend', f.legend === false ? 'Show legend' : 'Hide legend', 'layers') : '') +
      action('logo', 'Choose logo image', 'upload') +
      (images.logo ? action('clearArt:logo', 'Remove logo', 'x') : '') +
      (f.frame?.elements.some((e) => e.type === 'inset')
        ? action('inset', 'Choose locator inset', 'upload') +
          (images.inset ? action('clearArt:inset', 'Remove inset', 'x') : '')
        : '') +
      action('background', 'Choose sheet backdrop', 'upload') +
      (images.background ? action('clearArt:background', 'Remove backdrop', 'x') : '') +
      '<p>PNG or JPEG. Adding artwork to the standard sheet switches to the report exhibit.</p><hr>' +
      (plate
        ? field('plateSource', 'Map source', p.plateSource, 'required') +
          action('clearArt:plate', 'Return to interactive map', 'map')
        : action('plate', 'Place finished map image', 'map') +
          '<p>Keep the image’s own legend. Screening still uses project geometry.</p>'),
    plate
      ? (d) => {
          p.plateSource = d.plateSource;
          changed('edit map source');
          render();
        }
      : null,
  );
}
function addLayer() {
  dialog(
    'Add reference layer',
    action('reference', 'Choose local files', 'folder') +
      '<p class="fine">GeoJSON, KML, KMZ, GPX, CSV or zipped shapefile</p><hr><h3>Public data</h3>' +
      action('areas:wetland', 'Select cells on the map', 'map') +
      Object.entries(services)
        .map(
          ([key, [name]]) =>
            `<button type="button" class="menu" data-act="areas:${key}">${icon('globe')}<span>${esc(name)}<small>${esc(originOf(key).publisher)}</small></span></button>`,
        )
        .join('') +
      '<hr>' +
      action('sources', 'Where this data comes from', 'book'),
  );
}
// Every download the app offers, with its publisher and address.
function sourcesHtml() {
  const list = (keys, names) =>
    keys.map((k) => `<section class="source"><h3>${esc(names(k))}</h3>${originHtml(k, esc)}</section>`).join('');
  return `<p>The app has no copies of these reference layers. When you choose <b>Download</b>, your browser asks the provider for the cells you picked and records the date in the layer. Publishers and addresses were last checked on ${originsChecked}.</p>
    ${list(Object.keys(services), (k) => services[k][0])}${list(Object.keys(products), (k) => products[k] + ' basemap')}`;
}
function basemaps() {
  dialog(
    'Basemap',
    action('areas', 'Download map areas', 'download') +
      '<h3>In this project</h3>' +
      Object.entries(p.offline)
        .map(
          ([k, set]) =>
            action(
              'base:' + k,
              products[k] + ' · ' + set.cells.length + (set.cells.length === 1 ? ' cell' : ' cells'),
              'layers',
            ) + action('areas:' + k, 'Manage ' + products[k] + ' cells', 'map'),
        )
        .join('') +
      (p.raster ? action('base:raster', 'Local image · ' + p.raster.source, 'map') : '') +
      action('base:overview', 'US overview', 'globe') +
      action('base:grid', 'Coordinate grid', 'map') +
      action('base:sample', 'USGS Topo · Snoqualmie only', 'map') +
      action('raster', 'Import a local map image', 'upload') +
      action('sources', 'Where this data comes from', 'book'),
  );
}
function areas(kind) {
  modal.close();
  const back = focused();
  const site = result?.rings || [map.includedFeatures.flatMap((f) => [...f.points, ...f.polylines.flat()])];
  areaPicker({
    project: p,
    site: site[0].length ? site : null,
    initial: kind || (p.offline[p.base] ? p.base : 'topo'),
    esc,
    save,
    closed: () => {
      if (document.activeElement === document.body) back?.()?.focus({ preventScroll: true });
    },
    commit: (source, boxes, label = source ? 'add map cells' : 'remove map cell') => {
      if (label) changed(label);
      refresh();
      if (!source) return;
      if (!p.plate && p.offline[source]) {
        if (page !== 'map') navigate('map');
        const all = p.offline[source].cells;
        if (!site[0].length || !covers(all, map.viewBounds())) {
          map.frameCells(covers(all, envelope(all)) ? all : boxes);
        }
      } else if (!site[0].length && boxes.length && page === 'map' && !p.plate) {
        map.showBox(envelope(boxes));
      }
    },
  });
}
const canReplace = () =>
  !history.dirty || confirm('Replace the current project? Save a project file first to keep your changes.');
function selectFile(role) {
  const input = $('#file');
  input.value = '';
  input.accept = ['plate', 'logo', 'background', 'inset', 'raster'].includes(role)
    ? 'image/jpeg,image/png'
    : ['open', 'template'].includes(role)
      ? '.json'
      : '.geojson,.json,.kmz,.kml,.zip,.gpx,.csv';
  input.multiple = additive.includes(role);
  input.onchange = () => {
    const files = [...input.files];
    if (files.length) additive.includes(role) ? addFiles(files, role) : importData(files[0], role);
  };
  input.click();
}
// These roles add to the open project and accept several files at once.
const additive = ['append', 'reference'];
async function addFiles(files, role) {
  const failed = [],
    warnings = [],
    before = p.layers.length;
  let added = 0;
  for (const file of files)
    try {
      const parsed = await readLayer(file);
      if (role === 'append') {
        p.file = p.features.length ? p.file + ', ' + file.name : file.name;
        p.features = p.features.concat(parsed.features);
        for (const f of parsed.features)
          if (f.type !== 'overlay' && !p.types.includes(f.type)) p.types.push(f.type);
        // New features must not stay out of the boundary behind an earlier filter.
        const off = p.foldersOff.filter((id) => parsed.features.some((f) => f.folderId === id));
        if (off.length) {
          p.foldersOff = p.foldersOff.filter((id) => !off.includes(id));
          warnings.push(`Folder turned back on: ${off.join(', ')}.`);
        }
        warnings.push(...parsed.warnings);
      } else {
        const room = 12 - p.layers.length;
        if (room < 1) throw Error('A sheet holds 12 reference layers. Remove one first.');
        const found = referenceLayers(parsed, file.name);
        if (found.layers.length > room)
          throw Error(
            `This ZIP has ${found.layers.length} shapefiles, but a sheet holds 12 reference layers and has room for ${room} more. Remove some layers or split the ZIP.`,
          );
        for (const l of found.layers) p.layers.push(numbered(l, p.layers));
        warnings.push(...found.warnings);
      }
      added++;
    } catch (e) {
      failed.push([file.name, e.message]);
    }
  const layers = p.layers.length - before;
  if (added) {
    changed(role === 'append' ? 'add project features' : layers > 1 ? `add ${layers} layers` : 'add layer');
    modal.close();
    if (role === 'append') {
      navigate('map');
      compute(true);
    } else {
      tab = 'layers';
      refresh();
    }
  }
  if (failed.length)
    dialog(
      added ? 'Some files were not imported' : 'Import failed',
      failed.map(([name, why]) => `<p><b>${esc(name)}</b><br>${esc(why)}</p>`).join(''),
    );
  else if (layers === 1) editLayer(p.layers.length - 1);
  if (layers > 1)
    warnings.unshift(`Added ${layers} layers. Check each category and source in the layer options.`);
  if (warnings.length) notify(warnings.join(' '));
}
let dropped = [];
function dropFiles(files) {
  dropped = files;
  const [file] = files;
  const picture = files.length === 1 && /\.(png|jpe?g)$/i.test(file.name);
  if (files.length === 1 && !picture && (savedProject(file) || !(p.features.length || p.layers.length)))
    return importData(file, 'site');
  dialog(
    files.length > 1 ? `Add ${files.length} files` : 'Add ' + file.name,
    picture
      ? action('use:plate', 'Place as finished map image', 'map') +
          action('use:raster', 'Use as a basemap', 'layers') +
          action('use:logo', 'Use as logo', 'layout')
      : action(
          'use:reference',
          files.length > 1 ? 'Add as reference layers' : 'Add as reference layer',
          'layers',
        ) +
          action('use:append', 'Add to project features', 'plus') +
          (files.length > 1 ? '' : action('use:site', 'Start a new project', 'upload')),
  );
}
// Browsers rename repeated downloads to "name.review (1).json".
const savedProject = (file) => /\.review( ?\(\d+\))?\.json$/i.test(file.name);
function enterCoordinates() {
  dialog(
    'Enter site coordinates',
    `<p id="coordinateHelp">Latitude, longitude in WGS 84. Put each location on its own line. A name and a comma can come first.</p>
    <label>Locations<textarea name="places" rows="5" required spellcheck="false" aria-describedby="coordinateHelp" placeholder="Trailhead, 47.5301, -121.8102&#10;47°31'48&quot;N 121°48'36&quot;W"></textarea></label>`,
    ({ places }) => {
      const added = parseCoordinates(places).map(({ name, coords }, i) =>
        point(coords, name || `Point ${p.features.length + i + 1}`),
      );
      if (!added.length) throw Error('Enter at least one location.');
      p.features.push(...added);
      showNewPoints();
      navigate('map');
      compute(true);
    },
  );
}
// Points added by hand must not stay hidden behind an earlier filter.
function showNewPoints() {
  if (!p.types.includes('point')) p.types.push('point');
  p.foldersOff = p.foldersOff.filter((f) => f !== 'Root');
  p.sites = true;
  changed('add site points');
}
// Opening through the file system API lets Save update the same file.
async function openProject() {
  if (!window.showOpenFilePicker) return selectFile('open');
  let file;
  try {
    [file] = await showOpenFilePicker({
      types: [{ description: 'Review project', accept: { 'application/json': ['.json'] } }],
    });
  } catch (e) {
    if (e.name !== 'AbortError') selectFile('open');
    return;
  }
  if (await importData(await file.getFile(), 'open')) target = file;
}
async function importData(file, role) {
  try {
    if (role === 'raster') {
      const src = await readImage(file);
      const art = await decodeImages({ figure: {}, raster: { src } });
      const extent = map.viewBounds();
      dialog(
        'Locate map image',
        '<p>Use a north-up Web Mercator image. Enter the edge coordinates in decimal degrees. Defaults match the current view.</p>' +
          ['West', 'South', 'East', 'North']
            .map((name, i) => field(name, name, extent[i], 'type="number" step="any" required'))
            .join('') +
          field('source', 'Source and date', file.name, 'required'),
        (d) => {
          const bounds = [+d.West, +d.South, +d.East, +d.North];
          const raster = { bounds, src, source: d.source };
          try {
            readProject({ ...p, raster });
          } catch (e) {
            notify(e.message);
            return;
          }
          images.raster = art.raster;
          p.raster = raster;
          p.base = 'raster';
          changed('add map image');
          render();
        },
      );
      return;
    }
    if (['plate', 'logo', 'background', 'inset', 'raster'].includes(role)) {
      const data = { figure: { ...p.figure, frame: structuredClone(p.figure.frame || reportFrame) } };
      if (role === 'plate') data.plate = await readImage(file);
      else data.figure[role] = await readImage(file);
      const items = data.figure.frame.elements;
      if (role === 'background' && !items.some((e) => e.type === 'background'))
        items.unshift({ type: 'background', rect: [0, 0, 100, 96] });
      if (role === 'logo' && !items.some((e) => e.type === 'logo'))
        throw Error('This frame needs a logo element.');
      if (role === 'inset' && !items.some((e) => e.type === 'inset'))
        throw Error('Choose a frame with an inset element.');
      const art = await decodeImages({ ...p, ...data });
      if (role === 'plate') {
        data.plateSource = 'Source: ' + file.name;
        data.base = 'grid';
      }
      Object.assign(p, data);
      images = art;
      setTool('pan');
      changed(role === 'plate' ? 'place finished map' : 'add ' + role);
      modal.close();
      render();
      navigate('map');
      if (role === 'plate') frameMenu();
      return;
    }
    if (role === 'template') {
      const data = JSON.parse(await file.text());
      if (data.version !== undefined && data.version !== 1) throw Error('Unsupported template version.');
      validateTemplate(data);
      const art = await decodeImages({ ...p, figure: data.figure });
      function apply(withDoc) {
        images = art;
        if (withDoc) {
          p.doc = data.doc;
          preview = false;
        }
        p.figure = data.figure;
        changed('apply template');
        render();
        navigate('map');
        modal.close();
        map.fitToBounds();
      }
      dialog(
        'Apply template',
        '<p>' +
          esc(data.figure.frame?.name || data.figure.title) +
          ' · ' +
          data.doc.sections.length +
          ' sections. Keep the current text or replace the draft with the template sections.</p>' +
          '<button type="button" class="outline wide" id="frameOnly">Figure only</button><button type="button" class="primary wide" id="wholeTemplate">Replace figure and document</button>',
      );
      $('#frameOnly').onclick = (e) => {
        e.stopPropagation();
        apply(false);
      };
      $('#wholeTemplate').onclick = (e) => {
        e.stopPropagation();
        apply(true);
      };
      return;
    }
    if (role === 'open' || savedProject(file)) {
      const data = readProject(JSON.parse(await file.text()));
      const art = await decodeImages(data);
      if (canReplace()) {
        modal.close();
        loadProject(data, art);
        return true;
      }
      return;
    }
    const { parts, partLimits, ...parsed } = await readLayer(file);
    const name = file.name.replace(/\.[^.]+$/, '').replaceAll('_', ' ');
    if (canReplace()) {
      const types = parsed.features.some((f) => ['polygon', 'line'].includes(f.type))
        ? ['line', 'polygon']
        : parsed.features.some((f) => f.type === 'point')
          ? ['point']
          : ['overlay'];
      modal.close();
      loadProject(createProject({ ...parsed, file: file.name, name, types }));
    }
    if (parsed.warnings.length) notify(parsed.warnings.join(' '));
  } catch (e) {
    dialog('Import failed', `<p>${esc(e.message)}</p>`);
  }
}
function importMenu() {
  dialog(
    'Import data',
    `<p>Open KMZ, KML, WGS 84 GeoJSON, GPX, CSV with latitude and longitude, or a zipped shapefile with .prj.</p>` +
      action('site', 'Start project from file', 'upload') +
      action('append', 'Add project features', 'plus') +
      action('coordinates', 'Enter coordinates', 'pin') +
      action('reference', 'Add reference layers', 'layers') +
      action('template', 'Load template', 'layout') +
      action('plate', 'Place finished map image', 'map') +
      action('open', 'Open saved project', 'folder'),
  );
}
const fileName = (ext, name = p.name) => (name.replace(/[^\w.-]+/g, '_') || 'review') + '.' + ext;
function download(data, ext, type, name = fileName(ext)) {
  const a = document.createElement('a');
  a.download = name;
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
// Browsers with file access update one file that the user picked. The others
// download a new copy. Returns false when the user cancels.
async function save(copy = false) {
  recordEdit();
  const data = JSON.stringify({ ...p, view: onWorld([map.centerX, map.centerY, map.worldPx]) });
  // Edits, or another project, can follow while the file is being written. Only
  // the state in the file counts as saved, and only for the project it is from.
  const written = history.current,
    project = opened,
    name = fileName('review.json');
  async function saved(file) {
    // Later saves stay with the original after a copy to another file.
    const separate = copy && target && !(await file?.isSameEntry(target));
    if (separate || project !== opened) return;
    target = file;
    history.markSaved(written);
    showHistory();
  }
  if (window.showSaveFilePicker) {
    try {
      let file = !copy && target;
      if (!file) {
        if (picking) return false;
        picking = true;
        try {
          file = await showSaveFilePicker({
            suggestedName: name,
            types: [{ description: 'Review project', accept: { 'application/json': ['.review.json'] } }],
          });
        } finally {
          picking = false;
        }
      }
      const writer = await file.createWritable();
      await writer.write(data);
      await writer.close();
      await saved(file);
      notify('Saved ' + file.name);
      return true;
    } catch (e) {
      if (e.name === 'AbortError') return false;
      // A moved file or a blocked picker falls through to a download.
      notify(`That file could not be written. Downloaded ${name} instead.`);
    }
  }
  download(data, 'review.json', 'application/json', name);
  await saved(null);
  return true;
}
function exportMenu() {
  const search = page === 'screen' && p.doc.sections.some((s) => s.kind === 'results')
    ? searchState(p, $('#searchDistance').valueAsNumber)
    : null;
  dialog(
    'Export',
    `${p.sample ? '<p>This example contains illustrative data.</p>' : ''}
<h3>Figure</h3>${action('png', 'Download map image (.png)', 'map')}${action('print', 'Print figure or save as PDF', 'layout')}
    <hr><h3>Review area</h3>${result ? `${grouped() ? `<label>Outlines to export<select id="exportGroup"><option value="">All ${result.parts.length} groups in one file</option>${result.parts.map((r, i) => `<option value="${i}">${esc(groupName(p, r.id))} only</option>`).join('')}</select></label>` : ''}${action('shape', 'PHS shapefile (.zip)', 'polygon')}${action('kml', 'Google Earth (.kml)', 'globe')}${action('geo', 'GeoJSON (.geojson)', 'download')}${action('preview', 'Preview or copy KML', 'doc')}` : `<p>${esc(state)}</p>`}
    <hr><h3>Document</h3>
    ${search?.pending ? `<p class="warning">This document uses ${search.scope}. Close Export to apply the new search distance.</p>` : ''}
    ${trackingControl(p)}
    <p class="fine">Applies to Word drafts and printed documents. Turn this off for copies that leave your team. Unanswered prompts stay marked, and layer notes are always included.</p>
    ${action('word', 'Editable Word draft (.docx)', 'doc')}${action('document', 'Print document or save as PDF', 'layout')}${action('saveTemplate', 'Reusable template (.json)', 'save')}`,
  );
}
async function output(key, proceed = false) {
  const chosen = modal.open ? $('#exportGroup')?.value : '';
  // Groups can change while the export waits, so remember the group itself.
  const group = chosen ? result.parts[chosen].id : null;
  modal.close();
  if (key === 'saveTemplate') {
    const sections = p.doc.sections.map(({ heading, kind, text }) => ({ heading, kind, text }));
    download(
      JSON.stringify({ version: 1, doc: { title: p.doc.title, sections }, figure: p.figure }, null, 2),
      'template.json',
      'application/json',
    );
    notify('Template includes section text and figure settings.');
    return;
  }
  if (refining && p.precise) notify('The export starts when the precise outline is ready.');
  await boundaryReady();
  // The click may come before the redraw that a held button postponed.
  if (stale) figure();
  if (['kml', 'shape', 'geo', 'preview'].includes(key)) {
    if (!result) throw Error(state);
    const all = result.parts.map((r) => ({
      name: grouped() ? groupName(p, r.id) : '',
      ringWgs84: r.ringWgs84,
      holesWgs84: r.holesWgs84,
      stats: { ...r, bufferDisplay: formatDistance(r.effectiveBufferMeters, p.units) },
    }));
    const only = group !== null;
    const one = all[only ? result.parts.findIndex((r) => r.id === group) : 0];
    if (!one) throw Error('That group no longer has an outline. Export again to choose another.');
    const single = only || all.length < 2;
    const name =
      (p.sample ? 'Sample - ' : '') + p.name + ' Review area' + (only ? ' - ' + one.name : '');
    const args = {
      name,
      description: p.file,
      parts: single ? [{ ...one, name }] : all,
    };
    const file = (ext) => fileName(ext, only ? p.name + ' ' + one.name : p.name);
    if (key === 'shape') download(generateShapefileZip(args).bytes, 'zip', 'application/zip', file('zip'));
    if (key === 'geo') download(generateGeoJson(args), 'geojson', 'application/geo+json', file('geojson'));
    if (key === 'kml') download(generateKml(args), 'kml', 'application/vnd.google-earth.kml+xml', file('kml'));
    if (key === 'preview')
      dialog(
        'Review area KML',
        `<textarea readonly rows="14">${esc(generateKml(args))}</textarea>${action('copy', 'Copy KML', 'doc')}`,
      );
    return;
  }
  const path = p.review.path;
  const direct = key === 'reviewWord';
  if (!proceed && (direct || key === 'word' || key === 'document')) {
    const checks = draftChecks(p, direct, reviews.outdated);
    if (checks.length) {
      dialog(
        'Check citations before export',
        `<p>Screening has changed. This draft still includes earlier evidence. Choose a prompt to review it.</p>
        ${citationLinks(checks, esc)}
        ${trackingControl(p)}
        <div class="end"><button type="button" data-act="close">Cancel</button>
          <button type="button" class="outline" data-act="proceed:${key}">${key === 'document' ? 'Print anyway' : 'Download draft anyway'}</button></div>`,
      );
      return;
    }
  }
  const draftProject = direct
    ? {
        ...p,
        doc: {
          title: paths[path],
          sections: [
            { kind: 'text', heading: p.name, text: p.location },
            { kind: path, heading: 'Review worksheet', text: '' },
            { kind: 'results', heading: 'Spatial screening', text: '' },
            { kind: 'sources', heading: 'Data sources', text: '' },
          ],
        },
      }
    : p;
  const doc = compile(draftProject, result, hits, near);
  const needsMap = ['png', 'print'].includes(key) || doc.sections.some((s) => s.map && !s.frozen);
  const image = needsMap ? snapshot(sheet, map) : null;
  const blob = () => new Promise((resolve) => image.toBlob(resolve));
  if (key === 'png') return download(await blob(), 'png', 'image/png');
  if (key === 'word' || direct) {
    const bytes = image ? new Uint8Array(await (await blob()).arrayBuffer()) : null;
    let logo;
    if (images.logo) {
      const c = document.createElement('canvas');
      c.width = images.logo.width;
      c.height = images.logo.height;
      c.getContext('2d').drawImage(images.logo, 0, 0);
      logo = {
        aspect: c.width / c.height,
        bytes: Uint8Array.from(atob(c.toDataURL().split(',')[1]), (b) => b.charCodeAt(0)),
      };
    }
    download(
      wordFile(doc, bytes, sheet.width / sheet.height, logo),
      direct ? path + '.docx' : 'docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    if (!p.tracking) notify('Left out status, assignee and target dates.');
    return;
  }
  const print = $('#print');
  print.innerHTML = key === 'print' ? '<div data-map></div>' : docHtml(doc);
  all('#print [data-map]').forEach((el) => el.append(snapshot(sheet, map)));
  const style = document.createElement('style');
  style.textContent =
    key === 'print'
      ? `@page{size:${p.figure.format === 'tabloid' ? '17in 11in' : p.figure.format === 'portrait' ? '8.5in 11in' : '11in 8.5in'};margin:0}`
      : '@page{size:letter;margin:0.75in}';
  document.head.append(style);
  await Promise.all(all('#print img').map((img) => img.decode()));
  window.print();
  style.remove();
  print.replaceChildren();
}
function illustrationHtml(s) {
  return s.frozen
    ? `<div data-frozen><img src="${esc(s.frozen)}" alt="Saved figure"></div>`
    : '<div data-map></div>';
}
function comparisonHtml(tables = []) {
  return tables
    .map(
      ({ rows }) =>
        '<div class="tableScroll"><table class="comparison">' +
        rows
          .map(
            (row, i) =>
              '<tr>' +
              row
                .map((v, j) => {
                  const tag = i && j ? 'td' : 'th';
                  return `<${tag}>${esc(v)}</${tag}>`;
                })
                .join('') +
              '</tr>',
          )
          .join('') +
        '</table></div>',
    )
    .join('');
}
const itemHtml = ({ title, status, text, source }) =>
  `<h3>${esc(title)}</h3>${status ? `<p class="fine">${esc(status)}</p>` : ''}<p>${esc(text)}</p>${source ? `<p class="fine">${esc(source)}</p>` : ''}`;
const sectionHtml = (s) =>
  `<h2>${esc(s.heading)}</h2>${s.map ? illustrationHtml(s) : ''}${s.text ? `<p>${esc(s.text)}</p>` : ''}${(s.items || []).map(itemHtml).join('')}${comparisonHtml(s.tables)}`;
function resultsHtml(section) {
  const [{ text, tables }] = compile(
    { ...p, doc: { ...p.doc, sections: [{ ...section, text: '' }] } },
    result,
    hits,
    near,
  ).sections;
  return `<p>${esc(text)}</p>${comparisonHtml(tables)}`;
}
function docHtml(doc) {
  return `${images.logo ? '<img class="docLogo" alt="Logo" src="' + esc(p.figure.logo) + '">' : ''}<h1>${esc(doc.title)}</h1><p>${esc(doc.notice)}</p>${doc.sections.map(sectionHtml).join('')}`;
}
let preview = false;
function docs() {
  const doc = compile(p, result, hits, near);
  const checks = draftChecks(p, false, reviews.outdated);
  const linked = p.doc.sections.some((s) => Object.hasOwn(paths, s.kind));
  const bar = `<div class="line"><h1>Documents</h1><div class="actions"><button class="outline" data-act="templates">Templates ${icon('down')}</button><button class="outline" data-act="review">${preview ? 'Edit' : 'Preview'}</button><button class="primary" data-act="word">${icon('download')}Word</button></div></div>
    ${linked ? trackingControl(p) : ''}
    ${checks.length ? `<details class="draftChecks" ${checks.length === 1 ? 'open' : ''}>
      <summary>Screening changed · ${checks.length} ${checks.length === 1 ? 'prompt needs' : 'prompts need'} review</summary>
      ${citationLinks(checks, esc)}</details>` : ''}`;
  if (preview) return bar + `<section class="draft">${docHtml(doc)}</section>`;
  return (
    bar +
    `<p>${esc(doc.notice)} Use {{project}}, {{location}}, {{area}}, {{perimeter}}, {{date}} or {{figure}} for live values.</p>
  ${docsGuide()}
  ${field('title', 'Document title', p.doc.title, 'data-doc="title"')}
  ${p.doc.sections
    .map(
      (s, i) => `<section class="block">
    <div class="line"><input aria-label="Heading" data-doc="heading" data-index="${i}" value="${esc(s.heading)}">
    <select aria-label="Section type" data-doc="kind" data-index="${i}">${options(kinds, s.kind)}</select>
    <button data-act="up:${i}" aria-label="Move section up" ${i ? '' : 'disabled'}>↑</button>
    <button data-act="down:${i}" aria-label="Move section down" ${i === p.doc.sections.length - 1 ? 'disabled' : ''}>↓</button>
    <button data-act="delete:${i}" aria-label="Remove section">${icon('x')}</button></div>
    ${s.kind === 'map' ? illustrationHtml(s) + action('freeze:' + i, s.frozen ? 'Frozen figure · Reconnect to live map' : 'Live map · Freeze this figure', 'map') : Object.hasOwn(paths, s.kind) ? `<p>Live worksheet · ${esc(paths[s.kind])}. Changes in Review appear in Preview and Word.</p>` : s.kind !== 'text' ? resultsHtml(s) : ''}
    <textarea data-doc="text" data-index="${i}" aria-label="Section notes" placeholder="Add notes…" rows="${s.kind === 'text' ? 4 : 2}">${esc(s.text)}</textarea>
  </section>`,
    )
    .join('')}
  <button class="outline" data-act="section">${icon('plus')}Add section</button>`
  );
}
function featureInfo(feature, meters, i) {
  const groups = groupsAt(p, result, i, feature),
    gap = outlineGap(result, i, feature);
  const fields = Object.entries(feature.attributes || {}).filter(
    ([, v]) => v != null && v !== '' && typeof v !== 'object',
  );
  return `<details><summary>${esc(feature.name)} · ${meters ? formatDistance(meters, p.units) : gap === undefined ? 'Overlap' : `Outline only, nearest project feature ${formatDistance(gap, p.units)}`}${groups ? ' · ' + esc(groups) : ''}</summary>
    <dl>${fields.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('') || 'No additional attributes'}</dl></details>`;
}
const btn = (attr, label, glyph, primary = false) =>
  `<button type="button" class="${primary ? 'primary' : 'outline'}" ${attr}>${glyph ? icon(glyph) : ''}${label}</button>`;
function siteStep(text, primary = false) {
  const included = p.features.some((f) => selected(p, f));
  return {
    done: included,
    title: 'Add site geometry',
    text:
      p.features.length && !included
        ? 'All site features are filtered out. Include the features that describe the site.'
        : text,
    actions: p.features.length
      ? btn('data-act="features"', 'Filter features', 'layers', primary)
      : btn('data-act="import"', 'Import data', 'upload', primary) +
        btn('data-act="coordinates"', 'Enter coordinates', 'pin'),
  };
}
function screeningGuide() {
  if (result && p.layers.length) return '';
  const site = siteStep(
    'Import KMZ, KML, GeoJSON, GPX, point CSV or a zipped shapefile, enter coordinates, or add points with the map toolbar.',
    true,
  );
  return guide(
    'Set up screening',
    [
      site,
      {
        done: !!result,
        title: 'Check the review area',
        text:
          !site.done || !state
            ? 'Screening measures from the verified polygon around the site. Confirm it covers what you expect.'
            : state.endsWith('…')
              ? esc(state)
              : `${esc(state.replace(/\.$/, ''))}. Open Boundary to adjust the method, vertices or buffer.`,
        actions: btn('data-act="boundary"', 'Boundary', 'polygon', site.done),
      },
      {
        done: p.layers.length > 0,
        title: 'Add reference layers',
        text: 'Load your own GIS files or download public data for the area. Set each layer’s category so review prompts can find it.',
        actions:
          btn('data-act="add"', 'Add layer', 'plus', !!result) +
          btn('data-act="areas"', 'Download map areas', 'download'),
      },
    ],
    'Results for every reference layer appear here once these steps are done, including hidden layers.',
  );
}
function reviewGuide() {
  const r = p.review;
  if (Object.entries(r.records).some(([k, v]) => k.startsWith(r.path + '_') && v.text.trim())) return '';
  return guide(
    'How this worksheet works',
    [
      {
        done: !!result && p.layers.length > 0,
        title: 'Screen the site first',
        text: 'Prompts about wetlands, habitat, floodplains and other mapped resources then list the matching layers with a <b>Cite layer</b> button.',
        actions: btn('data-page="screen"', 'Screening', 'scan'),
      },
      {
        title: 'Answer each prompt',
        text: 'Record a response and its evidence, then set the status. An item counts as reviewed once it has a response and is marked Reviewed or Not applicable.',
      },
      {
        title: 'Assign follow-ups',
        text: 'Mark an item Follow-up and add who and when. <b>Open items</b> lists everything outstanding and exports it to CSV.',
      },
      {
        title: 'Use it in a report',
        text: '<b>Word draft</b> exports this worksheet alone. <b>Add to document</b> links it to your draft in Documents.',
      },
    ],
    'This guide hides once the worksheet has a response. Change the review process at any time. Each process keeps its own answers.',
  );
}
function docsGuide() {
  if (result && p.layers.length) return '';
  return guide(
    'Fill this draft from your project',
    [
      siteStep('Map figures and {{area}} fill in once the project has a site and a verified boundary.'),
      {
        done: !!result && p.layers.length > 0,
        title: 'Screen the site',
        text: 'Screening results sections list the matches for each reference layer.',
        actions: btn('data-page="screen"', 'Screening', 'scan'),
      },
      {
        done: p.doc.sections.some((s) => Object.hasOwn(paths, s.kind)),
        title: 'Link a worksheet (optional)',
        text: 'Choose <b>Add to document</b> in Review to include a NEPA or SEPA worksheet.',
        actions: btn('data-page="workflow"', 'Review', 'checklist'),
      },
    ],
    'Check the result with <b>Preview</b>, then export an editable <b>Word</b> file.',
  );
}
function screening() {
  return `<div class="line"><h1>Screening</h1><div class="actions"><button class="outline" data-act="screenCSV" ${p.layers.length ? '' : 'disabled'}>${icon('download')}CSV</button>
    <button class="outline" ${result && p.layers.length ? 'data-add-layer' : ''} data-act="add">${icon('plus')}Add layer</button></div></div>
    <p>${p.sample ? 'Sample project with illustrative layers. ' : ''}Checks include hidden reference layers. Distances start at the edge of the review area. An overlap calls for review. No match cannot establish absence.</p>
    ${searchControls(p)}
    ${screeningGuide()}
    ${p.layers
      .map((l, i) => {
        const focus = hits[i] || [],
          close = near[i] || [],
          count = focus.length + close.length;
        const portal = mapSites[l.kind];
        return `<section class="block">
        <div class="line"><h2>${layerSwatch(l)}${esc(l.name)}</h2><strong class="${count ? 'flag' : ''}">${!result ? 'Not screened' : count ? count + ' to review' : coverageWarning(l, result.rings, p.searchMeters) ? 'Check extent' : leftOut(l) ? 'Check source file' : 'No mapped match'}</strong></div>
        <p class="fine">${esc(l.source)}</p><p class="${leftOut(l) || coverageWarning(l, result?.rings, p.searchMeters) ? 'warning' : ''}">${esc(summary(p, i, result, hits, near))}</p>
        <div class="findings">${focus
          .slice(0, 30)
          .map((f) => featureInfo(f, 0, i))
          .join('')}${close
          .slice(0, Math.max(0, 30 - focus.length))
          .map(({ feature, meters }) => featureInfo(feature, meters, i))
          .join('')}</div>
        ${count > 30 ? '<p>First 30 shown. Export CSV to see every match.</p>' : ''}
        <p>${esc(followup[l.kind])} ${portal ? `<a target="_blank" rel="noreferrer" href="${portal[1]}">Open source ↗</a>` : ''}</p>
        <label>Review notes<textarea data-note="${i}" rows="2" placeholder="Record source checks, dates and follow-up…">${esc(l.notes)}</textarea></label>
        <div class="line"><button data-act="locate:${i}">${icon('map')}View on map</button><button data-act="layer:${i}">Layer details</button></div>
      </section>`;
      })
      .join('')}
    <h2>Washington habitat review</h2><p>Check the boundary and export a shapefile for <a target="_blank" rel="noreferrer" href="https://geodataservices.wdfw.wa.gov/hp/phs/">WDFW PHS on the Web</a>. Review the report separately.</p>
    <button data-act="shape" class="outline" ${result ? '' : 'disabled'}>${icon('download')}PHS shapefile</button>`;
}
function workspace() {
  const previous = work.querySelector('#searchDistance');
  keepFocus($('main'), drawWorkspace);
  if (page === 'screen') {
    const input = $('#searchDistance');
    if (previous && previous.dataset.unit === input.dataset.unit && previous.defaultValue === input.defaultValue)
      input.value = previous.value;
    updateSearch(work, p);
  }
}
function drawWorkspace() {
  if (page === 'map') return;
  if (page === 'workflow') {
    reviews.outline();
    work.innerHTML = `<div class="inner">${reviews.render()}</div>`;
    return;
  }
  const html =
    page === 'screen'
      ? screening()
      : page === 'docs'
        ? docs()
        : `<h1>Resources</h1><p>Government references for planning a review. Links open external sites without project parameters.</p><p>${lawChecked}</p><details class="sources"><summary>Downloadable layers and where they come from</summary>${sourcesHtml()}</details>${Object.entries(
            resources,
          )
            .map(
              ([category, items]) =>
                `<h2>${category}</h2>${items.map(([name, url, text]) => `<a class="resource" target="_blank" rel="noreferrer" href="${url}"><strong>${name} ${icon('link')}</strong><p>${text}</p></a>`).join('')}`,
            )
            .join('')}`;
  for (const target of [work, $('#print')]) {
    target.style.setProperty('--accent', p.figure.frame?.accent || '#202e32');
    target.style.setProperty('--font', p.figure.frame?.font || 'Arial');
  }
  work.innerHTML = `<div class="inner">${html}</div>`;
  all('#workspace [data-map]').forEach((el) => {
    try {
      el.append(snapshot(sheet, map));
    } catch (e) {
      el.textContent = e.message + ' Reopen the preview to refresh.';
    }
  });
}
async function act(id) {
  const [key, arg] = id.split(':');
  const i = Number(arg);
  switch (key) {
    case 'close':
      modal.close();
      break;
    case 'home':
      if ($('#start').hidden) start.show(p.name);
      break;
    case 'resume':
      start.hide();
      break;
    case 'nepa':
      dialog(
        'Choose a NEPA worksheet',
        ['ea', 'eis', 'ce']
          .map((path) => action('path:' + path, paths[path].split(' · ')[1], 'checklist'))
          .join(''),
      );
      break;
    case 'proceed':
      await output(arg, true);
      break;
    case 'citation':
    case 'path':
      modal.close();
      if (p.review.path !== arg) {
        p.review.path = arg;
        changed('change review process');
      }
      reviews.reset();
      navigate('workflow');
      if (key === 'citation') {
        const [, , group, prompt] = id.split(':');
        reviews.go(+group, prompt, true);
      }
      break;
    case 'project':
      projectMenu();
      break;
    case 'details':
      dialog(
        'Project details',
        field('name', 'Project name', p.name, 'required maxlength="90"') +
          field('location', 'Location', p.location, 'maxlength="100"'),
        (data) => {
          Object.assign(p, data);
          changed('edit project details');
          render();
        },
      );
      break;
    case 'new':
    case 'sample':
      if (canReplace()) {
        modal.close();
        loadProject(
          createProject(
            key !== 'sample'
              ? {}
              : arg === 'trail'
                ? trailExample()
                : { ...example(), mode: 'convex', vertices: 9 },
          ),
        );
      }
      break;
    case 'example':
      await importData(new File([SAMPLES[i].kmlText], SAMPLES[i].fileName), 'site');
      break;
    case 'privacy':
      dialog(
        'Local processing',
        `<p>Project data stays in this tab until you download it. Save before closing. No account, analytics or automatic backup.</p><p>Optional downloads use a public area you choose. The provider sees that region and your IP address. Project coordinates, your map view and notes are never included. Use local files only for sensitive work.</p>`,
      );
      break;
    case 'import':
      importMenu();
      break;
    case 'open':
      await openProject();
      break;
    case 'site':
    case 'append':
    case 'reference':
    case 'template':
      selectFile(key);
      break;
    case 'use':
      if (additive.includes(arg)) await addFiles(dropped, arg);
      else await importData(dropped[0], arg);
      break;
    case 'coordinates':
      enterCoordinates();
      break;
    case 'hideGuide':
      hiddenGuides.add($('#mapGuide').dataset.step);
      mapGuide();
      break;
    case 'add':
      addLayer();
      break;
    case 'areas':
      areas(arg);
      break;
    case 'resetDistance': {
      const input = $('#searchDistance');
      input.value = input.defaultValue;
      updateSearch(work, p);
      input.focus();
      break;
    }
    case 'distance': {
      const { error, meters, pending } = updateSearch(work, p);
      if (error) return $('#searchDistance').focus();
      if (!pending) return;
      p.searchMeters = meters;
      changed('change nearby search');
      // Keep focus on the field when the Apply button becomes disabled.
      $('#searchDistance').value = $('#searchDistance').defaultValue;
      $('#searchDistance').focus({ preventScroll: true });
      refresh();
      break;
    }
    case 'screenCSV':
      if (updateSearch(work, p).pending) return $('#searchDistance').focus();
      if (refining && p.precise) notify('The CSV downloads when the precise outline is ready.');
      await boundaryReady();
      download(screeningLog(p, result, hits, near), 'screening.csv', 'text/csv');
      break;
    case 'attachReview': {
      const kind = p.review.path;
      if (!p.doc.sections.some((s) => s.kind === kind)) {
        p.doc.sections.push({ kind, heading: paths[kind], text: '' });
        changed('add worksheet to document');
      }
      preview = false;
      navigate('docs');
      work
        .querySelectorAll('.block')
        [p.doc.sections.findIndex((s) => s.kind === kind)]?.scrollIntoView({ block: 'center' });
      break;
    }
    case 'layer':
      editLayer(i);
      break;
    case 'remove':
      modal.close();
      changed('remove layer');
      notify('Removed ' + p.layers.splice(i, 1)[0].name, true);
      refresh();
      break;
    case 'raise':
    case 'lower': {
      const j = i + (key === 'raise' ? -1 : 1);
      [p.layers[i], p.layers[j]] = [p.layers[j], p.layers[i]];
      changed('reorder layers');
      refresh();
      layerPlace(j);
      break;
    }
    case 'include': {
      const l = p.layers[i],
        n = l.omitted.length;
      includeOmitted(l);
      changed('include switched-off features');
      refresh();
      modal.querySelector('.leftOut').innerHTML =
        `<p>Included ${n} ${n === 1 ? 'feature' : 'features'} in the map and screening.</p>${leftOutHtml(l, i)}`;
      modal.querySelector('[name=name]').focus();
      break;
    }
    case 'toggle':
      if (Number.isInteger(i)) p.layers[i].visible = !p.layers[i].visible;
      else p[arg] = !p[arg];
      changed('change visible layers');
      render();
      break;
    case 'locate':
      if (p.plate) throw Error('Remove the finished map in Frame settings to return to the interactive map.');
      // Looking at a layer that already shows is not an edit.
      if (!p.layers[i].visible || !p.outline) changed('show layer');
      p.layers[i].visible = true;
      p.outline = true;
      render();
      navigate('map');
      map.fitToBounds();
      break;
    case 'boundary':
      tab = 'boundary';
      navigate('map');
      inspector();
      break;
    case 'features':
      filters();
      break;
    case 'sources':
      dialog('Where this data comes from', sourcesHtml());
      break;
    case 'autoGroup':
      applyAutoGroups();
      break;
    case 'splitGaps':
      applyAutoGroups(true);
      break;
    case 'usePrecise':
      p.precise = true;
      changed('use the precise outline');
      refresh();
      $('#boundaryResult')?.focus();
      break;
    case 'keepClear':
      p.layers.forEach((l, at) => {
        if (result?.outlineOnly?.[at]?.size) l.clear = true;
      });
      changed('keep the outline off layers');
      compute(false, true);
      $('#boundaryResult')?.focus();
      break;
    case 'clearVertices': {
      const vertices = result?.parts.find((r) => r.id === arg)?.clearVertices;
      if (!vertices) return;
      if (p.groups.some((g) => g.id === arg)) p.groups = p.groups.map((g) => (g.id === arg ? { ...g, vertices } : g));
      else p.vertices = vertices;
      changed('change boundary settings');
      compute(false, true);
      $('#boundaryResult')?.focus();
      break;
    }
    case 'group':
      editGroup(arg);
      break;
    case 'groupTool':
    case 'pickGroup':
      if (p.plate) throw Error('Remove the finished map in Frame settings to return to the interactive map.');
      modal.close();
      navigate('map');
      if (!p.sites) {
        p.sites = true;
        changed('change visible layers');
        render();
      }
      setTool('group');
      if (key === 'pickGroup') {
        const known = p.groups.map((g) => g.id);
        const ids = arg ? [arg] : [...new Set(p.features.map((f) => f.group))].filter((g) => !known.includes(g));
        for (const g of ids) pickGroup(p.features, included, g).forEach((k) => picked.add(k));
        showPicked();
      }
      break;
    case 'zoomGroup': {
      const ring = result?.parts.find((r) => r.id === arg)?.ringWgs84;
      if (!ring) throw Error('This group has no outline yet. Include its features in Filter project features.');
      modal.close();
      const [xs, ys] = [0, 1].map((i) => ring.map((c) => c[i]));
      map.showBox([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], 0.68);
      break;
    }
    case 'newGroup':
      movePicked();
      break;
    case 'chooseGroup':
      dialog(
        'Move to group',
        p.groups.map((g) => action('moveTo:' + g.id, g.name, 'polygon')).join('') +
          action('newGroup', 'New group', 'plus'),
      );
      break;
    case 'moveTo':
      movePicked(arg);
      break;
    case 'clearPicked':
      picked.clear();
      showPicked();
      break;
    case 'endGroups':
      setTool('pan');
      break;
    case 'oneOutline':
      p.groups = [];
      groupCount = null;
      changed('use one outline');
      notify('The site has one outline again.', true);
      compute();
      break;
    case 'point': {
      const f = p.features[i];
      dialog(
        'Edit point',
        field('name', 'Name', f.name, 'required') +
          field(
            'lon',
            'Longitude',
            f.points[0][0],
            'type="number" min="-180" max="180" step="any" required',
          ) +
          field('lat', 'Latitude', f.points[0][1], 'type="number" min="-85" max="85" step="any" required') +
          action('removePoint:' + i, 'Delete point', 'x'),
        (d) => {
          p.features[i] = { ...f, name: d.name, points: [[Number(d.lon), Number(d.lat)]] };
          changed('edit point');
          compute();
        },
      );
      break;
    }
    case 'removePoint':
      changed('delete point');
      notify('Deleted ' + p.features.splice(i, 1)[0].name, true);
      compute();
      modal.close();
      break;
    case 'plus':
      map.zoomBy(1.4);
      break;
    case 'minus':
      map.zoomBy(1 / 1.4);
      break;
    case 'fit':
      map.fitToBounds();
      break;
    case 'frames':
      frameMenu();
      break;
    case 'plate':
    case 'logo':
    case 'background':
    case 'inset':
      selectFile(key);
      break;
    case 'legend':
      p.figure.legend = p.figure.legend === false;
      changed('change legend');
      render();
      frameMenu();
      break;
    case 'clearArt':
      delete p.figure[arg];
      delete images[arg];
      if (arg === 'plate') {
        delete p.plate;
        delete p.plateSource;
      }
      changed('remove artwork');
      render();
      frameMenu();
      break;
    case 'standard':
      if (p.figure.frame && !confirm('Clear frame artwork and return to the standard live map?')) break;
      delete p.figure.frame;
      delete p.figure.logo;
      delete p.figure.inset;
      delete p.figure.background;
      delete p.plate;
      delete p.plateSource;
      images = { raster: images.raster };
      modal.close();
      changed('reset title block');
      render();
      map.fitToBounds();
      break;
    case 'report':
      p.figure.frame = structuredClone(reportFrame);
      if (images.background) p.figure.frame.elements.unshift({ type: 'background', rect: [0, 0, 100, 96] });
      modal.close();
      changed('use report exhibit');
      render();
      map.fitToBounds();
      break;
    case 'layout':
      dialog(
        'Sheet format',
        action('frames', 'Frame, logo and legend', 'layout') +
          action('template', 'Load template', 'folder') +
          '<hr>' +
          Object.entries(formats)
            .map(([k, [label]]) => action('format:' + k, label, p.figure.format === k ? 'check' : 'layout'))
            .join(''),
      );
      break;
    case 'format':
      p.figure.format = arg;
      changed('change sheet format');
      modal.close();
      render();
      map.fitToBounds();
      break;
    case 'edit':
      editFigure();
      break;
    case 'raster':
      selectFile('raster');
      break;
    case 'basemap':
      if (p.plate) frameMenu();
      else basemaps();
      break;
    case 'base':
      changed('change basemap');
      p.base = arg;
      if (p.offline[arg] && !p.features.length) map.frameCells(p.offline[arg].cells);
      else if (arg === 'overview' && !p.features.length) map.showBox(usa);
      modal.close();
      render();
      break;
    case 'save':
      await save();
      break;
    case 'saveCopy':
      modal.close();
      await save(true);
      break;
    case 'undo':
    case 'redo':
      step(key);
      break;
    case 'export':
      exportMenu();
      break;
    case 'copy':
      await navigator.clipboard.writeText(modal.querySelector('textarea').value);
      modal.close();
      notify('KML copied');
      break;
    case 'templates':
      dialog(
        'Document templates',
        action('draft:memo', 'Environmental review memo', 'doc') +
          action('draft:sepa', 'SEPA checklist notes', 'doc') +
          action('draft:nepa', 'NEPA scoping notes', 'doc') +
          action('draft:blank', 'Blank document', 'plus') +
          '<hr><p>Reusable templates contain your headings, text, live fields and figure settings. Remove sensitive notes before sharing.</p>' +
          action('template', 'Load template file', 'folder') +
          action('saveTemplate', 'Save current template', 'save'),
      );
      break;
    case 'draft':
      if (confirm('Replace this draft with the selected template?')) {
        p.doc = draft(arg);
        changed('replace draft');
        preview = false;
        modal.close();
        workspace();
      }
      break;
    case 'review':
      preview = !preview;
      workspace();
      break;
    case 'freeze': {
      const section = p.doc.sections[i];
      if (section.frozen) {
        if (!confirm('Replace the frozen image with the current map?')) break;
        delete section.frozen;
        delete section.ratio;
      } else {
        await boundaryReady();
        if (stale) figure();
        // Undo may have replaced the draft during the wait.
        if (!p.doc.sections.includes(section)) break;
        section.frozen = snapshot(sheet, map).toDataURL();
        section.ratio = sheet.width / sheet.height;
      }
      changed(section.frozen ? 'freeze figure' : 'reconnect figure');
      workspace();
      break;
    }
    case 'section':
      p.doc.sections.push({ kind: 'text', text: '', heading: 'New section' });
      changed('add section');
      workspace();
      work.scrollTop = work.scrollHeight;
      break;
    case 'delete':
      changed('remove section');
      notify('Removed ' + (p.doc.sections.splice(i, 1)[0].heading || 'section'), true);
      workspace();
      break;
    case 'up':
    case 'down': {
      const sections = p.doc.sections,
        j = i + (key === 'up' ? -1 : 1);
      [sections[i], sections[j]] = [sections[j], sections[i]];
      changed('move section');
      workspace();
      // Stay with the section that moved.
      for (const way of [key, key === 'up' ? 'down' : 'up']) {
        const button = work.querySelector(`[data-act="${way}:${j}"]`);
        if (button.disabled) continue;
        button.focus();
        break;
      }
      break;
    }
    default:
      await output(key);
  }
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  const d = b.dataset;
  if (page === 'workflow') reviews.click(b);
  if (d.page) navigate(d.page);
  else if (d.tab) {
    tab = d.tab;
    inspector();
  } else if (d.tool === 'group') act('groupTool').catch((e) => notify(e.message));
  else if (d.tool) setTool(d.tool);
  else if (d.act || b.id)
    act(d.act || b.id).catch((e) => dialog('Action unavailable', `<p>${esc(e.message)}</p>`));
});
document.addEventListener('input', ({ target: t }) => {
  if (t.id === 'searchDistance') updateSearch(work, p);
  if (t.matches('input[data-setting][aria-invalid=true]')) validateBoundary(t);
  if (page === 'workflow') reviews.input(t);
  const { doc, index, note } = t.dataset;
  if (doc) {
    (doc === 'title' ? p.doc : p.doc.sections[index])[doc] = t.value;
    changed(doc === 'kind' ? 'change section type' : 'edit document', `doc:${doc}:${index}`);
    if (doc === 'kind') workspace();
  }
  if (t.dataset.tracking !== undefined) {
    p.tracking = t.checked;
    all('[data-tracking]').forEach((input) => (input.checked = p.tracking));
    changed('change document details');
    if (page === 'docs') workspace();
  }
  if (note !== undefined) {
    p.layers[note].notes = t.value;
    changed('edit review notes', 'note:' + note);
  }
});
document.addEventListener('change', ({ target: t }) => {
  if (!t.dataset.setting) return;
  const [key, arg] = t.dataset.setting.split(':');
  if (key === 'clear') {
    if (t.checked) p.layers[arg].clear = true;
    else delete p.layers[arg].clear;
  } else if (key === 'folder' || key === 'type') {
    const type = key === 'type';
    const list = type ? p.types : p.foldersOff;
    const item = type ? arg : [...new Set(p.features.map((f) => f.folderId))][Number(arg)];
    if (t.checked === type) list.push(item);
    else list.splice(list.indexOf(item), 1);
  } else if (t.type === 'checkbox') p[key] = t.checked;
  else if (t.type === 'number') {
    if (!validateBoundary(t)) return;
    p[key] = Number(t.value) * (key === 'hollowMin' ? hollowUnit()[0] : 1);
    // The field holds the applied value now, so redrawing can replace it.
    t.defaultValue = t.value;
  } else {
    if (key === 'units') {
      const convert = (n) => Number((n * (t.value === 'metric' ? METERS_PER_FOOT : 1 / METERS_PER_FOOT)).toFixed(3));
      p.buffer = convert(p.buffer);
      p.groups = p.groups.map((g) => (g.buffer === undefined ? g : { ...g, buffer: convert(g.buffer) }));
    }
    p[key] = t.value;
  }
  const geometry = ['vertices', 'mode', 'buffer', 'units', 'hollows', 'hollowMin', 'clear'].includes(key);
  changed(
    geometry
      ? 'change boundary settings'
      : ['folder', 'type', 'hidden'].includes(key)
        ? 'filter features'
        : 'change map options',
  );
  settling = true;
  setTimeout(() => {
    settling = false;
    letGo();
  });
  if (['ghost', 'labels', 'excluded', 'names', 'groupNames'].includes(key)) render();
  else if (key === 'precise') refresh();
  else compute(false, geometry);
});
document.addEventListener('pointerdown', (e) => (pressing = !!e.target.closest('button,a')), true);
for (const type of ['pointerup', 'pointercancel'])
  document.addEventListener(
    type,
    () =>
      setTimeout(() => {
        pressing = false;
        letGo();
      }),
    true,
  );
// The click runs before that timer, and its action may render right away.
document.addEventListener('click', () => (pressing = false), true);
const textField = (el) => el.matches?.('textarea,input:not([type=checkbox])');
document.addEventListener('keydown', (e) => {
  const open = document.querySelector('dialog[open]');
  if (e.key === 'Escape' && !open) setTool('pan');
  if (e.key === 'Enter' && ['groupCount', 'groupGap'].includes(e.target.id)) {
    e.preventDefault();
    if (!e.repeat) applyAutoGroups(e.target.id === 'groupGap');
  }
  if (e.key === 'Enter' && e.target.id === 'searchDistance') {
    e.preventDefault();
    if (!e.repeat) $('[data-act=distance]').click();
  }
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
  const key = e.key.toLowerCase();
  const direction = key === 'y' || (key === 'z' && e.shiftKey) ? 'redo' : key === 'z' ? 'undo' : '';
  if (key === 's' && !e.shiftKey) {
    e.preventDefault();
    if (open || !$('#start').hidden) return;
    // A number still being typed is applied only when its field loses focus.
    const el = document.activeElement;
    if (el.matches('input[data-setting][type=number]')) {
      const valid = el.value && el.validity.valid;
      el.blur();
      el.focus();
      // Keep the attempted number and its inline correction on screen.
      if (!valid) return;
    }
    act('save');
  } else if (direction && !open && $('#start').hidden && !textField(e.target)) {
    // Text fields keep the browser's own undo.
    e.preventDefault();
    step(direction);
  }
});
let dragTimer;
document.addEventListener('dragover', (e) => {
  e.preventDefault();
  if (!e.dataTransfer.types.includes('Files') || document.querySelector('dialog[open]')) return;
  document.body.classList.add('dropping');
  clearTimeout(dragTimer);
  dragTimer = setTimeout(() => document.body.classList.remove('dropping'), 200);
});
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const files = [...e.dataTransfer.files];
  if (files.length && !document.querySelector('dialog[open]')) dropFiles(files);
});
window.addEventListener('beforeunload', (e) => {
  if (history.dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
});
loadProject(createProject());
if (!start.skip) start.show();
$('#loading').remove();
