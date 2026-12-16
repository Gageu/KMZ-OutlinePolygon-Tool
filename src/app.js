import { MapCanvas } from './mapCanvas.js';
import { reportFrame, readImage, decodeImages } from './frames.js';
let images = {};
import { formatArea, formatDistance, LocalProjection, METERS_PER_FOOT } from './geo.js';
import { OptimizerSession } from './polygonOptimizer.js';
import { generateShapefileZip } from './shapefileWriter.js';
import { generateGeoJson, generateKml } from './kmlWriter.js';
import { SAMPLES } from './samples.js';
import { icon } from './icons.js';
import { example } from './example.js';
import { readLayer, requestLayer, services, colors, point, screen } from './layers.js';
import { createProject, readProject, selected } from './project.js';
import { renderSheet, snapshot, formats } from './figure.js';
import { resources, followup } from './resources.js';
import { compile, draft, wordFile, kinds, validateTemplate } from './documents.js';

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
all('[title]').forEach((el) => el.setAttribute('aria-label', el.title));

let p,
  result,
  hits = [],
  worker,
  page = 'map',
  tab = 'layers',
  state = '',
  tool = 'pan',
  toastTimer,
  dirty = false;
const map = new MapCanvas($('#viewport'), {
  onHoverCoords: (lat, lon) => ($('#coords').textContent = `${lat.toFixed(5)}°, ${lon.toFixed(5)}°`),
  onRender: () => updateHint(),
  onPlace: (coords) => {
    if (tool === 'point') {
      p.features.push(point(coords, `Point ${p.features.length + 1}`));
      if (!p.types.includes('point')) p.types.push('point');
      p.foldersOff = p.foldersOff.filter((f) => f !== 'Root');
      p.sites = true;
      dirty = true;
      compute();
    } else {
      map.measure.push(coords);
      map.scheduleRender();
    }
  },
});
function notify(msg) {
  clearTimeout(toastTimer);
  $('#toast').textContent = msg;
  $('#toast').hidden = false;
  toastTimer = setTimeout(() => ($('#toast').hidden = true), 5000);
}
function dialog(title, content, submit) {
  modal.innerHTML = `<form><div class="line"><h2>${esc(title)}</h2><button type="button" data-act="close" aria-label="Close">${icon('x')}</button></div>${content}
    ${submit ? '<div class="end"><button type="button" data-act="close">Cancel</button><button class="primary">Apply</button></div>' : ''}</form>`;
  modal.querySelector('form').onsubmit = (e) => {
    e.preventDefault();
    if (submit) {
      submit(Object.fromEntries(new FormData(e.target)));
      modal.close();
    }
  };
  if (!modal.open) modal.showModal();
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
    .map(([k, v]) => `<option value="${k}" ${k === value ? 'selected' : ''}>${esc(v)}</option>`)
    .join('');
const check = (id, label, value) =>
  `<label class="check"><input type="checkbox" data-setting="${id}" ${value ? 'checked' : ''}>${esc(label)}</label>`;
const bases = {
  raster: 'Local map image',
  sample: 'USGS Topo · Snoqualmie',
  grid: 'Coordinate grid',
  topo: 'USGS Topo',
  osm: 'OpenStreetMap',
};
const online = () => ['topo', 'osm'].includes(p.base);
function loadProject(data, art = {}) {
  images = art;
  p = data;
  dirty = false;
  setTool('pan');
  navigate('map');
  tab = 'layers';
  map.centerX = 0.16;
  map.centerY = 0.35;
  map.worldPx = 1600000;
  if (p.view) [map.centerX, map.centerY, map.worldPx] = p.view;
  compute(!p.view);
}
let revision = 0;
function compute(fit = false, reuse = false) {
  const requestId = ++revision;
  if (!reuse) {
    worker?.terminate();
    worker = null;
  }
  result = null;
  hits = [];
  const features = p.features.filter((f) => selected(p, f));
  map.setData({ includedFeatures: features, excludedFeatures: p.features.filter((f) => !selected(p, f)) });
  state = features.length ? 'Calculating boundary…' : 'Select or add site geometry';
  render();
  if (!features.length) return;
  if (fit) map.fitToBounds();
  const params = {
    mode: p.mode,
    targetK: p.vertices,
    bufferMeters: p.buffer * (p.units === 'metric' ? 1 : METERS_PER_FOOT),
  };
  const finish = (res, error) => {
    state = error || (res?.verification.valid ? '' : 'Boundary verification failed');
    if (!state) result = res;
    refresh();
    if (fit) map.fitToBounds();
  };
  function fallback() {
    try {
      finish(new OptimizerSession(features).compute(params));
    } catch (e) {
      finish(null, e.message);
    }
  }
  try {
    const initialize = !worker;
    worker ??= new Worker(new URL('./optimizerWorker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => {
      if (data.requestId !== revision) return;
      if (data.type === 'result' || data.type === 'error') finish(data.result, data.message);
    };
    worker.onerror = () => {
      worker.terminate();
      worker = null;
      fallback();
    };
    if (initialize) worker.postMessage({ type: 'setFeatures', features, requestId });
    worker.postMessage({ type: 'compute', requestId, ...params });
  } catch {
    fallback();
  }
}
function refresh() {
  hits = screen(result?.ringWgs84, p.layers);
  render();
}
function figure() {
  map.setOptions({
    base: p.base,
    raster: { ...p.raster, image: images.raster },
    siteColor: p.figure.frame?.siteColor || '#143f71',
    outline: p.outline,
    sites: p.sites,
    layers: p.layers,
    polygonWgs84: result?.ringWgs84,
    convexGhostWgs84: result?.convexRingWgs84,
    showConvexGhost: p.ghost,
    showVertexNumbers: p.labels,
    showExcluded: p.excluded,
    unitSystem: p.units,
  });
  $('#layout span').textContent = formats[p.figure.format][0];
  renderSheet(sheet, map, p, images);
  $('.tools').hidden = !!images.plate;
  $('#plateLabel').hidden = !images.plate;
  $('#coords').hidden = $('#projection').hidden = !!images.plate;
  if (images.plate) $('#basemap').textContent = 'Finished map · Frame settings';
}
function render() {
  $('#sample').hidden = !p.sample;
  $('#location').textContent = p.location || 'Set project location';
  $('#project span').textContent = p.name;
  $('#flags').textContent = hits.filter((a) => a.length).length || '';
  $('#network').textContent = online() ? 'Online tiles' : 'Local only';
  $('#basemap').innerHTML =
    `<div class="thumb ${p.base === 'grid' ? 'grid' : ''}"></div><div><h3>Basemap</h3>${esc(bases[p.base])}</div>${icon('down')}`;
  panel.style.setProperty('--site', p.figure.frame?.siteColor || '#143f71');
  $('#status').textContent =
    state ||
    `${formatArea(result.areaSqMeters, p.units).primary}  ·  ${result.verification.vertexCount} vertices`;
  figure();
  inspector();
  workspace();
}
function swatch(kind) {
  return `<span class="swatch ${kind}" style="--ink:${colors[kind] || 'inherit'}"></span>`;
}
function row(kind, label, visible, edit, key, count = '') {
  return `<div class="layer ${visible ? '' : 'muted'}"><button data-act="${edit}">${swatch(kind)}<span>${esc(label)}</span>${count !== '' ? `<small>${count}</small>` : ''}</button>
    <button aria-label="${visible ? 'Hide' : 'Show'} ${esc(label)}" data-act="toggle:${key}">${icon(visible ? 'eye' : 'off')}</button>
    <button aria-label="Options for ${esc(label)}" data-act="${edit}">${icon('more')}</button></div>`;
}
function inspector() {
  all('[data-tab]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.tab === tab));
  const site = map.includedFeatures;
  if (tab === 'layers') {
    panel.innerHTML = `<h3>Project layers</h3>
      ${row('outline', 'Project boundary', p.outline, 'boundary', 'outline')}
      ${row(
        'site',
        site.every((f) => f.type === 'point') ? 'Points of interest' : 'Project features',
        p.sites,
        'features',
        'sites',
        site.reduce((n, f) => n + (f.points.length || 1), 0),
      )}
      <hr><h3>Reference layers</h3>
      ${p.layers.map((l, i) => row(l.kind, l.name, l.visible, 'layer:' + i, i)).join('')}
      <button class="outline wide add" data-act="add">${icon('plus')}Add layer</button>`;
    return;
  }
  const v = result?.verification;
  panel.innerHTML = `<h3>Query polygon</h3>
    <label>Method<select data-setting="mode">${options({ concave: 'Tight fit (concave)', convex: 'Convex hull' }, p.mode)}</select></label>
    <div class="pair">${field('vertices', 'Max vertices', p.vertices, 'type="number" min="3" max="1000" data-setting="vertices"')}
    ${field('buffer', `Buffer (${p.units === 'metric' ? 'm' : 'ft'})`, p.buffer, `type="number" min="0" max="${p.units === 'metric' ? 12192 : 40000}" step="any" data-setting="buffer"`)}</div>
    <label>Units<select data-setting="units">${options({ imperial: 'Feet & acres', metric: 'Meters & hectares' }, p.units)}</select></label>
    ${
      result
        ? `<div class="stats"><strong>${icon('check')}Containment verified</strong>${p.mode === 'concave' && result.usedConvexFallback ? 'Convex fallback<br>' : ''}
    ${formatArea(result.areaSqMeters, p.units).primary} · ${v.vertexCount} vertices<br>Perimeter ${formatDistance(result.perimeterMeters, p.units)}<br>Clearance ${formatDistance(v.minClearance, p.units)}${result.savingsPercent > 0 ? '<br>' + result.savingsPercent.toFixed(1) + '% smaller than convex' : ''}</div>`
        : `<p>${esc(state)}</p>`
    }
    ${action('features', 'Filter project features', 'layers')}
    ${check('labels', 'Number vertices', p.labels)}${check('ghost', 'Compare convex outline', p.ghost)}${check('excluded', 'Show excluded features', p.excluded)}
    <button class="outline wide" data-act="shape" ${result ? '' : 'disabled'}>${icon('download')}PHS shapefile</button>`;
}
function navigate(next) {
  page = next;
  all('[data-page]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.page === page));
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
  updateHint();
}
function updateHint() {
  let msg = '';
  if (images.plate) msg = '';
  else if (tool === 'measure') {
    const pts = map.measure;
    let distance = 0;
    if (pts.length) {
      const plane = new LocalProjection(pts);
      const local = pts.map((c) => plane.toLocal(...c));
      local.slice(1).forEach((a, i) => (distance += Math.hypot(a.x - local[i].x, a.y - local[i].y)));
    }
    msg = `${formatDistance(distance, p.units)} · Click to measure · Esc to clear`;
  } else if (tool === 'point') msg = 'Click to add points · Esc to finish';
  else if (map.missing) msg = 'Incomplete basemap · Zoom in or change basemap';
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
function editLayer(i) {
  const l = p.layers[i] || { name: '', kind: 'wetland', source: '' };
  dialog(
    'Layer details',
    `${field('name', 'Layer name', l.name, 'required maxlength="65"')}
    <label>Category<select name="kind">${options({ wetland: 'Wetlands', habitat: 'Habitat', flood: 'Flood hazard', land: 'Land use', other: 'Other' }, l.kind)}</select></label>
    ${field('source', 'Source and date', l.source, 'required')}
    ${action('remove:' + i, 'Remove layer', 'x')}`,
    (data) => {
      Object.assign(l, data);
      dirty = true;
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
      '<hr><h3>Examples</h3>' +
      action('sample', 'Snoqualmie River Restoration', 'map') +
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
      dirty = true;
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
          dirty = true;
          render();
        }
      : null,
  );
}
function addLayer() {
  if (p.layers.length >= 12) throw Error('This sheet supports up to 12 reference layers.');
  dialog(
    'Add reference layer',
    action('reference', 'Local GeoJSON, KMZ or KML', 'folder') +
      (p.plate
        ? ''
        : '<hr><h3>Optional government data</h3><p>Each request sends the visible map bounds and your IP address to USFWS or USGS. The returned features stay with this project. Pan and zoom before requesting data.</p>' +
          Object.entries(services)
            .map(([key, [name]]) => action('fetch:' + key, name, 'globe'))
            .join('')),
  );
}
async function fetchLayer(key) {
  const [x, y] = map.toWgs84(0, map.cssHeight);
  const bounds = [x, y, ...map.toWgs84(map.cssWidth, 0)].map((v) => v.toFixed(6));
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30000);
  dialog('Requesting data', '<p>Checking ' + services[key][0] + '…</p>' + action('close', 'Cancel', 'x'));
  const stop = () => controller.abort();
  modal.addEventListener('close', stop);
  try {
    const l = await requestLayer(key, bounds, controller.signal);
    if (!controller.signal.aborted) {
      p.layers.push(l);
      dirty = true;
      refresh();
      modal.close();
    }
  } catch (e) {
    if (modal.open)
      dialog(
        'Layer unavailable',
        `<p>${esc(e.message)} Try a smaller view or use a local GeoJSON file.</p>${action('add', 'Back to layers')}`,
      );
  } finally {
    clearTimeout(timer);
    modal.removeEventListener('close', stop);
  }
}
const canReplace = () =>
  !dirty || confirm('Replace the current project? Save a project file first to keep your changes.');
function selectFile(role) {
  const input = $('#file');
  input.value = '';
  input.accept = ['plate', 'logo', 'background', 'inset', 'raster'].includes(role)
    ? 'image/jpeg,image/png'
    : ['open', 'template'].includes(role)
      ? '.json'
      : '.geojson,.json,.kmz,.kml';
  input.onchange = () => input.files[0] && importData(input.files[0], role);
  input.click();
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
          dirty = true;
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
      dirty = true;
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
        dirty = true;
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
    if (role === 'open' || file.name.endsWith('.review.json')) {
      const data = readProject(JSON.parse(await file.text()));
      const art = await decodeImages(data);
      if (canReplace()) {
        modal.close();
        loadProject(data, art);
      }
      return;
    }
    const parsed = await readLayer(file);
    const name = file.name.replace(/\.[^.]+$/, '').replaceAll('_', ' ');
    if (role === 'reference') {
      if (p.layers.length >= 12) throw Error('Remove a reference layer first.');
      const features = parsed.features.filter((f) => f.visible && f.type !== 'overlay');
      if (!features.length) throw Error('No visible vector geometry found.');
      p.layers.push({ name, features, visible: true, kind: 'other', source: file.name });
      dirty = true;
      tab = 'layers';
      refresh();
      editLayer(p.layers.length - 1);
      return;
    }
    if (role === 'append') {
      p.features = p.features.concat(parsed.features);
      p.file += ', ' + file.name;
      for (const f of parsed.features)
        if (f.type !== 'overlay' && !p.types.includes(f.type)) p.types.push(f.type);
      dirty = true;
      modal.close();
      navigate('map');
      compute(true);
    } else if (canReplace()) {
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
    `<p>Open KMZ, KML or WGS 84 GeoJSON. You can also drop a project file onto the map.</p>` +
      action('site', 'Start project from file', 'upload') +
      action('append', 'Add project features', 'plus') +
      action('reference', 'Add reference layer', 'layers') +
      action('template', 'Load template', 'layout') +
      action('plate', 'Place finished map image', 'map') +
      action('open', 'Open saved project', 'folder'),
  );
}
function download(data, ext, type) {
  const a = document.createElement('a');
  a.download = (p.name.replace(/[^\w.-]+/g, '_') || 'review') + '.' + ext;
  a.href = URL.createObjectURL(new Blob([data], { type }));
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}
function save() {
  download(
    JSON.stringify({ ...p, base: online() ? 'grid' : p.base, view: [map.centerX, map.centerY, map.worldPx] }),
    'review.json',
    'application/json',
  );
  dirty = false;
  if (online()) notify('Online tiles are off when reopening a saved project.');
}
function exportMenu() {
  dialog(
    'Export',
    `${p.sample ? '<p>This example contains illustrative data.</p>' : ''}
<h3>Figure</h3>${action('png', 'Download map image (.png)', 'map')}${action('print', 'Print figure or save as PDF', 'layout')}
    <hr><h3>Query boundary</h3>${result ? `${action('shape', 'PHS shapefile (.zip)', 'polygon')}${action('kml', 'Google Earth (.kml)', 'globe')}${action('geo', 'GeoJSON (.geojson)', 'download')}${action('preview', 'Preview or copy KML', 'doc')}` : `<p>${esc(state)}</p>`}
    <hr><h3>Document</h3>${action('word', 'Editable Word draft (.docx)', 'doc')}${action('document', 'Print document or save as PDF', 'layout')}${action('saveTemplate', 'Reusable template (.json)', 'save')}`,
  );
}
async function output(key) {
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
  if (['kml', 'shape', 'geo', 'preview'].includes(key)) {
    const name = (p.sample ? 'Sample - ' : '') + p.name + ' Boundary';
    const args = {
      name,
      ringWgs84: result.ringWgs84,
      description: p.file,
      stats: { ...result, bufferDisplay: formatDistance(result.effectiveBufferMeters, p.units) },
    };
    if (key === 'shape') download(generateShapefileZip(args).bytes, 'zip', 'application/zip');
    if (key === 'geo') download(generateGeoJson(args), 'geojson', 'application/geo+json');
    if (key === 'kml') download(generateKml(args), 'kml', 'application/vnd.google-earth.kml+xml');
    if (key === 'preview')
      dialog(
        'Boundary KML',
        `<textarea readonly rows="14">${esc(generateKml(args))}</textarea>${action('copy', 'Copy KML', 'doc')}`,
      );
    return;
  }
  const doc = compile(p, result, hits);
  const needsMap = ['png', 'print'].includes(key) || doc.sections.some((s) => s.map && !s.frozen);
  const image = needsMap ? snapshot(sheet, map) : null;
  const blob = () => new Promise((resolve) => image.toBlob(resolve));
  if (key === 'png') return download(await blob(), 'png', 'image/png');
  if (key === 'word') {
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
    return download(
      wordFile(doc, bytes, sheet.width / sheet.height, logo),
      'docx',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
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
function docHtml(doc) {
  return `${images.logo ? '<img class="docLogo" alt="Logo" src="' + esc(p.figure.logo) + '">' : ''}<h1>${esc(doc.title)}</h1><p>${esc(doc.notice)}</p>${doc.sections.map((s) => `<h2>${esc(s.heading)}</h2>${s.map ? illustrationHtml(s) : ''}<p>${esc(s.text)}</p>`).join('')}`;
}
let preview = false;
function docs() {
  const doc = compile(p, result, hits);
  const bar = `<div class="line"><h1>Documents</h1><div class="actions"><button class="outline" data-act="templates">Templates ${icon('down')}</button><button class="outline" data-act="review">${preview ? 'Edit' : 'Preview'}</button><button class="primary" data-act="word">${icon('download')}Word</button></div></div>`;
  if (preview) return bar + `<section class="draft">${docHtml(doc)}</section>`;
  return (
    bar +
    `<p>${esc(doc.notice)} Use {{project}}, {{location}}, {{area}}, {{perimeter}}, {{date}} or {{figure}} for live values.</p>
  ${field('title', 'Document title', p.doc.title, 'data-doc="title"')}
  ${p.doc.sections
    .map(
      (s, i) => `<section class="block">
    <div class="line"><input aria-label="Heading" data-doc="heading" data-index="${i}" value="${esc(s.heading)}">
    <select aria-label="Section type" data-doc="kind" data-index="${i}">${options(kinds, s.kind)}</select>
    <button data-act="up:${i}" aria-label="Move section up" ${i ? '' : 'disabled'}>↑</button>
    <button data-act="down:${i}" aria-label="Move section down" ${i === p.doc.sections.length - 1 ? 'disabled' : ''}>↓</button>
    <button data-act="delete:${i}" aria-label="Remove section">${icon('x')}</button></div>
    ${s.kind === 'map' ? illustrationHtml(s) + action('freeze:' + i, s.frozen ? 'Frozen figure · Reconnect to live map' : 'Live map · Freeze this figure', 'map') : s.kind !== 'text' ? `<p>${esc(compile({ ...p, doc: { ...p.doc, sections: [{ ...s, text: '' }] } }, result, hits).sections[0].text)}</p>` : ''}
    <textarea data-doc="text" data-index="${i}" aria-label="Section notes" placeholder="Add notes…" rows="${s.kind === 'text' ? 4 : 2}">${esc(s.text)}</textarea>
  </section>`,
    )
    .join('')}
  <button class="outline" data-act="section">${icon('plus')}Add section</button>`
  );
}
function screening() {
  return `<div class="line"><h1>Screening</h1><button class="outline" data-act="add">${icon('plus')}Add layer</button></div>
  <p>${p.sample ? 'Sample project with illustrative layers. ' : ''}All reference layers are checked against the query boundary, including hidden layers. A match calls for review. No match cannot establish absence.</p>
  ${
    !result
      ? `<p>${esc(state)}</p>`
      : !p.layers.length
        ? '<p>Add a reference layer to check for overlap.</p>'
        : p.layers
            .map(
              (l, i) => `<section class="block">
  <div class="line"><h2>${swatch(l.kind)}${esc(l.name)}</h2><strong class="${hits[i].length ? 'flag' : ''}">${hits[i].length ? 'Review · ' + hits[i].length + ' matched' : 'No mapped overlap'}</strong></div>
  <p>${esc(l.source)} · ${l.features.length} features</p>
  ${
    hits[i].length
      ? `<p>${esc(
          hits[i]
            .slice(0, 15)
            .map((f) => f.name)
            .join(', '),
        )}${hits[i].length > 15 ? '…' : ''}</p>`
      : ''
  }
  <p>${followup[l.kind]}</p>
  <label>Review notes<textarea data-note="${i}" rows="2" placeholder="Record source checks, dates and follow-up…">${esc(l.notes)}</textarea></label>
  <button data-act="locate:${i}">${icon('map')}View on map</button></section>`,
            )
            .join('')
  }
  <h2>Washington habitat review</h2><p>Check the boundary and export a shapefile for <a target="_blank" rel="noreferrer" href="https://geodataservices.wdfw.wa.gov/hp/phs/">WDFW PHS on the Web</a>. Review the report separately.</p>
  <button data-act="shape" class="outline" ${result ? '' : 'disabled'}>${icon('download')}PHS shapefile</button>`;
}
function workspace() {
  if (page === 'map') return;
  const html =
    page === 'screen'
      ? screening()
      : page === 'docs'
        ? docs()
        : `<h1>Resources</h1><p>Government references for planning a review. Links open external sites without project parameters.</p>${Object.entries(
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
          dirty = true;
          render();
        },
      );
      break;
    case 'new':
    case 'sample':
      if (canReplace()) {
        modal.close();
        loadProject(createProject(key === 'sample' ? { ...example(), mode: 'convex', vertices: 9 } : {}));
      }
      break;
    case 'example':
      await importData(new File([SAMPLES[i].kmlText], SAMPLES[i].fileName), 'site');
      break;
    case 'privacy':
      dialog(
        'Local processing',
        `<p>Project files, calculations and drafts stay in this tab until you save a file. Save before closing. There is no account, analytics or automatic backup.</p><p>${online() ? 'Online tiles are active. The map provider receives tile coordinates and your IP address.' : 'No online basemap is active.'} Government requests and external links use the network only when selected.</p>`,
      );
      break;
    case 'import':
      importMenu();
      break;
    case 'site':
    case 'open':
    case 'append':
    case 'reference':
    case 'template':
      selectFile(key);
      break;
    case 'add':
      addLayer();
      break;
    case 'fetch':
      await fetchLayer(arg);
      break;
    case 'layer':
      editLayer(i);
      break;
    case 'remove':
      if (confirm('Remove this layer and its notes?')) {
        modal.close();
        p.layers.splice(i, 1);
        dirty = true;
        refresh();
      }
      break;
    case 'toggle':
      if (Number.isInteger(i)) p.layers[i].visible = !p.layers[i].visible;
      else p[arg] = !p[arg];
      dirty = true;
      render();
      break;
    case 'locate':
      if (p.plate) throw Error('Remove the finished map in Frame settings to return to the interactive map.');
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
          f.name = d.name;
          f.points = [[Number(d.lon), Number(d.lat)]];
          dirty = true;
          compute();
        },
      );
      break;
    }
    case 'removePoint':
      p.features.splice(i, 1);
      dirty = true;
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
      dirty = true;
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
      dirty = true;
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
      dirty = true;
      render();
      map.fitToBounds();
      break;
    case 'report':
      p.figure.frame = structuredClone(reportFrame);
      if (images.background) p.figure.frame.elements.unshift({ type: 'background', rect: [0, 0, 100, 96] });
      modal.close();
      dirty = true;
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
      dirty = true;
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
    case 'saveTopo': {
      const raster = map.saveTopo();
      const art = await decodeImages({ figure: {}, raster });
      images.raster = art.raster;
      p.raster = raster;
      p.base = 'raster';
      dirty = true;
      modal.close();
      render();
      notify('Topo view captured. Save the project to keep it offline.');
      break;
    }
    case 'basemap':
      if (p.plate) {
        frameMenu();
        break;
      }
      dialog(
        'Basemap',
        `<h3>Offline</h3>${action('base:grid', 'Coordinate grid', 'map')}${action('base:sample', 'USGS Topo · Snoqualmie area only', 'map')}
      ${p.raster ? action('base:raster', 'Local image · ' + p.raster.source, 'map') : ''}
      ${action('raster', 'Import a local map image', 'upload')}
      ${p.base === 'topo' ? action('saveTopo', 'Keep this topo view offline', 'save') : ''}
      <hr><h3>Online tiles</h3><p>Choosing an online map shares your IP and the areas you view with the provider. Your project file stays local. Switch to an offline map to stop requests.</p>
      ${action('base:topo', 'Connect to USGS Topo', 'globe')}${action('base:osm', 'Connect to OpenStreetMap', 'globe')}`,
      );
      break;
    case 'base':
      p.base = arg;
      modal.close();
      render();
      break;
    case 'save':
      save();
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
        dirty = true;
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
        section.frozen = snapshot(sheet, map).toDataURL();
        section.ratio = sheet.width / sheet.height;
      }
      dirty = true;
      workspace();
      break;
    }
    case 'section':
      p.doc.sections.push({ kind: 'text', text: '', heading: 'New section' });
      dirty = true;
      workspace();
      work.scrollTop = work.scrollHeight;
      break;
    case 'delete':
      if (confirm('Remove this section?')) {
        p.doc.sections.splice(i, 1);
        dirty = true;
        workspace();
      }
      break;
    case 'up':
    case 'down': {
      const sections = p.doc.sections,
        j = i + (key === 'up' ? -1 : 1);
      [sections[i], sections[j]] = [sections[j], sections[i]];
      dirty = true;
      workspace();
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
  if (d.page) navigate(d.page);
  else if (d.tab) {
    tab = d.tab;
    inspector();
  } else if (d.tool) setTool(d.tool);
  else if (d.act || b.id)
    act(d.act || b.id).catch((e) => dialog('Action unavailable', `<p>${esc(e.message)}</p>`));
});
document.addEventListener('input', ({ target: t }) => {
  const { doc, index, note } = t.dataset;
  if (doc) {
    (doc === 'title' ? p.doc : p.doc.sections[index])[doc] = t.value;
    dirty = true;
    if (doc === 'kind') workspace();
  }
  if (note !== undefined) {
    p.layers[note].notes = t.value;
    dirty = true;
  }
});
document.addEventListener('change', ({ target: t }) => {
  if (!t.dataset.setting) return;
  const [key, arg] = t.dataset.setting.split(':');
  if (key === 'folder' || key === 'type') {
    const type = key === 'type';
    const list = type ? p.types : p.foldersOff;
    const item = type ? arg : [...new Set(p.features.map((f) => f.folderId))][Number(arg)];
    if (t.checked === type) list.push(item);
    else list.splice(list.indexOf(item), 1);
  } else if (t.type === 'checkbox') p[key] = t.checked;
  else if (t.type === 'number') {
    if (!t.value || !t.validity.valid) {
      notify('Enter a number within the allowed range.');
      t.value = p[key];
      return;
    }
    p[key] = Number(t.value);
  } else {
    if (key === 'units')
      p.buffer = Number(
        (p.buffer * (t.value === 'metric' ? METERS_PER_FOOT : 1 / METERS_PER_FOOT)).toFixed(3),
      );
    p[key] = t.value;
  }
  dirty = true;
  if (['ghost', 'labels', 'excluded'].includes(key)) render();
  else compute(false, ['vertices', 'mode', 'buffer', 'units'].includes(key));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !modal.open) setTool('pan');
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  e.preventDefault();
  const file = e.dataTransfer.files[0];
  if (file && !modal.open) importData(file, 'site');
});
window.addEventListener('beforeunload', (e) => {
  if (dirty) {
    e.preventDefault();
    e.returnValue = true;
  }
});
loadProject(createProject({ ...example(), mode: 'convex', vertices: 9 }));
