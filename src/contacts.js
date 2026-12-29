// Explains each overlap. The outline can reach a reference feature that no
// project feature, buffer included, comes near. Those matches still count, but
// the reader should know that only the drawn shape is touching.
import { LocalProjection } from './geo.js';
import { SpatialIndex } from './geometry.js';
import { landTest } from './hollows.js';

const isArea = (f) => f.type === 'polygon' || f.type === 'overlay';
// Sides of a path or closed ring, with a single point as a side of no length.
const sides = (path, closed) =>
  path.length === 1
    ? [[path[0], path[0]]]
    : path.slice(closed ? 0 : 1).map((b, i) => [closed ? path.at(i - 1) : path[i], b]);

// For each layer, a Map from an overlapping feature to the distance in meters
// from the nearest project feature, for overlaps beyond that feature's buffer.
// `sets` holds the features of each outline with its buffer.
export function outlineOnly(sets, hits) {
  const found = hits.map(() => new Map());
  const all = sets.flatMap((s) => s.features);
  if (!all.length || !hits.some((h) => h.length)) return found;
  const plane = new LocalProjection(all.flatMap((f) => [...f.points, ...f.polylines.flat()]));
  const local = (path) => path.map((c) => plane.toLocal(...c));
  const sites = sets.map(({ features, buffer }) => {
    const paths = features.flatMap((f) => f.polylines.map(local));
    const points = features.flatMap((f) => local(f.points));
    // Land around a hole in a site area starts at the hole's edge.
    const holes = features.filter(isArea).flatMap((f) => (f.holes || []).flat().map(local));
    return {
      // Allow for the rounding used when the outline itself is checked.
      buffer: buffer + 0.02,
      index: new SpatialIndex(
        [...paths.flatMap((path) => sides(path, false)), ...holes.flatMap((ring) => sides(ring, true))],
        points,
      ),
      land: landTest(
        features.filter(isArea).flatMap((f) => f.polylines.map((path, i) => [path, ...(f.holes?.[i] || [])].map(local))),
      ),
      starts: [...points, ...paths.map((path) => path[0])],
    };
  });

  hits.forEach((features, i) => {
    for (const f of features) {
      const area = isArea(f);
      const rings = f.polylines.map((path, j) => [path, ...((area && f.holes?.[j]) || [])].map(local));
      const points = local(f.points);
      const edges = [...points.map((p) => [p, p]), ...rings.flat().flatMap((ring) => sides(ring, area))];
      const within = area ? landTest(rings) : () => false;
      const starts = [...points, ...rings.map(([ring]) => ring[0])];
      let nearest = Infinity;
      const reached = sites.some(({ index, land, starts: own, buffer }) => {
        if (edges.some(([a, b]) => !index.isSegmentClear(a, b, buffer))) return true;
        if (starts.some(land) || own.some(within)) return true;
        nearest = Math.min(nearest, closest(index, edges, buffer));
        return false;
      });
      if (!reached) found[i].set(f, nearest);
    }
  });
  return found;
}

// Widen the search until something is found, then measure only those sides.
function closest(index, edges, from) {
  for (let reach = Math.max(from, 1) * 2; reach < 1e7; reach *= 2) {
    const near = edges.filter(([a, b]) => !index.isSegmentClear(a, b, reach));
    if (near.length) return Math.min(...near.map(([a, b]) => index.minDistToSegment(a, b)));
  }
  return Infinity;
}
