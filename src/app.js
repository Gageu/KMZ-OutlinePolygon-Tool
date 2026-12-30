import { setupStart, guide } from './start.js';
import { MapCanvas } from './mapCanvas.js';
import {
  dataBehind,
  dataChanged,
  figureOf,
  forgetLayer,
  identify,
  mapSlot,
  namesOf,
  repairBases,
  templateOf,
  viewAround,
  viewOf,
} from './figures.js';
import { figureUI } from './figureUI.js';
import { sitePoints } from './sitePoints.js';
import { layerPanel, styleId } from './layerPanel.js';
import { keepsField, kindsOf, kindStyles, screened, setFilter, setKindStyle, skipped } from './layerKinds.js';
import { figureExport } from './figureExport.js';
import { layoutEditor } from './layoutEditor.js';
import { figureRenderer } from './renderer.js';
import { createStage } from './stage.js';
import { fonts, sheetName, templateFormat } from './templates.js';
import { decode, decodeProject, picture, readImage } from './images.js';
import { formatArea, formatDistance, LocalProjection, METERS_PER_FOOT, SQ_METERS_PER_ACRE } from './geo.js';
import {
  GroupedSession,
  autoGroup,
  countPieces,
  groupName,
  groupSets,
  tidy,
  leavePicked,
  carryOver,
  maxGroups,
  moveToGroup,
  pickAt,
  pickGroup,
  pickInside,
  pickedFeatures,
  ringsAt,
  ungrouped,
  outlineSettings,
  splitAtGaps,
  gapGroups,
  siteGaps,
  whyUnverified,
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
  originalColor,
  point,
  assess,
  layerLook,
  layerSample,
  symbolOf,
} from './layers.js';
import { areaLook, choices, colorGroups, colorKinds, lookOf, palette, sample, siteLook } from './symbols.js';
import { categories, mapSites, coverageWarning, covers, originOf, originsChecked } from './catalog.js';
import { originHtml } from './origins.js';
import { products } from './cells.js';
import { areaPicker } from './areaPicker.js';
import { envelope, usa } from './overview.js';
import { reviewUI } from './reviewUI.js';
import { paths } from './workflows.js';
import { groupsAt, outlineGap, screeningLog, summary } from './evidence.js';
import { parseCoordinates } from './gis.js';
import { createProject, readProject, matches, selected, onWorld, withoutSpareImages } from './project.js';
import { resources, followup, lawChecked } from './resources.js';
import { compile, documentTemplate, draft, readDocumentTemplate, wordFile, kinds } from './documents.js';
import { History, copyProject, sameBoundary, clearLayers } from './history.js';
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
  strip = $('#resultStrip'),
  rowMenu = $('#rowMenu');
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
  // What the map screen shows: 'map', 'figure:ID' or 'template:ID' for its layout.
  place = 'map',
  tab = 'layers',
  // What the sidebar shows in place of a tab: a group, the feature filter, or
  // the ways to split the site. `from` is the tab that Back returns to.
  view = null,
  openResult = false,
  // The row whose menu is open.
  menuFor = '',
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
// Scroll position of each sidebar panel, and the panel now showing.
const scrolls = {};
let shownPanel = '';
const history = new History();
const modifier = /Mac|iP(hone|ad)/.test(navigator.platform) ? '⌘' : 'Ctrl+';
const map = new MapCanvas($('#viewport'), {
  onHoverCoords: (lat, lon) => ($('#coords').textContent = `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`),
  onRender: () => {
    updateHint();
    highlight();
    if (!!map.missing !== hadGaps) {
      hadGaps = !!map.missing;
      mapGuide();
    }
  },
  onMove: () => {
    const f = shownFigure();
    if (!f || !stage.job?.live || !figures.isAdjusting()) return;
    f.view = stage.figureView();
    stage.follow();
    figures.handles();
    movedFigure = f.id;
    clearTimeout(moveTimer);
    moveTimer = setTimeout(commitView, 250);
  },
  onHitPoint: (at, touch) => (page === 'map' && place === 'map' ? points.hit(at, touch) : ''),
  onHit: outlineAt,
  onSelectPoint: (key) => points.select(key),
  // A click on open ground lets go of the point.
  onSelectNone: () => view?.kind === 'point' && show(null, false),
  onSelect: (id) => {
    tab = 'boundary';
    // Keep the keyboard on the map, where the mouse is.
    show(p.groups.length ? { kind: 'group', id } : null, false);
  },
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
// The framing of a figure is kept once the map comes to rest.
let movedFigure = '',
  moveTimer,
  hadGaps = false;
function commitView() {
  if (!movedFigure) return;
  clearTimeout(moveTimer);
  changed('adjust figure view', 'view:' + movedFigure);
  movedFigure = '';
}
const toCanvas = (lon, lat) => map.toScreen(lon, lat);
const grouped = () => result?.parts.length > 1;
// The outline under the mouse. The inside of a group counts. A single outline
// fills most of the map, so there only its line does.
function outlineAt(at) {
  if (!result || !p.outline || place !== 'map') return -1;
  const named = map.nameBoxes.findIndex((b) => b && at.x >= b[0] && at.x <= b[2] && at.y >= b[1] && at.y <= b[3]);
  if (named >= 0) return named;
  return ringsAt(map.rings, map.holes, toCanvas, at, !p.groups.length)[0] ?? -1;
}
// Pass undoable for a removal so the message offers a way back. `extra` is another
// button for what to do next.
function notify(msg, undoable = false, extra = '') {
  clearTimeout(toastTimer);
  // Nothing outside an open dialog can be clicked.
  if (modal.open) modal.append($('#toast'));
  else freeToast();
  $('#toast').innerHTML = esc(msg) + extra + (undoable ? '<button type="button" data-act="undo">Undo</button>' : '');
  $('#toast').hidden = false;
  // Longer messages stay long enough to read.
  toastTimer = setTimeout(
    () => ($('#toast').hidden = true),
    Math.max(undoable || extra ? 9000 : 5000, msg.length * 70),
  );
}

const toastHome = $('#toast').parentElement;
function freeToast() {
  if ($('#toast').parentElement !== toastHome) toastHome.append($('#toast'));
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
  if (p.figures.length) {
    // Tell the figures whose data this changed. One on screen is in plain sight.
    const now = dataBehind(p),
      open = shownFigure();
    const stale = p.figures.filter((f) => f !== open && !f.changed && mapSlot(templateOf(p, f)) && dataChanged(f, behind, now));
    for (const f of stale) f.changed = true;
    behind = now;
    if (stale.length) figures.tabs();
  } else behind = dataBehind(p);
  history.record(p, page === 'map' ? place : '', edit.label, edit.key);
  edit = null;
  showHistory();
}
let behind = null;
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
// Take back a change that cannot be kept, before it reaches the history.
function revert() {
  const { view } = p;
  p = { ...copyProject(history.current.project), view };
  render();
}
function step(direction) {
  points.cancel();
  commitView();
  recordEdit();
  const state = history[direction]();
  if (!state) return;
  // Its commands name layers by position, which this can change.
  if (rowMenu.matches(':popover-open')) rowMenu.hidePopover();
  const before = p;
  // Moving around on Map is not an edit, so its view stays.
  p = { ...state.project, view: before.view };
  behind = dataBehind(p);
  showHistory();
  // Show what the step changed.
  // Redoing a new figure opens it, since it was made somewhere else.
  const made = direction === 'redo' && state.place && ['figures', 'templates'].map((k) => p[k].find((x) => !before[k].some((y) => y.id === x.id))?.id);
  const next = [made?.[0] && 'figure:' + made[0], made?.[1] && kindOf(state.place) !== 'figure' && 'template:' + made[1], state.place, place, 'map'].find((x) => x && placeExists(x));
  if (state.place && page !== 'map') navigate('map');
  if (next !== place) setPlace(next);
  if (sameBoundary(before, p)) refresh();
  else compute();
  figures.revealTab();
  notify(`${direction === 'undo' ? 'Undone' : 'Redone'}: ${state.label}`);
}

// Map, a figure and a layout share the stage. Each has its own sidebar tabs, and
// Map's view waits here while something else is open.
const kindOf = (x) => x.split(':')[0];
const sides = {};
// The other pages show the project's layers, so a figure's panel waits until its
// return to the map screen.
const side = () => (page === 'map' ? kindOf(place) : 'map');
const shownFigure = () => (page === 'map' ? figures.current() : null);
let aside = null;
const sideTabs = {
  map: [
    ['layers', 'Layers', 'layers'],
    ['boundary', 'Boundary', 'polygon'],
  ],
  figure: [
    ['figure', 'Figure', 'layout'],
    ['shown', 'Layers shown', 'layers'],
  ],
  template: [
    ['fields', 'Fields', 'checklist'],
    ['items', 'On the sheet', 'layers'],
  ],
};
function placeExists(x) {
  const [kind, id] = x.split(':');
  return kind === 'map' || (kind === 'figure' ? !!figureOf(p, id) : p.templates.some((t) => t.id === id));
}
let ground = null,
  // Map comes back to its view, or fits data that arrived while it was away.
  returning = false,
  fitDue = false,
  settled = null;
const viewKey = () => [map.centerX, map.centerY, map.worldPx].join();
const mapView = () =>
  place === 'map'
    ? viewOf(map, map.cssWidth, map.cssHeight)
    : ground || viewAround(p.features.filter(included).flatMap((f) => [...f.points, ...f.polylines.flat()])) || [0.16, 0.35, 0.03, 0.03];
// Frame something, and frame it again if the window changes before anyone moves it.
function settleView(fit) {
  fit();
  settled = { fit, key: viewKey() };
}
function fitMap() {
  if (place === 'map') settleView(() => map.fitToBounds());
  else fitDue = true;
}
function setPlace(next, adjust = false) {
  if (place === 'map') {
    ground = mapView();
    p.view = [map.centerX, map.centerY, map.worldPx];
  }
  if (kindOf(next) === 'template' && kindOf(place) !== 'template') editor.enter(place);
  if (kindOf(place) === 'template' && next !== place) editor.leave();
  if (page === 'map') sides[kindOf(place)] = tab;
  if (next !== 'map' && tool !== 'pan') setTool('pan');
  place = next;
  aside = null;
  if (page === 'map') {
    tab = sides[kindOf(next)] || sideTabs[kindOf(next)][0][0];
    view = null;
  }
  returning = next === 'map';
  figures.leave(adjust);
}
function openPlace(next, adjust = false) {
  if (!placeExists(next)) next = 'map';
  if (page !== 'map') navigate('map');
  if (next !== place) {
    commitView();
    recordEdit();
    history.seal();
    setPlace(next, adjust);
  }
  render();
  figures.revealTab();
}
// For actions that only make sense on the working map.
const showMap = () => openPlace('map');
const baseNow = () => shownFigure()?.show.base ?? p.base;
function setBase(base) {
  const f = shownFigure();
  if (f) f.show.base = base;
  else p.base = base;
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
  freeToast();
  // Until the next frame, focus can still be on a button in the closed dialog.
  const el = document.activeElement;
  if (el === document.body || modal.contains(el)) opener?.()?.focus({ preventScroll: true });
  opener = null;
});
function dialog(title, content, submit, label = 'Apply') {
  modal.className = '';
  freeToast();
  modal.innerHTML = `<form><div class="line"><h2 id="modalTitle">${esc(title)}</h2><button type="button" data-act="close" aria-label="Close">${icon('x')}</button></div>${content}
    ${submit ? '<p class="formError warning" role="alert" hidden></p><div class="end"><button type="button" data-act="close">Cancel</button><button class="primary">' + label + '</button></div>' : ''}</form>`;
  // An error is about what was submitted, so a change to the form clears it.
  modal.querySelector('form').oninput = () => {
    const alert = modal.querySelector('.formError');
    if (alert) alert.hidden = true;
  };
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
const siteData = () => ({ included: map.includedFeatures, excluded: map.excludedFeatures, result });
const renderer = figureRenderer(() => ({ p, ...siteData() }));
const stage = createStage({ map, stage: $('#stage'), paper: $('#paper'), sheet: $('#sheet'), over: $('#over') });
// What the figure, layout and export modules need from the page.
const app = {
  $,
  esc,
  icon,
  btn,
  action,
  options,
  dialog,
  modal,
  notify,
  changed,
  map,
  stage,
  panel,
  renderer,
  keepFocus,
  // Finish what is typed in the sidebar before the panel shows something else.
  leaveField() {
    const el = document.activeElement;
    if (inPanel(el) || el.id === 'writer') el.blur();
  },
  download,
  fileName,
  openPlace,
  mapView,
  revert,
  show,
  render,
  data: siteData,
  redraw: figure,
  ready: boundaryReady,
  backTo: (label) => backTo(label),
  title: (text) => title(text),
  included,
  compute: () => compute(),
  refresh: () => refresh(),
  layerSwatch: (l) => layerSwatch(l),
  openLayer,
  groupOf: (f) => (p.groups.length ? groupName(p, f.group) : ''),
  get tool() {
    return tool;
  },
  get p() {
    return p;
  },
  get place() {
    return place;
  },
  get view() {
    return view;
  },
  get tab() {
    return tab;
  },
  shownFigure,
  byKeyboard: false,
  closeView() {
    view = null;
    render();
  },
  stageHint(text) {
    stageHint = text;
    updateHint();
  },
  // Draw again once a field has finished changing, so Tab still reaches the next one.
  later() {
    settling = stale = true;
    setTimeout(() => {
      settling = false;
      letGo();
    });
  },
  // Ask for files. An empty list means none were chosen.
  pick(accept, multiple = false) {
    const input = $('#file');
    input.value = '';
    Object.assign(input, { accept, multiple });
    return new Promise((resolve) => {
      input.onchange = () => resolve([...input.files]);
      input.oncancel = () => resolve([]);
      input.click();
    });
  },
};
let stageHint = '';
const figures = figureUI(app);
app.addImage = figures.addImage;
const editor = layoutEditor(app);
const points = sitePoints(app);
const layers = layerPanel(app);
const exporter = figureExport(app);
new ResizeObserver(() => {
  if (place === 'map' && !$('#mapPage').hidden && stage.fillStage() && settled?.key === viewKey()) settleView(settled.fit);
  if (kindOf(place) === 'template') {
    editor.toolbar();
    inspector();
  }
}).observe($('#stage'));
new ResizeObserver(figures.overflow).observe($('#placeTabs'));

function loadProject(data) {
  reviews.reset();
  renderer.clear();
  editor.forget();
  preview = false;
  work.replaceChildren();
  panel.replaceChildren();
  p = data;
  edit = null;
  behind = dataBehind(p);
  clearTimeout(moveTimer);
  movedFigure = '';
  place = 'map';
  ground = settled = null;
  returning = fitDue = false;
  for (const key of Object.keys(sides)) delete sides[key];
  figures.leave();
  target = null;
  opened++;
  waiting.length = 0;
  hiddenGuides.clear();
  groupCount = null;
  groupGap = null;
  history.reset(p, 'map');
  showHistory();
  setTool('pan');
  navigate('map');
  tab = 'layers';
  view = null;
  openResult = false;
  for (const key of Object.keys(scrolls)) delete scrolls[key];
  map.centerX = 0.16;
  map.centerY = 0.35;
  map.worldPx = 1600000;
  if (p.view) [map.centerX, map.centerY, map.worldPx] = p.view;
  compute(!p.view);
  if (!p.view && !p.features.length) settleView(() => map.showBox(usa));
}
let revision = 0;
const calculating = 'Calculating boundary…',
  unverified = 'The review area could not be verified';
// Which outlines failed the containment check and why, while `state` says so.
let problem = null;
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
  if (fit) fitMap();
  const sets = siteSets();
  const own = Object.fromEntries(sets.map(({ id }) => [id, outlineSettings(p, id)]));
  const finish = (res, error, quick = false) => {
    const failed = error || (res.verification.valid ? '' : unverified);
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
    if (failed === unverified) problem = whyUnverified(res.parts);
    if (!failed) outlines[quick ? 'quick' : 'precise'] = res;
    refining = quick && !failed;
    refresh();
    if (!(refining && p.precise)) settle();
    if (fit) fitMap();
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
  const checks = assess(result?.rings, p.layers.map(screened), p.searchMeters, result?.holes);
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
function drawBase() {
  const base = baseNow();
  $('#basemap').innerHTML =
    `<div class="thumb ${base === 'overview' ? 'overview' : base === 'grid' ? 'grid' : ''}">${base === 'overview' ? icon('globe') : ''}</div><div><h3>Basemap</h3>${esc(bases[base])}${p.offline[base] ? ' · ' + plural(p.offline[base].cells.length, 'cell') : ''}</div>${icon('down')}`;
  $('#basemap').hidden = side() === 'template' || (side() === 'figure' && !stage.job?.live);
}
// Editing a layout takes over the space of the map page.
const editorShown = () => $('main').classList.toggle('editingLayout', page === 'map' && kindOf(place) === 'template');
// The zoom buttons sit in the corner of the map, also when it is part of a sheet.
function zoomAt(on, job) {
  const box = $('#zoom');
  box.hidden = !on;
  if (!on) return;
  let right = 0,
    bottom = 0;
  if (job) {
    const { w, h, slot, boxes } = job.layout;
    const px = 1 / stage.scale(),
      [wide, tall] = [62 * px, 134 * px];
    let foot = slot[1] + slot[3];
    // Go above a legend or title that the template puts in this corner of the map.
    const over = job.t.elements.filter((e) => e.type !== 'map' && !(e.type === 'box' && !e.fill)).map((e) => boxes[e.id]);
    const inWay = () => over.find(([x, y, ew, eh]) => x + ew > slot[0] + slot[2] - wide && x < slot[0] + slot[2] && y < foot && y + eh > foot - tall);
    for (let hit = inWay(); hit; hit = inWay()) foot = hit[1];
    if (foot - tall < slot[1]) foot = slot[1] + slot[3];
    right = 1 - (slot[0] + slot[2]) / w;
    bottom = 1 - foot / h;
  }
  box.style.right = `calc(${100 * right}% + 12px)`;
  box.style.bottom = `calc(${100 * bottom}% + var(--zoom-gap, 12px))`;
}
// Draw what is on the stage, and the controls that go with it.
function figure() {
  if (!placeExists(place)) setPlace('map');
  editorShown();
  const kind = kindOf(place),
    f = figures.current(),
    t = f && templateOf(p, f);
  if (kind === 'map') {
    stage.drawMap(p, result);
    if (returning && p.view) map.setView({ centerX: p.view[0], centerY: p.view[1], worldPx: p.view[2] });
    returning = false;
    if (fitDue) {
      fitDue = false;
      fitMap();
    }
  } else if (f) stage.drawFigure(p, f, t, siteData(), !figures.isAdjusting());
  else editor.draw();
  const live = kind === 'map' || (f && stage.job.live);
  $('#handles').classList.toggle('editing', kind === 'template');
  $('.tools').hidden = kind !== 'map';
  zoomAt(kind === 'map' || (live && figures.isAdjusting()), f && stage.job);
  $('#coords').hidden = $('#projection').hidden = !live;
  drawBase();
  figures.toolbar();
  editor.toolbar();
  if (kind !== 'template') figures.handles();
  $('#status').textContent =
    kind === 'map'
      ? state ||
        `${formatArea(result.areaSqMeters, p.units).primary}  ·  ${grouped() ? result.parts.length + ' outlines  ·  ' : ''}${result.verification.vertexCount} vertices${result === outlines.quick ? '  ·  quick outline' : ''}`
      : f
        ? sheetName(t.sheet) + (live && !figures.isAdjusting() ? ' · View held still' : '')
        : editor.sheetName();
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
  drawBase();
  figures.tabs();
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
  const f = figures.current();
  const id =
    place !== 'map'
      ? f && stage.job?.live && map.missing && map.saved
        ? 'gaps'
        : ''
      : tool === 'group'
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
      'The boundary, screening and figures all build from it. You can also zoom in and use Add site point.',
      btn('data-act="import"', 'Add site data', 'upload') +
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
      btn('data-act="areas"', 'Download a basemap', 'download') +
        btn('data-act="base:grid"', 'Use coordinate grid', 'map'),
    ],
    gaps: [
      'The basemap has gaps here',
      'This figure shows ground outside the cells you downloaded.',
      btn('data-act="areas"', 'Download the missing cells', 'download') + btn('data-act="base:overview"', 'Use US overview', 'globe'),
    ],
    precise: [
      'The precise outline is ready',
      'It uses more site detail than the quick one shown now.',
      btn('data-act="usePrecise"', 'Use precise outline', 'check'),
    ],
  }[id];
  bar.innerHTML = `<p><strong>${title}</strong> ${text}</p><div class="actions">${actions}<button type="button" data-act="hideGuide" aria-label="Hide this tip">${icon('x')}</button></div>`;
}
const layerSwatch = layerSample;
// The sidebar: two tabs, panels that take a tab's place, and the result below.
const area = (m) => formatArea(m, p.units).primary;
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const unitName = () => (p.units === 'metric' ? 'm' : 'ft');
const usedCount = () => p.features.filter(included).length;
const isGroup = (id) => p.groups.some((g) => g.id === id);
const ownKeys = ['vertices', 'buffer', 'hollows'];
const hasOwn = (g) => ownKeys.some((k) => g[k] !== undefined);
// Groups someone has named or adjusted, which a new split would replace.
const edited = () => {
  // When every group is colored, the new ones are too.
  const colored = p.groups.every((g) => g.style?.color);
  const styled = (g) => Object.keys(g.style || {}).some((k) => k !== 'color' || !colored);
  return p.groups.filter((g) => hasOwn(g) || styled(g) || !/^Group \d+$/.test(g.name)).length;
};

function show(next, focus = true) {
  view = next && { from: tab, ...next };
  if (view) tab = view.from;
  inspector();
  if (!focus) return;
  // Land on the panel title, so the keyboard and a screen reader follow the swap.
  (panelTitle() || $('.tabs [aria-selected=true]'))?.focus({ preventScroll: true });
}
function goBack() {
  const was = view;
  // The lists of a layout stay where they are, whatever is selected.
  if (side() !== 'template') tab = was?.from || tab;
  view = was?.back || null;
  inspector();
  // A panel inside another returns to the row it was opened from.
  if (view && side() !== 'template') panel.scrollTop = scrolls[shownPanel] || 0;
  if (kindOf(place) === 'figure') figures.handles();
  else if (place !== 'map') editor.boxes();
  const back = {
    group: `[data-act="group:${was?.id}"]`,
    filter: '[data-act=features]',
    layer: `[data-act="filterLayer:${p.layers.findIndex((l) => l.id === was?.id)}"]`,
    point: `[data-act="point:${was?.id}"]`,
    split: '[data-act=split]',
    style: `[data-act="style:${was?.id}"]`,
    element: `[data-act="elSelect:${was?.id}"]`,
    field: `[data-act="fieldEdit:${was?.id}"]`,
  }[was?.kind];
  ((back && panel.querySelector(back)) || $('.tabs [aria-selected=true]'))?.focus({ preventScroll: true });
}

// The panel of a layout lists things, and their settings open beside the sheet.
const panelKey = () => place + (view && side() !== 'template' ? view.kind + (view.id ?? '') : tab);
const settings = $('#props');
const inPanel = (el) => panel.contains(el) || settings.contains(el);
const panelTitle = () => (side() === 'template' ? settings : panel).querySelector('.panelTitle');
const hasOpenList = CSS.supports('selector(select:open)');
let listTimer,
  choosingColor = false;
function inspector() {
  clearTimeout(listTimer);
  if (page === 'map' && shownPanel === panelKey()) {
    // Replacing a field mid-entry moves its caret, and its change event would be
    // lost. Leave an uncommitted value alone and update only the results.
    const el = document.activeElement;
    const typing = el.type === 'number' || el.dataset.own === 'name' || el.dataset.point || el.matches('textarea[data-fprop],input[data-fprop]:not([type=checkbox])');
    if (typing && inPanel(el) && el.value !== el.defaultValue) return drawStrip();
    // A redraw would also close a list or color window the user has just opened.
    if ((hasOpenList && $('#inspector select:open, #props select:open')) || (choosingColor && $('#inspector [type=color], #props [type=color]'))) {
      listTimer = setTimeout(inspector, 150);
      return drawStrip();
    }
  }
  const was = shownPanel;
  const rejected = panel.querySelectorAll('input[data-setting][aria-invalid=true]');
  const rejectedOwn = panel.querySelectorAll('input:is([data-own],[data-point],[data-layer])[aria-invalid=true]');
  keepFocus($('main'), drawInspector);
  if (was === shownPanel)
    for (const previous of rejectedOwn) {
      const { own, point, layer } = previous.dataset;
      const next = panel.querySelector(layer ? `input[data-layer="${layer}"]` : point ? `input[data-point="${point}"]` : `input[data-own="${own}"]`);
      // Text that is not a number cannot be read back, so the applied value returns.
      if (!next || next.defaultValue !== previous.defaultValue || previous.validity.badInput) continue;
      next.value = previous.value;
      (layer ? layers : point ? points : { check: checkOwn }).check(next);
    }
  for (const previous of rejected) {
    const next = panel.querySelector(`input[data-setting="${previous.dataset.setting}"]`);
    if (next && next.max === previous.max && next.defaultValue === previous.defaultValue) {
      next.value = previous.value;
      validateBoundary(next);
    }
  }
}

// Each row has its symbol, which opens the style, a name button that says where it
// leads, then the eye and a menu.
function row({ mark, style, name, note = '', act, visible, toggle, menu }) {
  return `<div class="layer ${note ? 'two' : ''} ${visible ? '' : 'muted'}"><button class="mark" data-act="style:${style}" title="Change color and style" aria-label="Color and style of ${esc(name)}">${mark}</button>
    <button class="rowName" data-act="${act}"><span>${esc(name)}${note ? `<span class="rowNote">${note}</span>` : ''}</span></button>
    <button aria-label="${visible ? 'Hide' : 'Show'} ${esc(name)}" data-act="toggle:${toggle}">${icon(visible ? 'eye' : 'off')}</button>
    <button aria-label="Actions for ${esc(name)}" aria-haspopup="menu" data-menu="${menu}">${icon('more')}</button></div>`;
}
const filterNote = (l) => {
  const note = layers.note(l);
  return note && `${note} · ${go('Filter')}`;
};
const go = (text) => `<span class="go">${text}</span>`;

function layersTab() {
  const site = map.includedFeatures;
  const all = p.features.length;
  const hidden = p.layers.some((l) => !l.visible);
  return `<h3>Your site</h3>
    ${row({
      mark: sample(symbolOf(site.length ? site : p.features), siteLook(p)),
      style: 'site',
      name: 'Project features',
      note: all ? `${usedCount()} of ${all} included · ${go('Filter')}` : 'None yet',
      act: all ? 'features' : 'import',
      visible: p.sites,
      toggle: 'sites',
      menu: 'site',
    })}
    ${row({
      mark: sample('area', areaLook(p)),
      style: 'area',
      name: 'Review area',
      note: result ? `${area(result.areaSqMeters)} · ${go('Edit boundary')}` : all ? esc(state) : 'Drawn around your features',
      act: 'boundary',
      visible: p.outline,
      toggle: 'outline',
      menu: 'area',
    })}
    <button type="button" class="outline wide add" data-act="import">${icon('upload')}Add site data</button>
    <hr><h3>Reference layers</h3>
    ${p.layers
      .map((l, i) => row({ mark: layerSwatch(l), style: 'layer:' + i, name: l.name, note: filterNote(l), act: 'filterLayer:' + i, visible: l.visible, toggle: i, menu: 'layer:' + i }))
      .reverse()
      .join('')}
    ${hidden ? '<p class="fine hiddenNote">Hidden layers are still screened.</p>' : ''}
    <button class="outline wide add" data-act="add">${icon('plus')}Add layer</button>`;
}

function keepOff() {
  const chosen = p.layers.filter((l) => l.clear).length;
  const open = panel.querySelector('.keepClear')?.open;
  return `<details class="keepClear" ${open ? 'open' : ''}><summary>Keep the outline off layers<span class="count">${chosen ? `${chosen} of ${p.layers.length}` : 'None'}</span></summary>
    <p class="fine">Simplifying avoids these layers while the vertex limit allows. Anything your features or buffer touch still counts.</p>
    ${p.layers.map((l, i) => check('clear:' + i, l.name, !!l.clear)).join('')}</details>`;
}
const needsTight = 'Needs the tight fit method';
function boundaryTab() {
  const all = p.features.length;
  if (!all)
    return `<div class="empty"><p>The review area is drawn around your site features. Add them first.</p>
      <button type="button" class="outline wide" data-act="import">${icon('upload')}Add site data</button>
      <button type="button" class="outline wide" data-act="coordinates">${icon('pin')}Enter coordinates</button></div>`;
  const tight = p.mode === 'concave';
  const apart = countPieces(map.includedFeatures) > 1;
  return `<p class="inputs">Drawn around ${usedCount()} of ${all} features <button type="button" class="inline" data-act="features">Filter</button></p>
    <label>Method<select data-setting="mode">${options({ concave: 'Tight fit (concave)', convex: 'Convex hull' }, p.mode)}</select></label>
    <div class="pair">${field('vertices', p.groups.length ? 'Max vertices each' : 'Max vertices', p.vertices, `type="number" min="3" max="${MAX_VERTICES}" required data-setting="vertices" aria-describedby="verticesError"`)}
    ${field('buffer', `Buffer (${unitName()})`, p.buffer, `type="number" min="0" max="${p.units === 'metric' ? 12192 : 40000}" step="any" required data-setting="buffer" data-unit="${unitName()}" aria-describedby="bufferError"`)}</div>
    <div class="fieldError" id="verticesError" role="alert"></div>
    <div class="fieldError" id="bufferError" role="alert"></div>
    ${
      tight
        ? check('hollows', 'Leave out hollow areas', p.hollows) + hollowSize() + (p.layers.length ? keepOff() : '')
        : `<div class="locked"><label class="check"><input type="checkbox" disabled ${p.hollows ? 'checked' : ''} aria-describedby="tightOnly">Leave out hollow areas</label>
          ${p.layers.length ? `<label class="check"><input type="checkbox" disabled ${p.layers.some((l) => l.clear) ? 'checked' : ''} aria-describedby="tightOnly">Keep the outline off layers</label>` : ''}
          <p class="fine" id="tightOnly">${needsTight}.</p></div>`
    }
    <hr><h3>Site groups</h3>
    ${
      p.groups.length
        ? `<ul class="groups">${groupList()}</ul>
          <div class="pairButtons"><button type="button" class="outline" data-act="split" ${apart ? '' : 'disabled'}>Regroup</button>
          <button type="button" class="outline" data-act="oneOutline">Use one outline</button></div>`
        : `<div class="oneSite"><span>One outline for the whole site</span>
          <button type="button" class="outline" data-act="split" ${apart ? '' : 'disabled'}>Split</button></div>`
    }`;
}

const backTo = (label) =>
  `<button type="button" class="back" data-act="back">${icon('right')}${label ? label : view.back ? esc(view.back.kind === 'layer' ? p.layers.find((l) => l.id === view.back.id)?.name || 'Layers' : groupName(p, view.back.id)) : view.from === 'layers' ? 'Layers' : 'Boundary'}</button>`;
const title = (text) => `<h2 class="panelTitle" tabindex="-1">${esc(text)}</h2>`;

function groupView() {
  const { id } = view;
  const own = p.groups.find((g) => g.id === id) || {};
  const part = result?.parts.find((r) => r.id === id);
  const n = countPieces(p.features.filter((f) => included(f) && (id ? f.group === id : !isGroup(f.group))));
  const facts = part
    ? `<p class="groupFacts"><b>${area(part.areaSqMeters)}</b>${part.verification.vertexCount} vertices · ${plural(n, 'feature')}</p>`
    : `<p class="groupFacts">${esc(state || 'No included features')}</p>`;
  const tight = p.mode === 'concave';
  const site = (key, text) =>
    own[key] === undefined
      ? `<small class="fine">Whole-site setting</small>`
      : `<button type="button" class="inline" data-act="siteSetting:${key}">Use ${text}</button>`;
  return `${backTo()}${title(groupName(p, id))}${facts}
    ${
      id
        ? `<label>Name<input data-own="name" value="${esc(own.name)}" maxlength="60" required aria-describedby="ownError"></label>
      <div class="pair ownPair"><div><label>Max vertices<input type="number" data-own="vertices" min="3" max="${MAX_VERTICES}" step="1" value="${own.vertices ?? p.vertices}" aria-describedby="ownError"></label>${site('vertices', p.vertices)}</div>
      <div><label>Buffer (${unitName()})<input type="number" data-own="buffer" min="0" max="${p.units === 'metric' ? 12192 : 40000}" step="any" value="${own.buffer ?? p.buffer}" aria-describedby="ownError"></label>${site('buffer', `${p.buffer} ${unitName()}`)}</div></div>
      <div class="fieldError" id="ownError" role="alert"></div>
      <label>Hollow areas<select data-own="hollows" ${tight ? '' : 'disabled'}>${options({ '': `Whole-site setting (${p.hollows ? 'left out' : 'filled'})`, true: 'Left out', false: 'Filled' }, String(own.hollows ?? ''))}</select></label>
      ${tight ? '' : `<p class="fine">${needsTight}.</p>`}`
        : '<p>These features were added after the groups were made. They share one outline until you move them to a group.</p>'
    }
    <div class="panelActions">${id ? `<button type="button" class="menu" data-act="style:group:${id}">${sample('area', areaLook(p, id))}Color and style</button>` : ''}${action('zoomGroup:' + id, 'Zoom to this group', 'fit')}${action('pickGroup:' + id, 'Pick these features to move them', 'lasso')}</div>`;
}

// What the style panel changes. `base` is the look without any choices, and `own`
// the choices that differ from it.
function styled(id) {
  const [kind, arg] = id.split(':');
  const put = (target, key, value) => {
    if (value && Object.keys(value).length) target[key] = value;
    else delete target[key];
  };
  if (kind === 'site') {
    const used = p.features.filter(included);
    return {
      name: 'Project features',
      features: used.length ? used : p.features,
      base: siteLook({}),
      own: p.siteStyle,
      set: (style) => put(p, 'siteStyle', style),
      hidden: !p.sites && 'sites',
    };
  }
  if (kind === 'area')
    return {
      name: 'Review area',
      base: lookOf('area'),
      own: p.areaStyle,
      set: (style) => put(p, 'areaStyle', style),
      hidden: !p.outline && 'outline',
    };
  if (kind === 'group') {
    const g = p.groups.find((x) => x.id === arg);
    if (!g) return null;
    return {
      name: g.name,
      base: areaLook(p),
      own: g.style,
      set: (style) => put(g, 'style', style),
      hidden: !p.outline && 'outline',
    };
  }
  if (kind === 'kind') {
    const l = p.layers.find((x) => x.id === arg);
    const found = l && kindsOf(l).find((k) => styleId(l, k.value) === id);
    if (!found) return null;
    return {
      name: found.value || 'No value',
      part: l.name,
      features: found.features,
      base: layerLook(l),
      own: kindStyles(l).get(found.value),
      set: (style) => setKindStyle(l, found.value, style),
      hidden: !l.visible && String(p.layers.indexOf(l)),
      off: !found.on,
    };
  }
  const l = p.layers[arg];
  if (!l) return null;
  return {
    name: l.name,
    kinds: kindsOf(l),
    layer: l,
    features: l.features,
    base: layerLook({ kind: l.kind, service: l.service }),
    own: { ...(l.color && l.color !== originalColor(l) && { color: l.color }), ...l.style },
    set: ({ color, ...style }) => {
      put(l, 'color', color);
      put(l, 'style', style);
    },
    hidden: !l.visible && arg,
  };
}
function styleView() {
  const s = styled(view.id);
  const look = { ...s.base, ...s.own };
  const some = (...types) => !s.features?.length || s.features.some((f) => types.includes(f.type));
  const points = s.features && some('point'),
    areas = some('polygon', 'overlay'),
    lines = areas || some('line');
  const picks = (key, legend, draw, cls = '') =>
    `<fieldset class="choices ${cls}"><legend>${legend}</legend><div>${Object.entries(key === 'color' ? palette : choices[key])
      .map(
        ([value, label]) =>
          `<label ${draw ? `title="${label}"` : ''}><input type="radio" name="look-${key}" data-look="${key}" data-value="${value}" value="${value}" ${look[key].toLowerCase() === value ? 'checked' : ''}><span class="pick">${draw ? `${draw(value)}<span class="sr">${label}</span>` : label}</span></label>`,
      )
      .join('')}</div></fieldset>`;
  const custom = !Object.hasOwn(palette, look.color.toLowerCase());
  const all = (view.id === 'area' && p.groups.length) || s.kinds?.length > 1;
  const styles = s.kinds && kindStyles(s.layer);
  const colored = all && (s.kinds ? s.kinds.every((k) => styles.get(k.value)?.color) : p.groups.every((g) => g.style?.color));
  const [one, many] = s.kinds ? ['kind', 'Kinds'] : ['group', 'Groups'];
  const link = (act, text) => `<button type="button" class="inline" data-act="${act}">${text}</button>`;
  const together = [
    !colored && link('groupColors', `Color each ${one}`),
    s.kinds ? styles.size > 0 && link('plainKinds:' + s.layer.id, 'Match all to the layer') : colored && link('oneColor', 'Use one color for all'),
  ].filter(Boolean);
  return `${backTo()}${title(s.name)}<p class="groupFacts">Color and style${s.part ? ` in ${esc(s.part)}` : ''}</p>
    ${s.off ? '<p class="fine">This kind is hidden on the map.</p>' : ''}
    ${s.hidden ? `<p class="fine">Hidden on the map. <button type="button" class="inline" data-act="toggle:${s.hidden}">Show it</button></p>` : ''}
    ${picks('color', 'Color', (c) => `<i style="background:${c}"></i>`, 'colors')}
    <label class="custom ${custom ? 'on' : ''}">Custom color<input type="color" data-look="color" value="${look.color}"></label>
    ${all ? `<p class="fine">${colored ? `Each ${one} has its own color.` : `${many} can have their own colors.`}</p><div class="styleLinks">${together.join('')}</div>` : ''}
    ${points ? picks('marker', 'Point shape', (marker) => sample('point', { ...look, marker, size: 'medium' })) + picks('size', 'Point size', null, 'words') : ''}
    ${lines ? picks('line', areas ? 'Outline' : 'Line', (line) => sample('line', { ...look, kind: 'site', line, weight: 'medium' })) + picks('weight', areas ? 'Outline width' : 'Line width', null, 'words') : ''}
    ${areas ? picks('fill', 'Fill', (fill) => sample('area', { ...look, fill, line: 'solid', weight: 'medium' })) : ''}
    <button type="button" class="outline wide" data-act="plainStyle" ${s.own && Object.keys(s.own).length ? '' : 'disabled'}>${view.id.startsWith('group:') ? 'Match the whole site' : s.part ? 'Match the layer' : 'Reset to default'}</button>`;
}
function setLook({ dataset, value }, done) {
  const key = dataset.look,
    s = view?.kind === 'style' && styled(view.id);
  if (!s) return;
  // Closing the color window reports its last color again.
  if (value.toLowerCase() !== { ...s.base, ...s.own }[key].toLowerCase()) {
    const { [key]: _, ...own } = s.own || {};
    // A color picked for a group or a kind stays, even if it matches the rest for now.
    const keep = key === 'color' && /^(group|kind):/.test(view.id);
    if (keep || value.toLowerCase() !== s.base[key].toLowerCase()) own[key] = value;
    s.set(own);
    changed('change map style', `style:${view.id}:${key}`);
  }
  // The color window closes if its field is replaced, so only redraw the map.
  if (!done) return figure();
  settling = stale = true;
  setTimeout(() => {
    settling = false;
    letGo();
  });
}
document.addEventListener('click', ({ target: t }) => t.type === 'color' && inPanel(t) && (choosingColor = true));
for (const type of ['pointerdown', 'keydown', 'change', 'focusout'])
  document.addEventListener(type, () => (choosingColor = false), true);
panel.addEventListener('input', ({ target: t }) => t.dataset.look && t.type === 'color' && setLook(t));
panel.addEventListener('change', ({ target: t }) => t.dataset.look && setLook(t, true));

const featureLimit = 200;
function filterView() {
  const count = (type) => p.features.filter((f) => f.type === type).length;
  const types = ['point', 'line', 'polygon', 'overlay'].filter(count);
  const folders = [...new Set(p.features.map((f) => f.folderId))];
  // Points can be opened here, which selects them on the map too.
  const manual = (f) => !f.id && f.type === 'point' && f.points.length === 1;
  const rows = p.features.map((f, i) => [f, i]);
  const later = rows.slice(featureLimit);
  const extra = new Set([
    ...later.filter(([f]) => f.off).slice(0, featureLimit),
    ...later.filter(([f]) => manual(f)).slice(-featureLimit),
  ]);
  const listed = [...rows.slice(0, featureLimit), ...later.filter((r) => extra.has(r))];
  const byRule = (f) => matches(p, f);
  const off = p.features.filter((f) => f.off).length;
  return `${backTo()}${title('Filter features')}
    <p class="groupFacts" role="status"><b>${usedCount()} of ${p.features.length}</b>shape the review area</p>
    ${off ? `<button type="button" class="inline putBack" data-act="includeAll">Put back the ${off} you left out</button>` : ''}
    ${types.length > 1 || types.some((t) => !p.types.includes(t)) ? `<h3>Types</h3>${types.map((t) => check('type:' + t, `${t[0].toUpperCase() + t.slice(1)}s (${count(t)})`, p.types.includes(t))).join('')}` : ''}
    ${p.features.some((f) => !f.visible) ? check('hidden', 'Include features hidden in the source file', p.hidden) : ''}
    ${folders.length > 1 || folders.some((f) => p.foldersOff.includes(f)) ? `<h3>Folders</h3>${folders.map((f, i) => check('folder:' + i, f, !p.foldersOff.includes(f))).join('')}` : ''}
    <h3>Features</h3>
    <ul class="featureList">${listed
      .map(([f, i]) => {
        return `<li><label class="check"><input type="checkbox" data-feature="${i}" ${included(f) ? 'checked' : ''} ${byRule(f) ? '' : 'disabled'}><span>${esc(f.name || `Unnamed ${f.type}`)}${byRule(f) ? '' : '<small class="fine">Left out by type or folder</small>'}</span></label>${f.type === 'point' ? `<button type="button" aria-label="Edit ${esc(f.name || 'unnamed point')}" data-act="point:${i}:0">${icon('edit')}</button>` : ''}</li>`;
      })
      .join('')}</ul>
    ${p.features.length > listed.length ? `<p class="fine">Showing the first ${featureLimit}, with recent points and features you left out. Pick others on the map.</p>` : ''}
    <div class="panelActions">${action('groupTool', 'Pick on the map instead', 'lasso')}</div>
    <h3>Source</h3><p class="fine">${esc([p.file, p.inventory].filter(Boolean).join(' · '))}</p>
    ${p.warnings?.length ? `<p class="fine">${esc(p.warnings.join(' '))}</p>` : ''}`;
}

// Larger sites are too slow to measure on the page.
const siteWithin = (limit) =>
  p.features.filter(included).reduce((n, f) => n + (f.vertexCount || 1), 0) <= limit;
// The gaps that would split this site in two, then three. They change only with
// the included features.
const gapMemo = { key: null };
function gaps() {
  const used = p.features.filter(included);
  if (!gapMemo.key || !sameList(gapMemo.key, used))
    Object.assign(gapMemo, { key: used, wide: 0, next: 0 }, siteWithin(1500) && siteGaps(p.features, included));
  return gapMemo;
}
// Halfway between the two gaps, rounded, so the first try makes two groups.
function firstGap() {
  const { wide, next } = gaps();
  if (!wide) return p.units === 'metric' ? 150 : 500;
  const [w, n] = [wide, next].map((m) => m / unitMeters());
  const round = Math.round((w + n) / 20) * 10;
  return round > n && round < w ? round : Math.floor(w * 10) / 10;
}
function splitHint() {
  if (p.groups.length || !result || hiddenGuides.has('split')) return '';
  const { wide, next } = gaps();
  // One gap far wider than the rest, and than the buffer around both sides.
  if (!(wide > 2 * p.buffer * unitMeters() && wide >= 2 * next)) return '';
  return `<div class="note"><button type="button" class="hide" data-act="hideSplit" aria-label="Hide this suggestion">${icon('x')}</button>
    <p>The outline bridges a ${formatDistance(wide, p.units)} gap between two parts of this site.</p>
    ${btn('data-act="splitHere"', 'Split into 2 groups')}</div>`;
}
function countNote(value) {
  if (!usedCount()) return 'Include site features first.';
  if (!(value > 0)) return 'Enter a distance above 0.';
  if (!siteWithin(5000)) return 'Everything closer than this stays together.';
  const n = gapGroups(p.features, included, value * unitMeters()).length;
  return n === 1 ? 'No gap is this wide.' : n > maxGroups ? `Makes more than ${maxGroups} groups.` : `Makes ${n} groups.`;
}
function splitView() {
  const most = Math.max(2, Math.min(maxGroups, countPieces(map.includedFeatures)));
  const gap = groupGap === null ? firstGap() : +(groupGap / unitMeters()).toFixed(3);
  const tuned = edited();
  return `${backTo()}${title(p.groups.length ? 'Regroup the site' : 'Split into groups')}
    <p>Each group gets its own outline, and can have its own buffer and vertices.</p>
    ${p.groups.length ? `<p class="fine">This replaces your ${plural(p.groups.length, 'group')}${tuned ? `, including ${tuned} with ${tuned === 1 ? 'its' : 'their'} own name, style or settings` : ''}. You can undo it.</p>` : ''}
    <div class="way"><div class="groupCount"><label>Split where gaps exceed (${unitName()})<input id="groupGap" type="number" min="0" step="any" value="${gap}" aria-describedby="gapNote groupError"></label>
    <button type="button" class="outline" data-act="splitGaps">Split</button></div>
    <p class="fine" id="gapNote" role="status">${countNote(gap)}</p></div>
    <div class="way"><div class="groupCount"><label>Split into this many groups<input id="groupCount" type="number" min="2" max="${most}" step="1" value="${groupCount ?? Math.max(2, p.groups.length)}" aria-describedby="countNote groupError"></label>
    <button type="button" class="outline" data-act="autoGroup">Split</button></div>
    <p class="fine" id="countNote">Puts the closest features together.</p></div>
    <div class="fieldError" id="groupError" role="alert"></div>
    <div class="way"><button type="button" class="outline wide" data-act="groupTool">${icon('lasso')}Pick features on the map</button></div>`;
}
panel.addEventListener('input', ({ target: t }) => {
  if (t.id === 'groupGap') $('#gapNote').textContent = countNote(t.valueAsNumber);
});

function groupList() {
  return groupSets(p.groups, p.features)
    .map(({ id, name, features, vertices, buffer, hollows }) => {
      const part = result?.parts.find((r) => r.id === id);
      const own = hasOwn({ vertices, buffer, hollows });
      const facts = [
        plural(countPieces(features.filter(included)), 'feature'),
        part && area(part.areaSqMeters),
        own && (buffer !== undefined ? `${buffer} ${unitName()} buffer` : 'own settings'),
      ];
      return `<li><button type="button" data-act="group:${id}" aria-label="Edit ${esc(name)}">${sample('area', areaLook(p, id))}<span>${esc(name)}
        <small>${facts.filter(Boolean).join(' · ')}</small></span>${icon('right')}</button></li>`;
    })
    .join('');
}

// Leave unchanged parts alone, so only new results are read out.
function fill(selector, html) {
  const el = strip.querySelector(selector);
  if (el.shown === html) return;
  el.shown = html;
  el.innerHTML = html;
}
// The result stays in view under every Boundary panel. Warnings are always shown.
function drawStrip() {
  const on = page === 'map' && place === 'map' && p.features.length && (view ? !['style', 'layer'].includes(view.kind) : tab === 'boundary');
  strip.hidden = !on;
  if (!on) return;
  if (!result) {
    fill('#resultNotes', '');
    fill('#boundaryResult', state === unverified ? unverifiedNote() : `<p class="wait">${esc(state)}</p>`);
    return fill('#resultMore', '');
  }
  const v = result.verification;
  const pairs = result.overlaps.map((ids) => ids.map((id) => groupName(p, id)).join(' and '));
  const facts = [
    ['Perimeter', formatDistance(result.perimeterMeters, p.units)],
    ['Clearance', formatDistance(v.minClearance, p.units)],
    result.hollowSqMeters && ['Hollow areas left out', area(result.hollowSqMeters)],
    result.savingsPercent > 0 && ['Smaller than convex', result.savingsPercent.toFixed(1) + '%'],
    p.mode === 'concave' && result.usedConvexFallback && ['Method', 'Convex fallback'],
  ].filter(Boolean);
  const notes =
    splitHint() +
    outlineNote() +
    reachNotes() +
    (pairs.length
      ? `<p class="warning">Outlines overlap: ${esc(pairs.join('; '))}. The total counts shared land more than once. Use a smaller buffer or fewer groups to separate them.</p>`
      : '');
  fill('#resultNotes', notes.trim());
  fill(
    '#boundaryResult',
    `<p class="total"><b>${area(result.areaSqMeters)}</b><span class="verified" title="Containment verified: every included feature and its buffer is inside">${icon('check')}<span class="sr">Containment verified.</span></span>${grouped() ? `${result.parts.length} outlines · ` : ''}${v.vertexCount} vertices</p>`,
  );
  fill(
    '#resultMore',
    `${openResult ? `<dl>${facts.map(([k, x]) => `<div><dt>${k}</dt><dd>${x}</dd></div>`).join('')}</dl><p class="fine">Not a property or project limit.</p>` : ''}
    <div class="stripActions"><button type="button" class="inline" data-act="resultDetails" aria-expanded="${openResult}">${openResult ? 'Less' : 'Details'}</button>
    <button type="button" class="inline" data-act="exportArea">${icon('download')}Export review area</button></div>`,
  );
}

function drawTabs() {
  const list = sideTabs[side()],
    box = $('.tabs');
  if (box.dataset.kind !== side()) {
    box.dataset.kind = side();
    box.innerHTML = list
      .map(([id, label, glyph]) => `<button type="button" role="tab" id="tab-${id}" data-tab="${id}" aria-controls="inspector">${icon(glyph)}${label}</button>`)
      .join('');
  }
  for (const b of box.children) {
    const on = b.dataset.tab === tab;
    b.setAttribute('aria-selected', on);
    b.tabIndex = on ? 0 : -1;
  }
}
function drawInspector() {
  if (page === 'workflow') {
    strip.hidden = true;
    panel.removeAttribute('aria-labelledby');
    panel.removeAttribute('role');
    return reviews.outline();
  }
  panel.setAttribute('role', 'tabpanel');
  if (view?.kind === 'group' && !(p.groups.length && groupSets(p.groups, p.features).some((g) => g.id === view.id)))
    view = null;
  if (['group', 'filter', 'split'].includes(view?.kind) && !p.features.length) view = null;
  if (view?.kind === 'note' && !figures.hasNote(view.id)) view = null;
  if (view?.kind === 'layer' && !layers.chosen()) view = null;
  if (view?.kind === 'point' && !points.chosen()) view = view.back || null;
  if (side() === 'template' && !editor.valid()) view = null;
  // Undo can take away or move what the style panel was changing.
  if (view?.kind === 'style') {
    const name = styled(view.id)?.name;
    if (name === undefined || (view.name ??= name) !== name) view = null;
  }
  drawTabs();
  panel.setAttribute('aria-labelledby', 'tab-' + tab);
  const key = panelKey();
  if (shownPanel !== key) scrolls[shownPanel] = panel.scrollTop;
  const kind = side();
  panel.innerHTML = kind !== 'map'
    ? (kind === 'figure' ? figures : editor).panel()
    : view
    ? { group: groupView, filter: filterView, split: splitView, style: styleView, point: points.panel, layer: layers.panel }[view.kind]()
    : tab === 'layers'
      ? layersTab()
      : boundaryTab();
  // Some of a list is on. HTML has no attribute for it.
  for (const box of panel.querySelectorAll('input.mixed')) box.indeterminate = true;
  if (shownPanel !== key) {
    shownPanel = key;
    panel.scrollTop = view && kind !== 'template' ? 0 : scrolls[key] || 0;
  }
  if (kind === 'template') editor.settings();
  drawStrip();
  highlight();
}

// Mark the open group or the selected point on the map.
function pathOf(ring) {
  const spots = ring.map((c) => toCanvas(...c)).map(({ x, y }) => x.toFixed(1) + ' ' + y.toFixed(1));
  return 'M' + spots.join('L') + 'Z';
}
// Where the layer in the sidebar is cut off.
const trimEdge = () => {
  const d = layers.edge().map(pathOf).join('');
  return d && `<path class="halo cut" d="${d}"/><path class="cut" d="${d}"/>`;
};
function highlight() {
  const svg = $('#groupMark');
  const ring = page === 'map' && place === 'map' && view?.kind === 'group' && result?.parts.find((r) => r.id === view.id)?.ringWgs84;
  const marks = page === 'map' && place === 'map' ? points.mark() + trimEdge() : '';
  if (view?.kind !== 'point' || !marks) $('#pointHandle').hidden = true;
  svg.toggleAttribute('hidden', !ring && !marks);
  if (!ring) {
    if (marks) frameMarks(svg);
    svg.innerHTML = marks;
    return;
  }
  frameMarks(svg);
  const d = pathOf(ring);
  svg.innerHTML = `<path class="halo" d="${d}"/><path d="${d}"/>${marks}`;
}
function frameMarks(svg) {
  const c = $('#viewport');
  for (const [side, size] of Object.entries({ left: c.offsetLeft, top: c.offsetTop, width: c.offsetWidth, height: c.offsetHeight }))
    svg.style[side] = size + 'px';
  // The canvas draws at its own size, then scales to fit the page.
  svg.setAttribute('viewBox', `0 0 ${map.cssWidth} ${map.cssHeight}`);
}

// Row menus
function menuItems(key) {
  const [kind, n] = key.split(':'),
    i = Number(n);
  if (kind === 'places' || kind === 'figure') return figures.menu(kind);
  if (kind === 'template') return editor.menu();
  if (kind === 'more')
    return [
      { id: 'resources', label: 'Resources', on: page === 'resources' || undefined },
      { id: 'comments', label: 'Comment review (new tab)' },
      '-',
      { id: 'privacy', label: 'How project data is handled…' },
    ];
  const flag = (id, label, off) => ({ id: 'flag:' + id, label, on: p[id], off });
  if (kind === 'site')
    return [
      { id: 'zoomTo:site', label: 'Zoom to features', off: !p.features.length },
      { id: 'style:site', label: 'Color and style…' },
      { id: 'replaceSite', label: 'Replace with a newer file…', off: !p.features.some((f) => f.from) },
      '-',
      flag('names', 'Show feature labels'),
      flag('excluded', 'Show features left out'),
    ];
  if (kind === 'area')
    return [
      { id: 'zoomTo:area', label: 'Zoom to review area', off: !result },
      { id: 'style:area', label: 'Color and style…' },
      { id: 'exportArea', label: 'Export review area…', off: !result },
      '-',
      p.groups.length ? flag('groupNames', 'Show group names') : null,
      flag('labels', 'Show vertex numbers'),
      flag('ghost', 'Compare convex outline', p.mode === 'convex'),
    ].filter(Boolean);
  const last = p.layers.length - 1;
  return [
    { id: 'zoomTo:layer:' + i, label: 'Zoom to layer' },
    { id: 'style:layer:' + i, label: 'Color and style…' },
    ...(view?.kind === 'layer' ? [] : [{ id: 'filterLayer:' + i, label: 'Filter layer…' }]),
    ...layers.menu(p.layers[i]),
    { id: 'layer:' + i, label: 'Edit details…' },
    ...(p.figures.length ? [{ id: 'showIn:' + p.layers[i].id, label: 'Show in figures…' }] : []),
    { id: 'replaceLayer:' + i, label: 'Replace with a newer file…' },
    '-',
    { id: 'raise:' + i, label: 'Move up', off: i === last },
    { id: 'lower:' + i, label: 'Move down', off: i === 0 },
    '-',
    { id: 'remove:' + i, label: 'Remove layer', danger: true },
  ];
}
function drawMenu() {
  rowMenu.innerHTML = menuItems(menuFor)
    .map((m) =>
      m === '-'
        ? '<div role="separator"></div>'
        : `<button type="button" tabindex="-1" data-act="${m.id}" ${m.off ? 'disabled' : ''} ${m.on === undefined ? 'role="menuitem"' : `role="menuitemcheckbox" aria-checked="${!!m.on}"`} class="${m.danger ? 'danger' : ''}"><span class="tick">${m.on ? icon('check') : ''}</span>${esc(m.label)}</button>`,
    )
    .join('');
}
const menuButton = () => all(`[data-menu="${menuFor}"]`).find((b) => b.offsetParent);
function openMenu(button) {
  if (rowMenu.matches(':popover-open') && menuFor === button.dataset.menu) return rowMenu.hidePopover();
  menuFor = button.dataset.menu;
  drawMenu();
  rowMenu.setAttribute('aria-label', button.getAttribute('aria-label') || button.textContent.trim());
  rowMenu.showPopover();
  const at = button.getBoundingClientRect(),
    size = rowMenu.getBoundingClientRect();
  rowMenu.style.left = Math.max(8, Math.min(innerWidth - size.width - 8, at.left)) + 'px';
  rowMenu.style.top = (at.bottom + 4 + size.height > innerHeight - 8 ? at.top - size.height - 4 : at.bottom + 4) + 'px';
  rowMenu.querySelector('button:enabled')?.focus();
}
rowMenu.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') return rowMenu.hidePopover();
  const items = [...rowMenu.querySelectorAll('button:enabled')];
  const at = items.indexOf(document.activeElement);
  const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  items.at(next % items.length).focus();
});
rowMenu.addEventListener('toggle', (e) => {
  if (e.newState === 'closed' && [document.body, null].includes(document.activeElement)) menuButton()?.focus({ preventScroll: true });
});
$('.tabs').addEventListener('keydown', (e) => {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  e.preventDefault();
  const list = sideTabs[side()].map(([id]) => id),
    at = list.indexOf(tab);
  const next = { Home: list[0], End: list.at(-1) }[e.key] || list.at((at + (e.key === 'ArrowLeft' ? -1 : 1)) % list.length);
  if (next === tab) return;
  if (side() !== 'template') view = null;
  tab = next;
  inspector();
  $('#tab-' + tab).focus();
});

