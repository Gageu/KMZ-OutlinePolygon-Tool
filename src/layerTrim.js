// Draw a reference layer only near the site. Downloads return every feature that
// touches a map cell in full, so one river can reach across a whole county.
//
// This is about drawing only. Screening measures the complete geometry.
import { LocalProjection } from './geo.js';
import { convexHull } from './geometry.js';
import { buildBufferedConvexHull } from './polygonOptimizer.js';
import { groupSets, outlineSettings } from './groups.js';
import { assess } from './layers.js';
import { byKind } from './layerKinds.js';
import { mark, marks } from './figures.js';

const coordsOf = (features) => features.flatMap((f) => [...f.points, ...f.polylines.flat()]);
let zones = { key: '', made: new Map() };
// The area around the site that a layer is trimmed to, as one ring for each site
// group. Each is the convex shape of the group, its buffer and its outline, made
// larger by `within` meters. Empty when there is no site to measure from.
export function trimZone(p, included, result, within) {
  if (!within || !included.length) return [];
  const key = JSON.stringify([marks(included), mark(result), p.units, p.buffer, p.groups.map((g) => ({ ...g, name: '', style: null }))]);
  if (zones.key !== key) zones = { key, made: new Map() };
  if (!zones.made.has(within)) {
    const rings = groupSets(p.groups, included)
      .filter((s) => s.features.length)
      .map(({ id, features }) => {
        const outline = result?.parts?.find((r) => r.id === id)?.ringWgs84 || [];
        const site = coordsOf(features);
        const plane = new LocalProjection(site);
        const local = (coords) => coords.map(([x, y]) => plane.toLocal(x, y));
        const reach = buildBufferedConvexHull(convexHull(local(site)), outlineSettings(p, id).bufferMeters + within);
        const around = outline.length ? buildBufferedConvexHull(convexHull(local(outline)), within) : [];
        return convexHull([...reach, ...around]).map(({ x, y }) => plane.toWgs84(x, y));
      });
    zones.made.set(within, rings);
  }
  return zones.made.get(within);
}

const reached = new WeakMap();
// The features of a layer that reach into a zone, whatever their kind.
export function inZone(l, zone) {
  const old = reached.get(l.features);
  if (old?.zone === zone) return old.near;
  const [{ hits }] = assess(zone, [l], 0);
  const near = new Set(hits);
  reached.set(l.features, { zone, near });
  return near;
}

const views = new WeakMap();
// The layer as maps draw it: without hidden kinds, and cut off at `clip`.
export function drawnLayer(l, p, included, result) {
  const zone = trimZone(p, included, result, l.filter?.within);
  const { on } = byKind(l);
  if (!zone.length) return on === l.features ? l : { ...l, features: on };
  const old = views.get(on);
  const features = old?.zone === zone ? old.features : on.filter((f) => inZone(l, zone).has(f));
  views.set(on, { zone, features });
  return { ...l, features, clip: zone };
}

const extents = new WeakMap();
// How far a layer extends beyond the site, in meters.
export function extentBeyond(l, included) {
  if (!included.length || !l.features.length) return 0;
  const key = marks(included);
  const old = extents.get(l.features);
  if (old?.key === key) return old.most;
  const site = coordsOf(included);
  const plane = new LocalProjection(site);
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const c of site) {
    const { x, y } = plane.toLocal(...c);
    [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
  }
  let most = 0;
  for (const f of l.features)
    for (const path of [f.points, ...f.polylines])
      for (const c of path) {
        const { x, y } = plane.toLocal(...c);
        most = Math.max(most, Math.hypot(Math.max(w - x, 0, x - e), Math.max(s - y, 0, y - n)));
      }
  extents.set(l.features, { key, most });
  return most;
}
