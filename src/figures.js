// Figures in a project. Each is a live view of the project's data: which part of the
// map it frames, what it shows, and the values for the fields of its template.
import { builtIns, starters } from './templates.js';
import { products } from './cells.js';
import { screened } from './layerKinds.js';

// What Map and each figure decide for themselves. Map keeps its own choices on the
// project and on each layer, and a figure keeps a list of the layers it shows.
export const switches = ['sites', 'outline', 'labels', 'names', 'groupNames', 'ghost', 'excluded'];
export const newId = (p, prefix) => prefix + (p.ids = (p.ids || 0) + 1);
// Layers are told apart by a permanent id, so a figure keeps showing the same one
// after layers are renamed, reordered or replaced.
export function identify(p) {
  const seen = new Set();
  for (const l of p.layers) {
    if (!l.id || seen.has(l.id)) l.id = newId(p, 'l');
    seen.add(l.id);
  }
  return p;
}

export const baseReady = (p, base) =>
  ['overview', 'sample', 'grid'].includes(base) ||
  (base === 'raster' ? !!p.raster : Object.hasOwn(products, base) && !!p.offline?.[base]);
export function mapShow(p) {
  return {
    base: p.base,
    ...Object.fromEntries(switches.map((k) => [k, !!p[k]])),
    layers: p.layers.filter((l) => l.visible).map((l) => l.id),
  };
}
// Everything a map needs to know about what to show, for Map or for one figure.
export function sceneOf(p, f = null) {
  const show = f ? f.show : mapShow(p);
  return { ...show, layers: p.layers.filter((l) => show.layers.includes(l.id)) };
}
export const templateOf = (p, f) => p.templates.find((t) => t.id === f.template);
export const mapSlot = (t) => t.elements.find((e) => e.type === 'map');
export const figureOf = (p, id) => p.figures.find((f) => f.id === id);
export const figureName = (f) => `Figure ${f.number}${f.title ? ' · ' + f.title : ''}`;

// A view is the center and size of the ground a figure must show, as shares of a
// Web Mercator world. It does not depend on the sheet, so a new layout or paper
// size still shows the same place.
// Dragging can carry the center off the world, which no saved view may do.
const onWorld = (v) => Math.min(1, Math.max(0, v));
export const viewOf = ({ centerX, centerY, worldPx }, w, h) => [onWorld(centerX), onWorld(centerY), w / worldPx, h / worldPx];
export function fitTo([centerX, centerY, w, h], width, height) {
  const worldPx = Math.min(256 * 2 ** 23, Math.max(256, Math.min(width / w, height / h)));
  return { centerX, centerY, worldPx };
}
export const validView = (v) =>
  Array.isArray(v) && v.length === 4 && v.every(Number.isFinite) && v[0] >= 0 && v[0] <= 1 && v[1] >= 0 && v[1] <= 1 && v[2] > 0 && v[3] > 0;
const mercX = (lon) => (lon + 180) / 360;
const mercY = (lat) => (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2;
export function viewAround(coords, pad = 1.35) {
  let [west, north, east, south] = [1, 1, 0, 0];
  for (const [lon, lat] of coords) {
    const [x, y] = [mercX(lon), mercY(lat)];
    [west, north, east, south] = [Math.min(west, x), Math.min(north, y), Math.max(east, x), Math.max(south, y)];
  }
  if (west > east) return null;
  // One point still needs some ground around it.
  const least = 2e-5;
  return [(west + east) / 2, (north + south) / 2, Math.max(least, (east - west) * pad), Math.max(least, (south - north) * pad)];
}
const world = 40075016.686;
const milesWide = (miles, y) => {
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * y)));
  return (miles * 1609.344) / (world * Math.cos(lat));
};

// Templates
export function useStarter(p, id) {
  const { note: _, ...starter } = structuredClone(starters.find((s) => s.id === id));
  const same = p.templates.find((t) => t.starter === id);
  if (same) return same;
  freeKeys(p, starter);
  const template = { ...starter, id: newId(p, 't'), starter: id };
  p.templates.push(template);
  return template;
}
export const usersOf = (p, templateId) => p.figures.filter((f) => f.template === templateId);
const month = () => new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
// A default of {{today}} becomes the date the field was first filled, so an old
// figure does not change its date when it is opened later.
function fillToday(p, f, t) {
  for (const field of t.fields) {
    if (!field.default?.includes('{{today}}')) continue;
    const values = field.scope === 'project' ? p.values : f.values;
    if (!Object.hasOwn(values, field.key)) values[field.key] = field.default.replaceAll('{{today}}', month());
  }
}