// Leave features out of the review area, or put them back.
const leave = (features, chosen, off) =>
  features.map((f, i) => {
    if (!chosen(i) || !!f.off === off) return f;
    const { off: _, ...rest } = f;
    return off ? { ...rest, off } : rest;
  });

// Settings of one group apply as soon as a field is left, like the site's own.
panel.addEventListener('change', ({ target: t }) => {
  if (t.dataset.point) return points.change(t);
  if (t.dataset.layer || t.dataset.kind !== undefined) return layers.change(t);
  if (t.dataset.feature !== undefined) {
    const at = Number(t.dataset.feature);
    p.features = leave(p.features, (i) => i === at, !t.checked);
    changed(t.checked ? 'include feature' : 'leave out feature');
    return compute(false);
  }
  const key = t.dataset.own;
  if (!key || view?.kind !== 'group') return;
  if (!checkOwn(t)) return;
  const { id } = view;
  let value = t.value.trim();
  if (key === 'hollows') value = value === '' ? undefined : value === 'true';
  else if (key !== 'name') {
    value = value === '' || Number(value) === p[key] ? undefined : Number(value);
    // An empty field goes back to the whole-site value.
    if (value === undefined) t.value = p[key];
  }
  t.defaultValue = t.value;
  if (value !== p.groups.find((g) => g.id === id)[key]) setOwn(id, key, value);
});
function ownProblem(t) {
  const key = t.dataset.own,
    name = t.value.trim().toLowerCase();
  if (key === 'name') {
    if (!name) return 'Enter a group name.';
    const taken = [...p.groups, ungrouped].some((g) => g.id !== view.id && g.name.toLowerCase() === name);
    return taken ? 'Another group has this name.' : '';
  }
  if (t.validity.valid) return '';
  const most = (+t.max).toLocaleString('en-US');
  return key === 'vertices' ? `Enter a whole number from 3 to ${most}.` : `Enter a buffer from 0 to ${most} ${unitName()}.`;
}
function checkOwn(t) {
  const problem = ownProblem(t);
  t.setAttribute('aria-invalid', String(!!problem));
  // The fields share one message, so another field's problem stays on screen.
  const other = panel.querySelector('[data-own][aria-invalid=true]');
  $('#ownError').textContent = problem || (other ? ownProblem(other) : '');
  return !problem;
}
function setOwn(id, key, value) {
  p.groups = p.groups.map((g) => {
    if (g.id !== id) return g;
    const { [key]: _, ...rest } = g;
    return value === undefined ? rest : { ...rest, [key]: value };
  });
  changed(key === 'name' ? 'rename group' : 'change group settings');
  // Wait for the change event to end, so Tab still reaches the next field.
  setTimeout(() => {
    const inside = panel.contains(document.activeElement);
    if (key === 'name') render();
    else compute(false, true);
    if (!inside || document.activeElement !== document.body) return;
    // Tab had reached the button that puts the site value back, which is gone.
    const fields = [...panel.querySelectorAll('[data-own]:enabled')];
    const at = fields.findIndex((f) => f.dataset.own === key);
    (fields[at + 1] || fields[at])?.focus({ preventScroll: true });
  });
}

