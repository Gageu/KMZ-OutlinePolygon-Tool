import { fixedCell, products, validateOffline } from './cells.js';
import { draft, validateTemplate } from './documents.js';
import { colors, validateFeature } from './layers.js';
import { validateGroups } from './groups.js';

const texts = (list) => Array.isArray(list) && list.every((v) => typeof v === 'string');
import { newReview, validateReview } from './workflows.js';

export function createProject(data = {}) {
  return {
    version: 1,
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
    figure: {
      title: 'Environmental Constraints',
      number: '1',
      date: new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' }),
      credit: '',
      format: 'tabloid',
    },
    doc: draft(),
    ...data,
  };
}
// A map dragged past the edge of the world would open blank, and one fitted to
// a tiny image can pass the closest zoom.
const clamp = (v, low, high) => Math.min(high, Math.max(low, v));
export const onWorld = ([x, y, size]) => [clamp(x, 0, 1), clamp(y, 0, 1), clamp(size, 256, 256 * 2 ** 23)];
export function readProject(data) {
  validateTemplate(data);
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
    data.version !== 1 ||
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
    data.vertices > 1000 ||
    ['name', 'location', 'file'].some((k) => typeof data[k] !== 'string') ||
    (data.view &&
      (!Array.isArray(data.view) ||
        data.view.length !== 3 ||
        !data.view.every(Number.isFinite) ||
        data.view[2] < 256))
  )
    throw Error('Invalid project file.');
  data.features.forEach(validateFeature);
  if (data.groups !== undefined) validateGroups(data.groups);
  for (const l of data.layers) {
    if (l.cells !== undefined && (!Array.isArray(l.cells) || !l.cells.length || !l.cells.every(fixedCell)))
      throw Error('Invalid layer cells.');
    if (l.bounds && (!Array.isArray(l.bounds) || l.bounds.length !== 4 || !l.bounds.every(Number.isFinite)))
      throw Error('Invalid layer extent.');
    if (typeof l.name !== 'string' || typeof l.source !== 'string' || !Object.hasOwn(colors, l.kind))
      throw Error('Invalid reference layer.');
    if (l.color !== undefined && !/^#[0-9a-f]{6}$/i.test(l.color)) throw Error('Invalid layer color.');
    l.features.forEach(validateFeature);
    if (l.limits !== undefined && !texts(l.limits)) throw Error('Invalid layer import notes.');
    if (l.omitted !== undefined) {
      if (!Array.isArray(l.omitted) || !l.omitted.length) throw Error('Invalid switched-off features.');
      l.omitted.forEach(validateFeature);
    }
  }
  return createProject({
    ...data,
    ...(data.view && { view: onWorld(data.view) }),
    base:
      ['overview', 'sample'].includes(data.base) ||
      (data.base === 'raster' && data.raster) ||
      (Object.hasOwn(products, data.base) && data.offline?.[data.base])
        ? data.base
        : 'grid',
  });
}
export function selected(p, f) {
  return (p.hidden || f.visible) && p.types.includes(f.type) && !p.foldersOff.includes(f.folderId);
}