// Values
// Keys come from people and agents, so a field may be called "constructor".
export const hasOwnValue = (f, key) => !!f && Object.hasOwn(f.values, key);
const isImage = (p, value) => Object.hasOwn(p.images || {}, value);
export function valueOf(p, f, field) {
  const { key } = field;
  const picture = field.type === 'image';
  let value = field.default ?? '';
  if (hasOwnValue(f, key)) value = f.values[key];
  else if (field.scope === 'project' && Object.hasOwn(p.values, key)) {
    // Another template may share a picture under the same key.
    const theirs = !picture && isImage(p, p.values[key]) && p.templates.some((t) => t.fields.some((x) => x.key === key && x.type === 'image'));
    if (!theirs) value = p.values[key];
  }
  return picture && !isImage(p, value) ? '' : value;
}
// Whether a key already holds a picture where `type` needs text, or the reverse.
export const keyTaken = (p, key, type) =>
  p.templates.some((t) => t.fields.some((x) => x.key === key && (x.type === 'image') !== (type === 'image'))) ||
  [p, ...p.figures].some((x) => Object.hasOwn(x.values, key) && x.values[key] && isImage(p, x.values[key]) !== (type === 'image'));
// Give a template that joins the project its own keys where another one uses the
// same key for the other kind of value.
export function freeKeys(p, t) {
  for (const x of t.fields) {
    if (!keyTaken(p, x.key, x.type)) continue;
    const old = x.key;
    for (let n = 2; keyTaken(p, x.key, x.type) || t.fields.some((y) => y !== x && y.key === x.key); n++) x.key = old.slice(0, 36) + n;
    for (const e of t.elements) {
      if (e.field === old) e.field = x.key;
      if (e.text) e.text = e.text.replaceAll(`{{${old}}}`, `{{${x.key}}}`);
    }
  }
}
// Keep what people filled in when a field becomes shared, or stops being shared.
export function moveScopes(p, was, t) {
  const users = usersOf(p, t.id);
  for (const x of t.fields) {
    const old = was.fields.find((y) => y.key === x.key);
    if (!old || old.scope === x.scope || (old.type === 'image') !== (x.type === 'image')) continue;
    if (x.scope === 'figure') {
      if (Object.hasOwn(p.values, x.key)) for (const f of users) if (!hasOwnValue(f, x.key)) f.values[x.key] = p.values[x.key];
      continue;
    }
    // A value left from when this field was last shared is out of date, unless
    // another template still shares it.
    const inUse = p.values[x.key] && p.templates.some((o) => o.id !== t.id && o.fields.some((y) => y.key === x.key && y.scope === 'project'));
    if (!inUse) {
      const first = users.find((f) => hasOwnValue(f, x.key) && f.values[x.key]);
      if (first) p.values[x.key] = first.values[x.key];
    }
    for (const f of users) if (hasOwnValue(f, x.key) && (!f.values[x.key] || f.values[x.key] === p.values[x.key])) delete f.values[x.key];
  }
}
export function varsOf(p, f, t) {
  const fixed = { title: f.title, figure: f.number, project: p.name, location: p.location, today: month() };
  const expand = (s) => String(s).replace(/\{\{(\w+)\}\}/g, (raw, k) => (Object.hasOwn(fixed, k) ? fixed[k] : raw));
  const fields = t.fields.filter((x) => x.type !== 'image').map((x) => [x.key, expand(valueOf(p, f, x))]);
  return { ...Object.fromEntries(fields), ...fixed };
}
export const fill = (text, vars) =>
  text.replace(/\{\{(\w+)\}\}/g, (raw, k) => (Object.hasOwn(vars, k) ? vars[k] : raw));
export const missingFields = (p, f, t) => [
  ...(f.title.trim() ? [] : [builtIns.title]),
  ...t.fields.filter((x) => x.required && !String(valueOf(p, f, x)).trim()).map((x) => x.label),
];
// Values left over from another template. They return if the figure changes back.
export const unusedValues = (f, t) => Object.keys(f.values).filter((k) => f.values[k] && !t.fields.some((x) => x.key === k));