function boundsOf(coords) {
  const [xs, ys] = [0, 1].map((k) => coords.map((c) => c[k]));
  return [xs, ys].map((v) => [v.reduce((a, b) => Math.min(a, b)), v.reduce((a, b) => Math.max(a, b))]);
}
function zoomTo(coords) {
  if (!coords.length) return;
  if (page !== 'map' || place !== 'map') showMap();
  const [[w, e], [s, n]] = boundsOf(coords);
  const pad = Math.max(e - w, n - s) ? 0 : 0.002;
  map.showBox([w - pad, s - pad, e + pad, n + pad], 0.68);
}
// Where a layer shows on the map. A trimmed layer ends at the edge of its area.
function shownCoords(l) {
  const { features, clip } = layers.drawn(l);
  if (!clip) return coordsOf(features);
  const area = boundsOf(clip.flat());
  const boxes = features.map((f) => boundsOf(coordsOf([f])).map(([a, b], k) => [Math.max(a, area[k][0]), Math.min(b, area[k][1])]));
  return boxes.filter((box) => box.every(([a, b]) => a <= b)).flatMap(([[w, e], [s, n]]) => [[w, s], [e, n]]);
}
const coordsOf = (features) => features.flatMap((f) => [...f.points, ...f.polylines.flat()]);
// One place reports what a new set of groups replaced.
function regrouped(next, label) {
  const before = p.groups.length,
    tuned = edited(),
    colored = before && p.groups.every((g) => g.style?.color);
  Object.assign(p, next);
  if (colored) p.groups = colorGroups(p.groups);
  changed(label);
  view = null;
  tab = 'boundary';
  compute();
  notify(
    before
      ? `Replaced ${plural(before, 'group')} with ${next.groups.length}.${tuned ? ` ${tuned} had ${tuned === 1 ? 'its' : 'their'} own name, style or settings.` : ''}`
      : `Split the site into ${next.groups.length} groups.`,
    true,
  );
  $('#boundaryResult')?.focus({ preventScroll: true });
}

