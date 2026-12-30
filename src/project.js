import { fixedCell, validateOffline } from './cells.js';
import { draft, validateDoc } from './documents.js';
import { baseReady, identify, validateFigures } from './figures.js';
import { validateImages } from './images.js';
import { validateTemplates } from './templates.js';
import { colors, validateFeature } from './layers.js';
import { validateGroups } from './groups.js';
import { validateFilter, validateKindStyles } from './layerKinds.js';
import { SQ_METERS_PER_ACRE } from './geo.js';
import { checkStyle } from './symbols.js';
import { MAX_VERTICES } from './polygonOptimizer.js';

const texts = (list) => Array.isArray(list) && list.every((v) => typeof v === 'string');
import { newReview, validateReview } from './workflows.js';

export function createProject(data = {}) {
  return identify({
    version: 2,
    review: newReview(),
    searchMeters: 0,
    name: 'Untitled project',
    location: '',
    file: 'Manual input',
    sample: false,
    base: 'overview',
    offline: {},
    buffer: 15,
    mode: 'concave',
    units: 'imperial',
    vertices: 12,
    // Leave out open land that site features enclose, from this many square meters.
    hollows: false,
    hollowMin: SQ_METERS_PER_ACRE,
    // A large site shows a quick outline. Switch to the precise one when ready.
    precise: false,
    features: [],
    // Site groups with separate outlines. Empty means one outline for the site.
    groups: [],
    groupNames: true,
    layers: [],
    types: ['point', 'line', 'polygon'],
    hidden: false,
    foldersOff: [],
    sites: true,
    outline: true,
    labels: false,
    names: false,
    // Status, assignee and target dates in Word drafts and printed documents.
    tracking: true,
    ghost: false,
    excluded: false,
    // Figures are views of this project. Their layouts, pictures and any values
    // they share are kept here too, so a project file is complete on its own.
    figures: [],
    templates: [],
    images: {},
    values: {},
    // The number behind the last id given to a layer, figure, template or note.
    ids: 0,
    doc: draft(),
    ...data,
  });
}
// A map dragged past the edge of the world would open blank, and one fitted to
// a tiny image can pass the closest zoom.
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
export const onWorld = ([x, y, size]) => [clamp(x, 0, 1), clamp(y, 0, 1), clamp(size, 256, 256 * 2 ** 23)];
export function readProject(data) {
  if (data?.version === 1)
    throw Error(
      'This project was saved by an earlier version of the app, which kept one figure per project. This version cannot open it. Start a new project and add your site and layer files again.',
    );
  if (data?.version !== 2)
    throw Error(
      data?.version > 2 ? 'This project was saved by a newer version of the app. Reload the page to update.' : 'This is not a project file.',
    );
  validateDoc(data.doc);
  validateImages(data.images);
  validateTemplates(data.templates);
  if (!data.values || typeof data.values !== 'object' || !Object.values(data.values).every((v) => typeof v === 'string'))
    throw Error('Invalid field values.');
  if (!Number.isInteger(data.ids) || data.ids < 0) throw Error('Invalid project file.');
  validateOffline(data);
  if (data.review !== undefined) validateReview(data.review);
  if (
    data.searchMeters !== undefined &&
    (!Number.isFinite(data.searchMeters) || data.searchMeters < 0 || data.searchMeters > 10000)
  )
    throw Error('Invalid search distance.');
  if (data.raster) {
    const { bounds, source, src } = data.raster;
    if (
      !Array.isArray(bounds) ||
      bounds.length !== 4 ||
      !bounds.every(Number.isFinite) ||
      bounds[0] >= bounds[2] ||
      bounds[1] >= bounds[3] ||
      bounds[0] < -180 ||
      bounds[2] > 180 ||
      bounds[1] < -85.05113 ||
      bounds[3] > 85.05113 ||
      typeof source !== 'string' ||
      !src
    )
      throw Error('Invalid local map extent.');
  }
  if (
    !Array.isArray(data.features) ||
    !Array.isArray(data.layers) ||
    !Array.isArray(data.foldersOff) ||
    !Array.isArray(data.types) ||
    ![undefined, true, false].includes(data.tracking) ||
    !['imperial', 'metric'].includes(data.units) ||
    !['convex', 'concave'].includes(data.mode) ||
    !Number.isFinite(data.buffer) ||
    data.buffer < 0 ||
    data.buffer > 40000 ||
    !Number.isInteger(data.vertices) ||
    data.vertices < 3 ||
    data.vertices > MAX_VERTICES ||
    ![undefined, true, false].includes(data.hollows) ||
    ![undefined, true, false].includes(data.precise) ||
    (data.hollowMin !== undefined && !(Number.isFinite(data.hollowMin) && data.hollowMin > 0)) ||
    ['name', 'location', 'file'].some((k) => typeof data[k] !== 'string') ||
    (data.view &&
      (!Array.isArray(data.view) ||
        data.view.length !== 3 ||
        !data.view.every(Number.isFinite) ||
        data.view[2] < 256))
  )
    throw Error('Invalid project file.');
  data.features.forEach(validateFeature);
  if (data.features.some((f) => ![undefined, true, false].includes(f.off))) throw Error('Invalid project features.');
  if (data.groups !== undefined) validateGroups(data.groups);
  checkStyle(data.siteStyle);
  checkStyle(data.areaStyle);
  const known = new Set();
  for (const l of data.layers) {
    if (typeof l.id !== 'string' || !/^\w+$/.test(l.id) || known.has(l.id)) throw Error('Invalid reference layer.');
    known.add(l.id);
    if (l.cells !== undefined && (!Array.isArray(l.cells) || !l.cells.length || !l.cells.every(fixedCell)))
      throw Error('Invalid layer cells.');
    if (l.bounds && (!Array.isArray(l.bounds) || l.bounds.length !== 4 || !l.bounds.every(Number.isFinite)))
      throw Error('Invalid layer extent.');
    if (typeof l.name !== 'string' || typeof l.source !== 'string' || !Object.hasOwn(colors, l.kind))
      throw Error('Invalid reference layer.');
    if (![undefined, true, false].includes(l.clear)) throw Error('Invalid layer settings.');
    if (l.color !== undefined && !/^#[0-9a-f]{6}$/i.test(l.color)) throw Error('Invalid layer color.');
    checkStyle(l.style, false);
    validateFilter(l.filter);
    validateKindStyles(l.kindStyles);
    l.features.forEach(validateFeature);
    if (l.limits !== undefined && !texts(l.limits)) throw Error('Invalid layer import notes.');
    if (l.omitted !== undefined) {
      if (!Array.isArray(l.omitted) || !l.omitted.length) throw Error('Invalid switched-off features.');
      l.omitted.forEach(validateFeature);
    }
  }
  validateFigures(data);
  const base = (name) => (baseReady(data, name) ? name : 'grid');
  return createProject({
    ...data,
    ...(data.view && { view: onWorld(data.view) }),
    base: base(data.base),
    figures: data.figures.map((f) => ({
      ...f,
      show: { ...f.show, base: base(f.show.base), layers: f.show.layers.filter((id) => known.has(id)) },
    })),
  });
}
// Pictures that nothing uses any more are left out of the saved file.
export function withoutSpareImages(p) {
  const used = new Set([
    p.doc.logo,
    ...p.templates.flatMap((t) => t.elements.map((e) => e.image)),
    ...p.figures.flatMap((f) => [f.image?.id, ...Object.values(f.values)]),
    ...Object.values(p.values),
  ]);
  return { ...p, images: Object.fromEntries(Object.entries(p.images).filter(([id]) => used.has(id))) };
}
// Whether the type, folder and visibility filters let a feature through.
export function matches(p, f) {
  return (p.hidden || f.visible) && p.types.includes(f.type) && !p.foldersOff.includes(f.folderId);
}
// Someone can also leave single features out of the review area.
export const selected = (p, f) => !f.off && matches(p, f);