// Numbers
const parts = (number) => /^(.*?)(\d+)$/.exec(number);
export function nextNumber(figures) {
  const last = parts(figures.at(-1)?.number || '');
  if (!last) return figures.length ? '' + (figures.length + 1) : '1';
  let n = Number(last[2]);
  const taken = new Set(figures.map((f) => f.number));
  do n++;
  while (taken.has(last[1] + n));
  return last[1] + n;
}
// Whether the numbers run in tab order. Numbers someone set by hand are left alone.
export function inSequence(figures) {
  const list = figures.map((f) => parts(f.number));
  return list.every((m, i) => m && m[1] === list[0][1] && Number(m[2]) === Number(list[0][2]) + i);
}
function renumber(p, before) {
  if (!before) return [];
  const [, prefix, first] = before;
  const changes = [];
  p.figures.forEach((f, i) => {
    const number = prefix + (Number(first) + i);
    if (f.number === number) return;
    changes.push({ id: f.id, from: f.number, to: number });
    f.number = number;
  });
  return changes;
}
const start = (figures) => figures.length > 0 && inSequence(figures) && parts(figures[0].number);
export function moveFigure(p, id, by) {
  const from = p.figures.findIndex((f) => f.id === id),
    to = from + by;
  if (from < 0 || to < 0 || to >= p.figures.length) return [];
  const before = start(p.figures);
  p.figures.splice(to, 0, ...p.figures.splice(from, 1));
  return renumber(p, before);
}
export function removeFigure(p, id) {
  const before = start(p.figures);
  p.figures = p.figures.filter((f) => f.id !== id);
  return renumber(p, before);
}

// Figures
export function addFigure(p, templateId, { view = null, show = mapShow(p), title } = {}) {
  const t = p.templates.find((x) => x.id === templateId);
  const slot = mapSlot(t);
  const f = {
    id: newId(p, 'f'),
    template: t.id,
    number: nextNumber(p.figures),
    title: title ?? t.name,
    values: {},
    show: structuredClone(show),
    view: view && [...view],
    notes: [],
  };
  if (slot && !f.view) f.view = [0.16, 0.35, 0.03, 0.03];
  if (slot?.basemap) f.show.base = slot.basemap;
  if (slot?.startMiles && f.view) {
    const w = Math.min(1, milesWide(slot.startMiles, f.view[1]));
    f.view = [f.view[0], f.view[1], w, (w * slot.h) / slot.w];
    // At this distance site features and layers would run together.
    f.show.layers = [];
    Object.assign(f.show, { labels: false, names: false, groupNames: false, ghost: false, excluded: false });
  }
  fillToday(p, f, t);
  p.figures.push(f);
  // The first figure fills the sections that were waiting for one.
  if (p.figures.length === 1) for (const s of p.doc.sections) if (s.kind === 'map') s.figure ??= f.id;
  return f;
}
export function copyFigure(p, id) {
  const at = p.figures.findIndex((f) => f.id === id);
  const f = structuredClone(p.figures[at]);
  const before = start(p.figures);
  f.id = newId(p, 'f');
  f.number = nextNumber(p.figures);
  delete f.changed;
  f.notes.forEach((n) => (n.id = newId(p, 'n')));
  p.figures.splice(at + 1, 0, f);
  return { figure: f, changes: before ? renumber(p, before).filter((c) => c.id !== f.id) : [] };
}
export function applyTemplate(p, f, templateId, fallbackView, was = templateOf(p, f)) {
  const t = p.templates.find((x) => x.id === templateId);
  f.template = t.id;
  // The same key can name a picture in one template and text in another.
  for (const x of t.fields) {
    if (!hasOwnValue(f, x.key)) continue;
    const old = was?.fields.find((y) => y.key === x.key);
    const picture = old ? old.type === 'image' : isImage(p, f.values[x.key]);
    if (picture !== (x.type === 'image')) delete f.values[x.key];
  }
  if (mapSlot(t) && !f.view) f.view = fallbackView && [...fallbackView];
  if (mapSlot(t)) f.view ??= [0.16, 0.35, 0.03, 0.03];
  fillToday(p, f, t);
}
// Keep every map on a basemap that exists. Returns the figures that changed.
export function repairBases(p) {
  if (!baseReady(p, p.base)) p.base = 'overview';
  const lost = p.figures.filter((f) => !baseReady(p, f.show.base));
  for (const f of lost) f.show.base = 'overview';
  return lost;
}
export const showing = (p, layerId) => p.figures.filter((f) => f.show.layers.includes(layerId));
export function forgetLayer(p, layerId) {
  const used = showing(p, layerId);
  for (const f of used) f.show.layers = f.show.layers.filter((id) => id !== layerId);
  return used;
}
// "Figures 1, 2 and 4", for messages about several.
export function namesOf(figures) {
  const list = figures.map((f) => f.number);
  if (list.length < 2) return 'Figure ' + list[0];
  return `Figures ${list.slice(0, -1).join(', ')} and ${list.at(-1)}`;
}