// Which of the two outlines a large site is using.
function unverifiedNote() {
  const { ids, why } = problem;
  const which = p.groups.length ? `The outline of ${ids.map((id) => groupName(p, id)).join(', ')}` : 'The outline';
  return `<p class="warning"><b>${unverified}.</b> ${esc(which)} ${why}, so the review area is not shown, screened or exported. Try more vertices, a different buffer or the Convex hull method.</p>`;
}
function outlineNote() {
  if (result.coarse)
    return '<p class="warning">This site took too long to outline in detail, so this outline is coarse. Filter features or split the site into groups for a closer fit.</p>';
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
    input.defaultValue = input.value;
    regrouped(next, atGaps ? 'split the site at gaps' : 'group features by distance');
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
  const inside = bar.contains(document.activeElement);
  keepFocus(bar, () => {
    bar.innerHTML = `<p><strong role="status">${picked.size} picked</strong> Click features, or drag a loop around them.</p>
      <div class="actions"><button type="button" class="primary" data-act="newGroup" ${none}>New group</button>
      ${p.groups.length ? `<button type="button" class="outline" data-act="chooseGroup" ${none}>Move to…</button>` : ''}
      <button type="button" class="outline" data-act="leaveOut" ${none}>Leave out of review area</button>
      <button type="button" data-act="clearPicked" ${none}>Clear</button><button type="button" data-act="endGroups">Done</button></div>`;
  });
  // The button that was used is off again once nothing is picked.
  if (inside && !bar.contains(document.activeElement))
    bar.querySelector('[data-act=endGroups]').focus({ preventScroll: true });
}
function movePicked(id) {
  const n = picked.size;
  const colored = p.groups.length && p.groups.every((g) => g.style?.color);
  const { group, ...next } = moveToGroup(p, picked, id);
  Object.assign(p, next);
  if (colored) p.groups = colorGroups(p.groups);
  groupCount = null;
  changed(id ? 'move features to a group' : 'make a group');
  modal.close();
  compute();
  const moved = `${n} ${n === 1 ? 'feature' : 'features'}`;
  notify(
    p.groups.length ? `${id ? 'Moved' : 'Separated'} ${moved} ${id ? 'to' : 'as'} ${group.name}.` : `Every feature is in one group, so the site has one outline${
          ['vertices', 'buffer', 'hollows', 'style'].some((k) => group[k] !== undefined) ? ` with the settings of ${group.name}` : ''
        }.`,
    true,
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
function navigate(next) {
  start.hide();
  // Undo or a deletion may have taken the open figure or layout away.
  if (!placeExists(place)) setPlace('map');
  if (place !== 'map' && (page === 'map') !== (next === 'map')) {
    if (page === 'map') {
      sides[kindOf(place)] = tab;
      aside = view;
      tab = sides.map || 'layers';
      view = null;
    } else {
      sides.map = tab;
      tab = sides[kindOf(place)] || sideTabs[kindOf(place)][0][0];
      view = aside;
      aside = null;
    }
  }
  page = next;
  drawBase();
  $('main').classList.toggle('workflow', page === 'workflow');
  $('#moreMenu').classList.toggle('here', page === 'resources');
  editorShown();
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
// Name the layer features under the mouse, one to a line, and mark their layers in
// the sidebar when it lists them.
const short = (text) => (text.length > 60 ? text.slice(0, 59) + '…' : text);
const underText = (under) =>
  under.map(({ f, layer }) => `${f.name && f.name !== layer.name ? short(f.name) + ' · ' : ''}${short(layer.name)}${/layer$/i.test(layer.name) ? '' : ' layer'}`).join('\n');
function showUnder(under) {
  const at = under.map(({ layer }) => p.layers.findIndex((l) => l.id === layer.id));
  const rows = at.map((i) => {
    const id = p.layers[i]?.id;
    const control = panel.querySelector(place === 'map' ? `.layer [data-act="filterLayer:${i}"]` : `[data-show="layer:${id}"]`);
    return control?.closest('.layer,.check');
  });
  for (const row of panel.querySelectorAll('.under')) if (!rows.includes(row)) row.classList.remove('under');
  for (const row of rows) row?.classList.add('under');
}
function updateHint() {
  let msg = '';
  const under = kindOf(place) === 'template' || !$('#toast').hidden ? [] : map.hoverOver;
  showUnder(under);
  if (stageHint) msg = stageHint;
  else if (place !== 'map' && under.length) msg = underText(under);
  else if (place !== 'map') msg = map.missing && stage.job?.live && !map.saved ? 'Incomplete basemap · Zoom in or change basemap' : '';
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
  else if (points.hint()) msg = points.hint();
  else if ((map.hoverRing >= 0 || under.length) && $('#toast').hidden)
    msg = [
      underText(under),
      map.hoverRing >= 0 && (p.groups.length ? `${groupName(p, map.ringIds[map.hoverRing])} · Click for its settings` : 'Click to edit the boundary'),
    ]
      .filter(Boolean)
      .join('\n');
  else if (map.missing)
    msg = map.saved
      ? 'Outside downloaded coverage · Zoom in or add cells'
      : 'Incomplete basemap · Zoom in or change basemap';
  const center = map.toWgs84(map.cssWidth / 2, map.cssHeight / 2);
  // A redraw without a move keeps the position of the mouse.
  const at = `${center[1].toFixed(5)}°, ${center[0].toFixed(5)}°`;
  if (at !== updateHint.at) $('#coords').textContent = updateHint.at = at;
  $('#hint').hidden = !msg;
  $('#hint').textContent = msg;
}
function leftOutHtml(l, i) {
  const n = l.omitted?.length;
  return `${leftOut(l) ? `<p class="warning">${esc(leftOut(l))}</p>` : ''}
    ${n ? action('include:' + i, `Include ${n} switched-off ${n === 1 ? 'feature' : 'features'}`, 'eye') : ''}`;
}
function editLayer(i) {
  const l = p.layers[i];
  dialog(
    'Layer details',
    `${field('name', 'Layer name', l.name, 'required maxlength="65"')}
    <label>Category<select name="kind">${options(categories, l.kind)}</select></label>
    ${field('source', 'Source and date', l.source, 'required')}
    ${Object.hasOwn(services, l.service || '') ? originHtml(l.service, esc) : ''}
    ${figures.showInHtml(l)}
    <div class="leftOut" role="status">${leftOutHtml(l, i)}</div>`,
    (data) => {
      const { name, kind } = data;
      // The field joins the lines of a source with several map cells.
      const source = data.source === l.source.replace(/[\r\n]/g, '') ? l.source : data.source;
      Object.assign(l, { name, kind, source });
      figures.putIn(l, data);
      // Without a choice of its own, the color follows the category.
      if (l.color === originalColor(l)) delete l.color;
      changed('edit layer details');
      render();
    },
  );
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
// Open the panel of one layer. Beside the screening results, it stays there so that
// they can be seen to change. On a narrow screen the sidebar is under the map.
function openLayer(id) {
  const beside = page === 'screen' && matchMedia('(min-width: 781px)').matches;
  if (place !== 'map' || (page !== 'map' && !beside)) showMap();
  tab = 'layers';
  show({ kind: 'layer', id });
}
function addLayer() {
  dialog(
    'Add reference layer',
    action('reference', 'Choose local files', 'folder') +
      '<p class="fine">GeoJSON, KML, KMZ, GPX, CSV or zipped shapefile</p><hr><h3>Download public data</h3>' +
      Object.entries(services)
        .sort(([a], [b]) => (b === 'wetland') - (a === 'wetland'))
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
  const now = baseNow(),
    f = shownFigure();
  const pick = (k, label, glyph) =>
    `<button type="button" class="menu ${now === k ? 'current' : ''}" data-act="base:${k}" ${now === k ? 'aria-current="true"' : ''}>${icon(glyph)}${esc(label)}${now === k ? '<span class="now">In use</span>' : ''}</button>`;
  dialog(
    f ? `Basemap of Figure ${f.number}` : 'Basemap',
    Object.entries(p.offline)
      .map(
        ([k, set]) =>
          pick(k, `${products[k]} · ${plural(set.cells.length, 'cell')}`, 'layers') +
          action('areas:' + k, 'Manage ' + products[k] + ' cells', 'map'),
      )
      .join('') +
      (p.raster ? pick('raster', 'Local image · ' + p.raster.source, 'map') : '') +
      pick('sample', 'USGS Topo · Snoqualmie only', 'map') +
      pick('overview', 'US overview', 'globe') +
      pick('grid', 'Coordinate grid', 'map') +
      '<hr>' +
      action('areas', 'Download a basemap', 'download') +
      action('raster', 'Import a local map image', 'upload') +
      action('sources', 'Where this data comes from', 'book'),
  );
}
function areas(kind) {
  modal.close();
  const back = focused();
  let added = null,
    addedNew = false;
  const site = result?.rings || [map.includedFeatures.flatMap((f) => [...f.points, ...f.polylines.flat()])];
  areaPicker({
    project: p,
    site: site[0].length ? site : null,
    initial: kind || (p.offline[baseNow()] ? baseNow() : 'topo'),
    shownBase: baseNow,
    useBase: setBase,
    reveal(l) {
      if (shownFigure()) figures.joined([l]);
      else l.visible = true;
    },
    showing: (l) => (shownFigure() ? shownFigure().show.layers.includes(l.id) : l.visible),
    esc,
    save,
    closed: () => {
      if (document.activeElement === document.body) back?.()?.focus({ preventScroll: true });
      const l = added && p.layers.find((x) => x.id === added),
        far = l && layers.offer(l);
      if (!far) return;
      const elsewhere = addedNew && p.figures.length ? `<button type="button" data-act="showIn:${l.id}">Show in figures…</button>` : '';
      notify(far.text, false, far.button + elsewhere);
    },
    commit: (source, boxes, label = source ? 'add map cells' : 'remove map cell') => {
      const fresh = p.layers.filter((l) => !l.id);
      figures.joined(fresh);
      if (label && Object.hasOwn(services, source || '')) {
        added = p.layers.find((l) => l.service === source)?.id;
        addedNew ||= fresh.length > 0;
      }
      const lost = repairBases(p);
      if (label) changed(label);
      refresh();
      if (lost.length) notify(`${namesOf(lost)} used that basemap and now ${lost.length === 1 ? 'shows' : 'show'} the US overview.`);
      if (fresh.length && p.figures.length)
        notify(`Added ${fresh.map((l) => l.name).join(', ')}.`, false, `<button type="button" data-act="showIn:${fresh[0].id}">Show in figures…</button>`);
      if (!source) return;
      // A figure keeps its framing.
      if (place !== 'map') return;
      if (p.offline[source]) {
        if (page !== 'map') navigate('map');
        const all = p.offline[source].cells;
        if (!site[0].length || !covers(all, map.viewBounds())) {
          map.frameCells(covers(all, envelope(all)) ? all : boxes);
        }
      } else if (!site[0].length && boxes.length && page === 'map') {
        map.showBox(envelope(boxes));
      }
    },
  });
}
const canReplace = () =>
  !history.dirty || confirm('Replace the current project? Save a project file first to keep your changes.');
const gisFiles = '.geojson,.json,.kmz,.kml,.zip,.gpx,.csv';
function selectFile(role) {
  const input = $('#file');
  input.value = '';
  input.accept = role === 'raster' ? 'image/jpeg,image/png' : ['open', 'docTemplate'].includes(role) ? '.json' : gisFiles;
  input.multiple = additive.includes(role);
  input.onchange = () => {
    const files = [...input.files];
    if (files.length) additive.includes(role) ? addFiles(files, role) : importData(files[0], role);
  };
  input.click();
}
const maxLayers = 24;
const tagged = (features, from) => features.map((f) => ({ ...f, from }));
// Swap the data of a layer for a newer copy. Its name, look, notes and the figures
// that show it stay as they are.
async function replaceLayer(i) {
  const { id } = p.layers[i];
  const [file] = await app.pick(gisFiles);
  if (!file) return;
  const parsed = await readLayer(file);
  const found = referenceLayers(parsed, file.name);
  const at = p.layers.findIndex((l) => l.id === id);
  if (at < 0) return;
  const old = p.layers[at];
  const same = found.layers.find((l) => l.name.toLowerCase() === old.name.toLowerCase()) || ((parsed.parts?.length || 0) < 2 && found.layers[0]);
  if (!same)
    throw Error([`None of the shapefiles with features in this ZIP is named "${old.name}". It has ${found.layers.map((l) => l.name).join(', ') || 'none'}. Rename the layer to match one of them, or choose another file.`, ...found.warnings].join(' '));
  const kept = Object.fromEntries(
    ['id', 'name', 'kind', 'visible', 'notes', 'color', 'style', 'kindStyles', 'clear', 'filter'].filter((k) => old[k] !== undefined).map((k) => [k, old[k]]),
  );
  // Without a color of its own it keeps the one it had on the map.
  if (!old.color && old.service) kept.color = originalColor(old);
  p.layers[at] = { ...same, ...kept };
  // A file without the attribute that told kinds apart shows, and screens, everything.
  if (!keepsField(p.layers[at])) setFilter(p.layers[at], { by: undefined, off: undefined, skip: undefined });
  changed('replace layer data');
  refresh();
  const limits = found.warnings.filter((w) => !/ has no features\./.test(w));
  notify([`${old.name} now has ${plural(same.features.length, 'feature')} from ${file.name}. Check its source and date in Layer details.`, ...limits].join(' '), true, `<button type="button" data-act="layer:${at}">Layer details</button>`);
}
async function replaceSite(index) {
  const sources = [...new Set(p.features.map((f) => f.from).filter(Boolean))];
  if (sources.length > 1 && index === undefined)
    return dialog('Which file is newer?', sources.map((name, i) => action('replaceSite:' + i, name, 'upload')).join(''));
  const from = sources[index || 0];
  modal.close();
  const [file] = await app.pick(gisFiles);
  if (!file) return;
  const parsed = await readLayer(file);
  const old = p.features.filter((f) => f.from === from);
  const { features: next, unsure } = carryOver(old, tagged(parsed.features, file.name));
  const at = p.features.findIndex((f) => f.from === from),
    count = old.length;
  const rest = p.features.filter((f) => f.from !== from);
  const before = p.features.slice(0, at).filter((f) => f.from !== from).length;
  Object.assign(p, tidy({ features: [...rest.slice(0, before), ...next, ...rest.slice(before)], groups: p.groups }));
  // A file name can hold a comma, so look for the whole name between separators.
  if (from !== file.name) {
    let names = `, ${p.file}, `.replace(`, ${from}, `, () => `, ${file.name}, `);
    // Two files added under one name are both replaced.
    while (names.includes(`, ${from}, `)) names = names.replace(`, ${from}, `, ', ');
    p.file = names.slice(2, -2);
  }
  // A type the old file had, and that is off, was left out on purpose.
  const added = [...new Set(next.map((f) => f.type))].filter((t) => t !== 'overlay' && !p.types.includes(t) && !old.some((f) => f.type === t));
  p.types.push(...added);
  changed('replace site data');
  compute();
  notify(
    [`Replaced ${plural(count, 'feature')} with ${next.length} from ${file.name}.`, added.length && `It adds ${added.map((t) => ({ point: 'points', line: 'lines', polygon: 'polygons' })[t] || t).join(' and ')}, which now count toward the review area.`, unsure && (p.groups.length || p.features.some((f) => f.off)) && `${unsure} could not be matched to the old file, so check their group and filter.`, ...parsed.warnings].filter(Boolean).join(' '),
    true,
  );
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
        p.features = p.features.concat(tagged(parsed.features, file.name));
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
        const room = maxLayers - p.layers.length;
        if (room < 1) throw Error(`A project holds ${maxLayers} reference layers. Remove one first.`);
        const found = referenceLayers(parsed, file.name);
        if (found.layers.length > room)
          throw Error(
            `This ZIP has ${found.layers.length} shapefiles, but a project holds ${maxLayers} reference layers and has room for ${room} more. Remove some layers or split the ZIP.`,
          );
        for (const l of found.layers) p.layers.push(numbered(l, p.layers));
        warnings.push(...found.warnings);
      }
      added++;
    } catch (e) {
      failed.push([file.name, e.message]);
    }
  const layers = p.layers.length - before;
  if (layers) figures.joined(p.layers.slice(before));
  if (added) {
    // The edit belongs to Map, so an open figure is told that its data changed.
    if (role === 'append') showMap();
    changed(role === 'append' ? 'add project features' : layers > 1 ? `add ${layers} layers` : 'add layer');
    modal.close();
    if (role === 'append') {
      compute(true);
    } else {
      if (place === 'map') {
        tab = 'layers';
        view = null;
      }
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
    warnings.unshift(`Added ${layers} layers. Check each category and source under Edit details.`);
  if (added && role === 'append' && p.groups.length)
    warnings.push('New features share an Ungrouped outline until you move them to a group.');
  const extra =
    layers > 1 && p.figures.length
      ? `<button type="button" data-act="showIn:${p.layers.slice(before).map((l) => l.id).join('-')}">Show in figures…</button>`
      : '';
  if (warnings.length) notify(warnings.join(' '), false, extra);
}
let dropped = [];
async function dropFiles(files) {
  if (page === 'map' && (await figures.drop(files))) return;
  dropped = files;
  const [file] = files;
  if (files.length === 1 && /\.json$/i.test(file.name) && file.size < 20e6) {
    const text = await file.text();
    if (text.includes(`"${templateFormat}"`) && !savedProject(file)) return figures.openTemplateFile(file);
    if (text.includes('"review-document-template"')) return importData(file, 'docTemplate');
  }
  const picture = files.length === 1 && /\.(png|jpe?g)$/i.test(file.name);
  if (files.length === 1 && !picture && (savedProject(file) || !(p.features.length || p.layers.length)))
    return importData(file, 'site');
  dialog(
    files.length > 1 ? `Add ${files.length} files` : 'Add ' + file.name,
    picture
      ? action('use:figure', 'Make a figure from this picture', 'layout') +
          action('use:raster', 'Use as a basemap', 'layers')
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
      showMap();
      p.features.push(...added);
      showNewPoints();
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
      await decode(src);
      const extent = map.viewBounds();
      // A project holds one local image, so another figure may already show it.
      const others = p.raster ? p.figures.filter((f) => f !== shownFigure() && f.show.base === 'raster' && !f.image && mapSlot(templateOf(p, f))) : [];
      dialog(
        'Locate map image',
        '<p>Use a north-up Web Mercator image. Enter the edge coordinates in decimal degrees. Defaults match the current view.</p>' +
          (p.raster && (others.length || (shownFigure() && p.base === 'raster'))
            ? `<p class="warning">A project holds one local image. This replaces ${esc(p.raster.source)} on ${esc([shownFigure() && p.base === 'raster' && 'Map', others.length && namesOf(others).toLowerCase()].filter(Boolean).join(' and '))} too.</p>`
            : '') +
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
          p.raster = raster;
          for (const f of others) f.changed = true;
          setBase('raster');
          changed('add map image');
          render();
        },
      );
      return;
    }
    if (role === 'figure') return await figures.fromPicture(file);
    if (role === 'docTemplate') {
      const doc = readDocumentTemplate(JSON.parse(await file.text()));
      if (!confirm('Replace this draft with the template?')) return;
      startDraft(doc);
      modal.close();
      navigate('docs');
      return;
    }
    if (role === 'open' || savedProject(file)) {
      const data = readProject(JSON.parse(await file.text()));
      await decodeProject(data);
      if (canReplace()) {
        modal.close();
        loadProject(data);
        return true;
      }
      return;
    }
    const { parts, partLimits, ...parsed } = await readLayer(file);
    parsed.features = tagged(parsed.features, file.name);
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
    'Add site data',
    `<p>KMZ, KML, WGS 84 GeoJSON, GPX, CSV with latitude and longitude, or a zipped shapefile with .prj.</p>` +
      action('append', p.features.length ? 'Add features from a file' : 'Choose a file', 'upload') +
      action('coordinates', 'Enter coordinates', 'pin') +
      '<hr>' +
      (p.features.some((f) => f.from) ? action('replaceSite', 'Replace with a newer file', 'redo') : '') +
      action('site', 'Start a new project from a file', 'plus') +
      (p.figures.length
        ? `<p class="fine">A new project closes this one and its ${plural(p.figures.length, 'figure')}. For updated data, replace the file instead.</p>`
        : '') +
      action('open', 'Open saved project', 'folder') +
      '<p class="fine">For wetlands, habitat and other data to screen, use Add layer.</p>',
  );
}
function fileName(ext, name = p.name) {
  return (name.replace(/[^\w.-]+/g, '_') || 'review') + '.' + ext;
}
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
  commitView();
  recordEdit();
  const now = place === 'map' ? [map.centerX, map.centerY, map.worldPx] : p.view;
  const data = JSON.stringify({ ...withoutSpareImages(p), view: onWorld(now) });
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
<h3>Figures</h3>${p.figures.length ? `${figures.current() ? action('exportFigure', `Figure ${esc(figures.current().number)} as PDF or PNG`, 'layout') : ''}${action('exportFigures', p.figures.length > 1 ? `All ${p.figures.length} figures as PDF or PNG` : 'Figure as PDF or PNG', 'layout')}` : `<p>None yet.</p>${action('newFigure', 'New figure', 'plus')}`}
    <hr><h3>Review area</h3>${result ? `${grouped() ? `<label>Outlines to export<select id="exportGroup"><option value="">All ${result.parts.length} groups in one file</option>${result.parts.map((r, i) => `<option value="${i}">${esc(groupName(p, r.id))} only</option>`).join('')}</select></label>` : ''}${action('shape', 'PHS shapefile (.zip)', 'polygon')}${action('kml', 'Google Earth (.kml)', 'globe')}${action('geo', 'GeoJSON (.geojson)', 'download')}${action('preview', 'Preview or copy KML', 'doc')}` : `<p>${esc(state)}</p>`}
    <hr><h3>Document</h3>
    ${search?.pending ? `<p class="warning">This document uses ${search.scope}. Close Export to apply the new search distance.</p>` : ''}
    ${trackingControl(p)}
    <p class="fine">Applies to Word drafts and printed documents. Turn this off for copies that leave your team. Unanswered prompts stay marked, and layer notes are always included.</p>
    ${action('word', 'Editable Word draft (.docx)', 'doc')}${action('document', 'Print document or save as PDF', 'layout')}${action('saveDocTemplate', 'Reusable document template (.json)', 'save')}`,
  );
}
async function output(key, proceed = false) {
  const chosen = modal.open ? $('#exportGroup')?.value : '';
  // Groups can change while the export waits, so remember the group itself.
  const group = chosen ? result.parts[chosen].id : null;
  modal.close();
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
  if (!['word', 'document', 'reviewWord'].includes(key)) throw Error('This action is not available.');
  const direct = key === 'reviewWord';
  const checks = draftChecks(p, direct, reviews.outdated);
  const old = checks.length
    ? `<p>Screening has changed. This draft still includes earlier evidence. Choose a prompt to review it.</p>
      ${citationLinks(checks, esc)}${trackingControl(p)}`
    : '';
  if (!direct) return exporter.forDocument(old, key === 'word' ? 'Download draft anyway' : 'Print anyway', (made) => finishDocument(key, made));
  if (old && !proceed) {
    dialog(
      'Check citations before export',
      `${old}<div class="end"><button type="button" data-act="close">Cancel</button>
        <button type="button" class="outline" data-act="proceed:${key}">Download draft anyway</button></div>`,
    );
    return;
  }
  await finishDocument(key, {});
}
// `made` holds the picture of each figure in the document.
async function finishDocument(key, made) {
  const path = p.review.path;
  const direct = key === 'reviewWord';
  const draftProject = direct
    ? {
        ...p,
        doc: {
          ...p.doc,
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
  if (key === 'word' || direct) {
    let logo;
    const image = picture(p.images[p.doc.logo]?.src);
    if (image) {
      const c = document.createElement('canvas');
      c.width = image.naturalWidth;
      c.height = image.naturalHeight;
      c.getContext('2d').drawImage(image, 0, 0);
      logo = {
        aspect: c.width / c.height,
        bytes: Uint8Array.from(atob(c.toDataURL().split(',')[1]), (b) => b.charCodeAt(0)),
      };
    }
    download(
      wordFile(doc, made, logo),
      direct ? path + '.docx' : 'docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    if (!p.tracking) notify('Left out status, assignee and target dates.');
    return;
  }
  const print = $('#print');
  dressDocument(print);
  print.innerHTML = docHtml(doc, made);
  const style = document.createElement('style');
  style.textContent = '@page{size:letter;margin:0.75in}@page wide{size:letter landscape;margin:0.6in}';
  document.head.append(style);
  await Promise.all(all('#print img').map((img) => img.decode()));
  window.print();
  style.remove();
  print.replaceChildren();
}
// On screen a figure appears once it is drawn. For print it is ready.
function illustrationHtml(s, made) {
  if (!s.figure || !figureOf(p, s.figure)) return '<p class="fine">No figure chosen for this section.</p>';
  if (!made) return `<div data-map="${s.figure}"></div>`;
  const picture = made[s.figure];
  return picture?.url ? `<div data-map><img src="${picture.url}" alt="${esc(s.alt)}"></div>` : `<p>This figure could not be drawn. ${esc(picture?.error || '')}</p>`;
}
function placePicture(el, made, f) {
  el.innerHTML = `<img src="${made.url}" width="${made.width}" height="${made.height}" alt="${esc(`Figure ${f.number}, ${f.title}`)}">`;
}
function showPictures() {
  for (const el of work.querySelectorAll('[data-map]')) {
    const id = el.dataset.map,
      f = figureOf(p, id),
      ready = renderer.ready(id);
    if (ready) placePicture(el, ready, f);
    else {
      const [w, h] = templateOf(p, f).sheet;
      el.innerHTML = `<div class="drawing" style="aspect-ratio:${w}/${h}">Drawing…</div>`;
      renderer.render(id).then(
        (made) => el.isConnected && placePicture(el, made, f),
        (e) => el.isConnected && (el.textContent = e.message),
      );
    }
  }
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
const sectionHtml = (s, made) =>
  `<section class="${s.map && made?.[s.figure]?.ratio > 1.1 ? 'widePage' : ''}"><h2>${esc(s.heading)}</h2>${s.map ? illustrationHtml(s, made) : ''}${s.text ? `<p>${esc(s.text)}</p>` : ''}${(s.items || []).map(itemHtml).join('')}${comparisonHtml(s.tables)}</section>`;
function resultsHtml(section) {
  const [{ text, tables }] = compile(
    { ...p, doc: { ...p.doc, sections: [{ ...section, text: '' }] } },
    result,
    hits,
    near,
  ).sections;
  return `<p>${esc(text)}</p>${comparisonHtml(tables)}`;
}
function docHtml(doc, made) {
  const logo = p.images[p.doc.logo];
  return `${logo ? '<img class="docLogo" alt="Logo" src="' + esc(logo.src) + '">' : ''}<h1>${esc(doc.title)}</h1><p>${esc(doc.notice)}</p>${doc.sections.map((s) => sectionHtml(s, made)).join('')}`;
}
let preview = false;
function docStyle() {
  const open = work.querySelector('.docStyle')?.open;
  const logo = p.images[p.doc.logo];
  return `<details class="docStyle" ${open ? 'open' : ''}><summary>Font, color, logo and date</summary><div class="pair">
    <label>Font<select data-doc="font">${options(Object.fromEntries(fonts.map((f) => [f, f])), p.doc.font || 'Calibri')}</select></label>
    <label>Heading color<input type="color" data-doc="accent" value="${p.doc.accent || '#165647'}"></label>
    ${field('docDate', 'Date', p.doc.date || '', 'data-doc="date" maxlength="40"')}</div>
    ${logo ? `<div class="photo"><img src="${esc(logo.src)}" alt=""><div><span>${esc(logo.name)}</span><button type="button" class="inline" data-act="docLogo">Replace</button><button type="button" class="inline" data-act="clearDocLogo">Remove</button></div></div>` : btn('data-act="docLogo"', 'Choose logo', 'upload')}</details>`;
}
function figureSection(s, i) {
  if (!p.figures.length)
    return `<div class="noFigure"><p>This project has no figures yet.</p>${btn('data-act="newFigure"', 'New figure', 'plus')}</div>`;
  const f = figureOf(p, s.figure);
  const lost = s.figure && !f;
  return `<div class="figurePick"><label>Figure<select data-doc="figure" data-index="${i}">${f ? '' : `<option value="">${lost ? 'Removed. Choose another' : 'Choose a figure'}</option>`}${options(Object.fromEntries(p.figures.map((x) => [x.id, `Figure ${x.number} · ${x.title}`])), s.figure)}</select></label>
    ${f ? btn(`data-act="openFigure:${f.id}"`, 'Open figure', 'layout') : ''}</div>${f ? illustrationHtml(s) : ''}`;
}
// Sections that need a figure take the ones the project has, in order.
function startDraft(doc) {
  p.doc = doc;
  const free = p.figures.map((f) => f.id);
  for (const s of doc.sections) if (s.kind === 'map' && !figureOf(p, s.figure)) s.figure = free.shift() || p.figures[0]?.id;
  changed('replace draft');
  preview = false;
}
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
    `<p>${esc(doc.notice)} Use {{project}}, {{location}}, {{area}}, {{perimeter}} or {{date}} for live values.</p>
  ${docsGuide()}
  ${field('title', 'Document title', p.doc.title, 'data-doc="title"')}
  ${docStyle()}
  ${p.doc.sections
    .map(
      (s, i) => `<section class="block">
    <div class="line"><input aria-label="Heading" data-doc="heading" data-index="${i}" value="${esc(s.heading)}">
    <select aria-label="Section type" data-doc="kind" data-index="${i}">${options(kinds, s.kind)}</select>
    <button data-act="up:${i}" aria-label="Move section up" ${i ? '' : 'disabled'}>↑</button>
    <button data-act="down:${i}" aria-label="Move section down" ${i === p.doc.sections.length - 1 ? 'disabled' : ''}>↓</button>
    <button data-act="delete:${i}" aria-label="Remove section">${icon('x')}</button></div>
    ${s.kind === 'map' ? figureSection(s, i) : Object.hasOwn(paths, s.kind) ? `<p>Live worksheet · ${esc(paths[s.kind])}. Changes in Review appear in Preview and Word.</p>` : s.kind !== 'text' ? resultsHtml(s) : ''}
    <textarea data-doc="text" data-index="${i}" aria-label="Section notes" placeholder="Add notes…" rows="${s.kind === 'text' ? 4 : 2}">${esc(s.text)}</textarea>
    ${p.figures.length ? `<select class="insert" data-insert="${i}" aria-label="Insert a figure number"><option value="">Insert a figure number…</option>${options(Object.fromEntries(p.figures.map((f) => [f.id, `Figure ${f.number} · ${f.title}`])), '')}</select>` : ''}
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
function btn(attr, label, glyph, primary = false) {
  return `<button type="button" class="${primary ? 'primary' : 'outline'}" ${attr}>${glyph ? icon(glyph) : ''}${label}</button>`;
}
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
      : btn('data-act="import"', 'Add site data', 'upload', primary) +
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
        actions: btn('data-act="add"', 'Add layer', 'plus', !!result),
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
      siteStep('Figures and {{area}} fill in once the project has a site and a verified boundary.'),
      {
        done: p.figures.length > 0,
        title: 'Make a figure',
        text: 'A figure keeps its own view, layers and title, and follows changes to the project data.',
        actions: btn('data-act="newFigure"', 'New figure', 'plus'),
      },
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
        <div class="line"><h2>${layerSwatch(l)}${esc(l.name)}</h2><strong class="${count ? 'flag' : ''}">${!result ? 'Not screened' : count ? count + ' to review' : coverageWarning(l, result.rings, p.searchMeters) ? 'Check extent' : skipped(l) ? (screened(l).features.length ? 'Partly screened' : 'Not screened') : leftOut(l) ? 'Check source file' : 'No mapped match'}</strong></div>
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
        <div class="line"><button data-act="locate:${i}">${icon('map')}View on map</button><button data-act="filterLayer:${i}">Filter layer</button><button data-act="layer:${i}">Layer details</button></div>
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
  dressDocument(work);
  work.innerHTML = `<div class="inner">${html}</div>`;
  showPictures();
}
function dressDocument(target) {
  target.style.setProperty('--accent', p.doc.accent || '#165647');
  target.style.setProperty('--font', p.doc.font || 'Calibri');
}
async function act(id) {
  const [key, arg] = id.split(':');
  const i = Number(arg);
  const whole = id.includes(':') ? id.slice(key.length + 1) : undefined;
  if (figures.owns(key)) return figures.act(key, whole, id);
  if (editor.owns(key)) return editor.act(key, whole);
  if (layers.owns(key)) return layers.act(key, whole);
  switch (key) {
    case 'close':
      modal.close();
      break;
    case 'openFigure':
      modal.close();
      openPlace('figure:' + arg);
      break;
    case 'exportFigure':
      exporter.choose(figures.current()?.id);
      break;
    case 'exportFigures':
      exporter.choose();
      break;
    case 'exportAnyway':
      await exporter.anyway();
      break;
    case 'replaceLayer':
      await replaceLayer(i);
      break;
    case 'replaceSite':
      await replaceSite(arg === undefined ? undefined : i);
      break;
    case 'docLogo': {
      const [file] = await app.pick('image/png,image/jpeg');
      if (!file) break;
      p.doc.logo = await figures.addImage(file, 4);
      changed('choose document logo');
      workspace();
      break;
    }
    case 'clearDocLogo':
      delete p.doc.logo;
      changed('remove document logo');
      workspace();
      break;
    case 'resources':
      navigate('resources');
      break;
    case 'comments':
      open('./comments/', '_blank', 'noopener');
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
          field('location', 'Location', p.location, 'maxlength="100"') +
          `<label>Units<select name="units">${options({ imperial: 'Feet and acres', metric: 'Meters and hectares' }, p.units)}</select></label>`,
        ({ units, ...data }) => {
          Object.assign(p, data);
          changed('edit project details');
          if (units === p.units) return render();
          const convert = (n) => Number((n * (units === 'metric' ? METERS_PER_FOOT : 1 / METERS_PER_FOOT)).toFixed(3));
          p.buffer = convert(p.buffer);
          p.groups = p.groups.map((g) => (g.buffer === undefined ? g : { ...g, buffer: convert(g.buffer) }));
          p.units = units;
          compute(false, true);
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
    case 'docTemplate':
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
    case 'style': {
      const target = id.slice(6);
      if (view?.kind === 'style' && view.id === target) break;
      show({ kind: 'style', id: target, back: ['group', 'layer'].includes(view?.kind) ? view : null });
      break;
    }
    case 'plainStyle':
      styled(view.id).set({});
      changed('reset map style');
      render();
      if (document.activeElement === document.body) panel.querySelector('.panelTitle').focus({ preventScroll: true });
      break;
    case 'groupColors':
    case 'oneColor':
      if (view.id === 'area') p.groups = colorGroups(p.groups, key === 'oneColor');
      else {
        const { layer, kinds } = styled(view.id);
        const styles = kindStyles(layer);
        for (const { value, style } of colorKinds(kinds.map(({ value }) => ({ value, style: styles.get(value) }))))
          setKindStyle(layer, value, style);
      }
      changed(`${key === 'oneColor' ? 'use one color for all' : 'give a color to all'} ${view.id === 'area' ? 'groups' : 'kinds'}`);
      render();
      panel.querySelector('.styleLinks button')?.focus({ preventScroll: true });
      break;
    case 'layer':
      editLayer(i);
      break;
    case 'filterLayer':
      openLayer(p.layers[i].id);
      break;
    case 'remove': {
      modal.close();
      const [gone] = p.layers.splice(i, 1);
      const used = forgetLayer(p, gone.id);
      changed('remove layer');
      notify(`Removed ${gone.name}.${used.length ? ` ${namesOf(used)} showed it too.` : ''}`, true);
      refresh();
      panel.querySelector('[data-act=add]')?.focus({ preventScroll: true });
      break;
    }
    case 'raise':
    case 'lower': {
      const j = i + (key === 'raise' ? 1 : -1);
      [p.layers[i], p.layers[j]] = [p.layers[j], p.layers[i]];
      changed('reorder layers');
      refresh();
      menuFor = 'layer:' + j;
      menuButton()?.focus({ preventScroll: true });
      break;
    }
    case 'include': {
      const l = p.layers[i],
        n = l.omitted.length;
      includeOmitted(l);
      changed('include switched-off features');
      refresh();
      modal.querySelector('.leftOut').innerHTML =
        `<p>Included ${n} ${n === 1 ? 'feature' : 'features'}${l.filter ? '' : ' in the map and screening'}.</p>${leftOutHtml(l, i)}`;
      modal.querySelector('[name=name]').focus();
      break;
    }
    case 'toggle':
      if (Number.isInteger(i)) p.layers[i].visible = !p.layers[i].visible;
      else p[arg] = !p[arg];
      changed('change visible layers');
      render();
      // The style panel's Show button goes away once the item shows.
      if (view?.kind === 'style' && document.activeElement === document.body)
        panel.querySelector('.panelTitle')?.focus({ preventScroll: true });
      break;
    case 'locate':
      showMap();
      // Looking at a layer that already shows is not an edit.
      if (!p.layers[i].visible || !p.outline) changed('show layer');
      p.layers[i].visible = true;
      p.outline = true;
      render();
      map.fitToBounds();
      {
        const shown = new Set(layers.drawn(p.layers[i]).features);
        const matches = [...(hits[i] || []), ...(near[i] || []).map(({ feature }) => feature)];
        const away = matches.filter((f) => !shown.has(f)).length;
        if (away)
          notify(
            `${away} of ${matches.length} ${matches.length === 1 ? 'match is' : 'matches are'} hidden by the filter of ${p.layers[i].name}.`,
            false,
            `<button type="button" data-act="filterLayer:${i}">Filter layer</button>`,
          );
      }
      break;
    case 'boundary':
      showMap();
      tab = 'boundary';
      view = null;
      inspector();
      $('#tab-boundary').focus({ preventScroll: true });
      break;
    case 'features':
      modal.close();
      showMap();
      show({ kind: 'filter' });
      break;
    case 'includeAll':
      p.features = leave(p.features, () => true, false);
      changed('put back features');
      compute();
      panel.querySelector('.panelTitle')?.focus({ preventScroll: true });
      break;
    case 'leaveOut': {
      const n = picked.size;
      p.features = leavePicked(p.features, picked);
      changed('leave out features');
      compute();
      notify(`Left ${plural(n, 'feature')} out of the review area.`, true);
      break;
    }
    case 'back':
      goBack();
      break;
    case 'resultDetails':
      openResult = !openResult;
      keepFocus(strip, drawStrip);
      break;
    case 'exportArea':
      exportMenu();
      modal.querySelector('[data-act=shape]')?.focus();
      break;
    case 'flag':
      p[arg] = !p[arg];
      changed('change map options');
      render();
      drawMenu();
      rowMenu.querySelector(`[data-act="${id}"]`)?.focus();
      break;
    case 'zoomTo': {
      const layer = arg === 'layer' && p.layers[id.split(':')[2]];
      if (layer && !layer.visible) {
        // This is an edit to Map, so undo should lead back there.
        if (page !== 'map' || place !== 'map') showMap();
        layer.visible = true;
        changed('show layer');
        render();
      }
      zoomTo(layer ? shownCoords(layer) : arg === 'area' ? result.rings.flat() : coordsOf(p.features.filter(included)));
      break;
    }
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
      show({ kind: 'group', id: arg });
      break;
    case 'split':
      show({ kind: 'split' });
      break;
    case 'splitHere':
      groupGap = firstGap() * unitMeters();
      regrouped(splitAtGaps(p.features, included, groupGap), 'split the site at gaps');
      break;
    case 'hideSplit':
      hiddenGuides.add('split');
      drawStrip();
      $('#boundaryResult').focus({ preventScroll: true });
      break;
    case 'siteSetting': {
      setOwn(view.id, arg, undefined);
      setTimeout(() => panel.querySelector(`[data-own="${arg}"]`)?.focus({ preventScroll: true }));
      break;
    }
    case 'groupTool':
    case 'pickGroup':
      modal.close();
      if (place !== 'map') showMap();
      if (view?.kind !== 'filter') {
        tab = 'boundary';
        view = null;
      }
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
      // The panel that held this button may be gone. The map takes the keys next.
      if (document.activeElement === document.body) $('#viewport').focus({ preventScroll: true });
      break;
    case 'zoomGroup': {
      const ring = result?.parts.find((r) => r.id === arg)?.ringWgs84;
      if (!ring) throw Error('This group has no outline yet. Include its features under Filter.');
      modal.close();
      zoomTo(ring);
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
      panel.querySelector('[data-act=split]')?.focus({ preventScroll: true });
      break;
    case 'point':
      points.select(whole, true, view?.kind === 'filter' ? view : null);
      points.reveal();
      break;
    case 'leavePoint':
    case 'removePoint': {
      const { f, index } = points.chosen();
      if (key === 'removePoint') p.features = p.features.filter((_, at) => at !== index);
      else p.features = leavePicked(p.features, new Set([view.id]));
      changed(key === 'removePoint' ? 'delete point' : 'leave out features');
      notify(key === 'removePoint' ? `Deleted ${f.name}.` : `Left ${f.name || 'the point'} out of the review area.`, true);
      view = view.back || null;
      compute();
      // The button that was used is gone.
      (panelTitle() || $('#viewport')).focus({ preventScroll: true });
      break;
    }
    case 'plus':
      map.glideZoom(1.4);
      break;
    case 'minus':
      map.glideZoom(1 / 1.4);
      break;
    case 'fit':
      if (place === 'map') fitMap();
      else map.fitToBounds();
      break;
    case 'raster':
      selectFile('raster');
      break;
    case 'basemap':
      basemaps();
      break;
    case 'base':
      changed('change basemap');
      setBase(arg);
      if (place === 'map' && !p.features.length) {
        if (p.offline[arg]) map.frameCells(p.offline[arg].cells);
        else if (arg === 'overview') map.showBox(usa);
      }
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
      if (modal.open) modal.close();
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
          '<hr><p>A document template keeps your headings, text, live fields, font and color. Figures stay in this project. Remove sensitive notes before sharing.</p>' +
          action('docTemplate', 'Load template file', 'folder') +
          action('saveDocTemplate', 'Save current template', 'save') +
          '<hr>' +
          action('manageTemplates', 'Figure templates', 'layout'),
      );
      break;
    case 'draft':
      if (confirm('Replace this draft with the selected template?')) {
        startDraft(draft(arg));
        modal.close();
        workspace();
      }
      break;
    case 'review':
      preview = !preview;
      workspace();
      break;
    case 'saveDocTemplate':
      modal.close();
      download(JSON.stringify(documentTemplate(p.doc), null, 2), 'json', 'application/json', fileName('document-template.json', p.doc.title));
      notify('Saved the headings, section text and style. Figures are not included.');
      break;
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
  app.byKeyboard = !e.detail;
  if (page === 'workflow') reviews.click(b);
  if (d.page) navigate(d.page);
  else if (d.place && $('#placeTabs').contains(b)) openPlace(d.place);
  else if (d.menu) {
    // The browser has closed the menu by now when its own button was pressed.
    if (!(menuPressed && e.detail)) openMenu(b);
  }
  else if (d.tab) {
    tab = d.tab;
    // What is selected on a sheet stays selected.
    if (side() !== 'template') view = null;
    inspector();
    if (kindOf(place) === 'template') editor.boxes();
    else figures.handles();
  } else if (d.tool === 'group') act('groupTool').catch((e) => notify(e.message));
  else if (d.tool) setTool(d.tool);
  else if (d.act || b.id) {
    // Switches keep their menu open, so several can be set at once.
    if (rowMenu.contains(b) && !d.act.startsWith('flag:')) rowMenu.hidePopover();
    act(d.act || b.id).catch((e) => dialog('Action unavailable', `<p>${esc(e.message)}</p>`));
  }
  // After choosing a tool with the mouse, Space belongs to the map and not the button.
  if (e.detail && (d.tool || ['newGroup', 'moveTo', 'leaveOut', 'clearPicked'].includes(d.act?.split(':')[0])) && !modal.open)
    $('#viewport').focus({ preventScroll: true });
});
document.addEventListener('input', ({ target: t }) => {
  if (t.id === 'searchDistance') updateSearch(work, p);
  if (t.matches('input[data-setting][aria-invalid=true]')) validateBoundary(t);
  if (page === 'workflow') reviews.input(t);
  if (page === 'map') {
    figures.input(t);
    editor.input(t);
  }
  const { doc, index, note } = t.dataset;
  if (doc) {
    const section = index === undefined ? null : p.doc.sections[index];
    (section || p.doc)[doc] = t.value;
    if (doc === 'kind' && t.value === 'map' && !figureOf(p, section.figure) && p.figures.length) section.figure = p.figures[0].id;
    changed(doc === 'kind' ? 'change section type' : doc === 'figure' ? 'choose figure' : 'edit document', `doc:${doc}:${index}`);
    if (doc === 'kind' || doc === 'figure') workspace();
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
  if (page === 'map' && (inPanel(t) || t.id === 'writer')) {
    figures.change(t);
    editor.change(t);
  }
  if (t.dataset.insert !== undefined && t.value) {
    const area = work.querySelector(`textarea[data-doc=text][data-index="${t.dataset.insert}"]`);
    area.setRangeText(`Figure {{figure:${t.value}}}`, area.selectionStart, area.selectionEnd, 'end');
    t.value = '';
    area.dispatchEvent(new Event('input', { bubbles: true }));
    area.focus();
  }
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
  } else p[key] = t.value;
  const geometry = ['vertices', 'mode', 'buffer', 'hollows', 'hollowMin', 'clear'].includes(key);
  changed(
    geometry
      ? 'change boundary settings'
      : key === 'precise'
        ? 'change map options'
        : 'filter features',
  );
  settling = true;
  setTimeout(() => {
    settling = false;
    letGo();
  });
  if (key === 'precise') refresh();
  else compute(false, geometry);
});
let menuPressed = false;
document.addEventListener(
  'pointerdown',
  (e) => {
    pressing = !!e.target.closest('button,a,label,[type=checkbox]');
    menuPressed = rowMenu.matches(':popover-open') && e.target.closest('[data-menu]')?.dataset.menu === menuFor;
  },
  true,
);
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
const textField = (el) => el.matches?.('textarea,input:not([type=checkbox],[type=radio],[type=color])');
document.addEventListener('keydown', (e) => {
  const open = document.querySelector('dialog[open]');
  // Escape closes an open row menu first, and keeps the tool.
  if (e.key === 'Escape' && !open && !rowMenu.matches(':popover-open') && !figures.cancel() && !points.cancel() && !map.cancel()) {
    if (tool !== 'pan') setTool('pan');
    else if (view?.kind === 'point' && !textField(e.target)) {
      const held = document.activeElement === $('#pointHandle');
      show(view.back, !!view.back && panel.contains(e.target));
      if (held) $('#viewport').focus({ preventScroll: true });
    } else if (!textField(e.target)) figures.deselect();
  }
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
    if (el.matches('input[data-setting][type=number],input[data-own],input[data-point],input[data-layer=distance],#props :is([data-fprop],[data-prop],[data-tprop])')) {
      el.blur();
      el.focus();
      // Keep the attempted value and its inline correction on screen.
      if (el.getAttribute('aria-invalid') === 'true') return;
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
  if (files.length && !document.querySelector('dialog[open]'))
    dropFiles(files).catch((err) => dialog('Import failed', `<p>${esc(err.message)}</p>`));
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