// Spotting changed data. Features are replaced and never edited in place, so
// numbering each one is enough to tell whether a list still holds the same ones.
const stamps = new WeakMap();
let stamp = 0;
export function mark(object) {
  if (!object || typeof object !== 'object') return String(object);
  if (!stamps.has(object)) stamps.set(object, ++stamp);
  return stamps.get(object);
}
export function marks(list) {
  let n = 0;
  for (const item of list) n = (Math.imul(n, 31) + mark(item)) | 0;
  return list.length + ':' + n;
}
// The project data behind a figure, without how it looks.
export function dataBehind(p) {
  const site = marks(p.features.filter((f) => !f.off)) + JSON.stringify([p.types, p.hidden, p.foldersOff]);
  const clear = p.layers.filter((l) => l.clear).map((l) => [l.id, marks(screened(l).features)]);
  const boundary = JSON.stringify([
    site,
    clear,
    p.features.map((f) => f.group || 0),
    p.groups.map((g) => [g.id, g.vertices, g.buffer, g.hollows]),
    ...['mode', 'vertices', 'buffer', 'units', 'hollows', 'hollowMin', 'precise'].map((k) => p[k]),
  ]);
  // Only what changes the drawing counts. A trimmed layer ends at a distance from the site.
  const drawn = ({ filter: { by, off, within } = {} }) => JSON.stringify([off?.length ? [by, off] : 0, within ? [within, boundary] : 0]);
  const layers = Object.fromEntries(p.layers.map((l) => [l.id, marks(l.features) + l.name + drawn(l)]));
  return { site, boundary, layers };
}
export function dataChanged(f, before, after) {
  if (f.image || !f.view) return false;
  return (
    (f.show.sites && before.site !== after.site) ||
    (f.show.outline && before.boundary !== after.boundary) ||
    f.show.layers.some((id) => before.layers[id] !== undefined && before.layers[id] !== after.layers[id])
  );
}

export function validateFigures(p) {
  if (!Array.isArray(p.figures)) throw Error('Invalid figures.');
  const ids = new Set();
  const text = (v) => typeof v === 'string';
  const pair = (v) => Array.isArray(v) && v.length === 2 && v.every(Number.isFinite);
  for (const f of p.figures) {
    if (!f || !/^\w+$/.test(f.id || '') || ids.has(f.id) || !text(f.number) || !text(f.title)) throw Error('Invalid figure.');
    ids.add(f.id);
    const t = templateOf(p, f);
    if (!t) throw Error(`Figure ${f.number} uses a template that is not in this file.`);
    if (!f.values || typeof f.values !== 'object' || !Object.values(f.values).every(text)) throw Error('Invalid figure values.');
    const { show } = f;
    if (!show || !text(show.base) || !Array.isArray(show.layers) || !show.layers.every(text) || switches.some((k) => typeof show[k] !== 'boolean'))
      throw Error('Invalid figure layers.');
    if (f.view ? !validView(f.view) : mapSlot(t)) throw Error('Invalid figure view.');
    if (f.image !== undefined && !(text(f.image?.id) && text(f.image.source))) throw Error('Invalid figure image.');
    if (!Array.isArray(f.notes)) throw Error('Invalid figure notes.');
    for (const n of f.notes)
      if (!n || !/^\w+$/.test(n.id || '') || !text(n.text) || !text(n.on) || !pair(n.at) || !pair(n.to) || !(n.size === undefined || (n.size >= 5 && n.size <= 48)))
        throw Error('Invalid figure note.');
  }
}
