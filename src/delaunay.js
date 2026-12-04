/**
 * Fast, zero-dependency pure-JS 2D Sweep-Hull Delaunay Triangulation
 * (Delaunator algorithm over flat Float64Array [x0, y0, x1, y1, ...]).
 * Returns CCW triangles, symmetric halfedges (-1 on convex hull), and CCW hull indices.
 */

const EPSILON = Math.pow(2, -52);
const EDGE_STACK = new Uint32Array(512);

function orient2dFast(ax, ay, bx, by, cx, cy) {
  return (ay - cy) * (bx - cx) - (ax - cx) * (by - cy);
}

function circumradiusSq(ax, ay, bx, by, cx, cy) {
  const dx = bx - ax;
  const dy = by - ay;
  const ex = cx - ax;
  const ey = cy - ay;
  const bl = dx * dx + dy * dy;
  const cl = ex * ex + ey * ey;
  const d = 0.5 / (dx * ey - dy * ex);
  const x = (ey * bl - dy * cl) * d;
  const y = (dx * cl - ex * bl) * d;
  return x * x + y * y;
}

function circumcenter(ax, ay, bx, by, cx, cy) {
  const dx = bx - ax;
  const dy = by - ay;
  const ex = cx - ax;
  const ey = cy - ay;
  const bl = dx * dx + dy * dy;
  const cl = ex * ex + ey * ey;
  const d = 0.5 / (dx * ey - dy * ex);
  return {
    x: ax + (ey * bl - dy * cl) * d,
    y: ay + (dx * cl - ex * bl) * d,
  };
}

function inCircle(ax, ay, bx, by, cx, cy, px, py) {
  const dx = ax - px;
  const dy = ay - py;
  const ex = bx - px;
  const ey = by - py;
  const fx = cx - px;
  const fy = cy - py;

  const ap = dx * dx + dy * dy;
  const bp = ex * ex + ey * ey;
  const cp = fx * fx + fy * fy;

  return (
    dx * (ey * cp - bp * fy) -
      dy * (ex * cp - bp * fx) +
      ap * (ex * fy - ey * fx) <
    0
  );
}

function pseudoAngle(dx, dy) {
  const p = dx / (Math.abs(dx) + Math.abs(dy));
  return (dy > 0 ? 3 - p : 1 + p) / 4;
}

function swap(arr, i, j) {
  const tmp = arr[i];
  arr[i] = arr[j];
  arr[j] = tmp;
}

function quicksort(ids, dists, left, right) {
  if (right - left <= 20) {
    for (let i = left + 1; i <= right; i++) {
      const temp = ids[i];
      const tempDist = dists[temp];
      let j = i - 1;
      while (j >= left && dists[ids[j]] > tempDist) {
        ids[j + 1] = ids[j];
        j--;
      }
      ids[j + 1] = temp;
    }
    return;
  }

  const median = (left + right) >> 1;
  let i = left + 1;
  let j = right;
  swap(ids, median, i);
  if (dists[ids[left]] > dists[ids[right]]) swap(ids, left, right);
  if (dists[ids[i]] > dists[ids[right]]) swap(ids, i, right);
  if (dists[ids[left]] > dists[ids[i]]) swap(ids, left, i);

  const temp = ids[i];
  const tempDist = dists[temp];
  while (true) {
    do {
      i++;
    } while (dists[ids[i]] < tempDist);
    do {
      j--;
    } while (dists[ids[j]] > tempDist);
    if (j < i) break;
    swap(ids, i, j);
  }
  ids[left + 1] = ids[j];
  ids[j] = temp;

  if (right - i + 1 >= j - left) {
    quicksort(ids, dists, i, right);
    quicksort(ids, dists, left, j - 1);
  } else {
    quicksort(ids, dists, left, j - 1);
    quicksort(ids, dists, i, right);
  }
}

/**
 * Triangulate a flat Float64Array [x0, y0, x1, y1, ...] of 2D points.
 * @param {Float64Array} coords
 * @returns {{ triangles: Uint32Array, halfedges: Int32Array, hull: Uint32Array }}
 */
export function triangulate(coords) {
  const n = coords.length >> 1;
  if (n < 3) {
    return {
      triangles: new Uint32Array(0),
      halfedges: new Int32Array(0),
      hull: new Uint32Array(0),
    };
  }

  const maxTriangles = Math.max(2 * n - 5, 0);
  const triangles = new Uint32Array(maxTriangles * 3);
  const halfedges = new Int32Array(maxTriangles * 3);

  const hashSize = Math.ceil(Math.sqrt(n));
  const hullPrev = new Uint32Array(n);
  const hullNext = new Uint32Array(n);
  const hullTri = new Uint32Array(n);
  const hullHash = new Int32Array(hashSize).fill(-1);
  const ids = new Uint32Array(n);
  const dists = new Float64Array(n);

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < n; i++) {
    const x = coords[2 * i];
    const y = coords[2 * i + 1];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    ids[i] = i;
  }

  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;

  let i0 = 0;
  let i1 = 0;
  let i2 = 0;

  // Pick seed point i0 closest to center
  let minDist = Infinity;
  for (let i = 0; i < n; i++) {
    const dx = cx - coords[2 * i];
    const dy = cy - coords[2 * i + 1];
    const d = dx * dx + dy * dy;
    if (d < minDist) {
      i0 = i;
      minDist = d;
    }
  }
  const i0x = coords[2 * i0];
  const i0y = coords[2 * i0 + 1];

  // Pick i1 closest to i0
  minDist = Infinity;
  for (let i = 0; i < n; i++) {
    if (i === i0) continue;
    const dx = i0x - coords[2 * i];
    const dy = i0y - coords[2 * i + 1];
    const d = dx * dx + dy * dy;
    if (d < minDist && d > 0) {
      i1 = i;
      minDist = d;
    }
  }
  let i1x = coords[2 * i1];
  let i1y = coords[2 * i1 + 1];

  // Pick i2 forming smallest circumcircle with (i0, i1)
  let minRadius = Infinity;
  for (let i = 0; i < n; i++) {
    if (i === i0 || i === i1) continue;
    const r = circumradiusSq(i0x, i0y, i1x, i1y, coords[2 * i], coords[2 * i + 1]);
    if (r < minRadius) {
      i2 = i;
      minRadius = r;
    }
  }

  if (minRadius === Infinity) {
    // All points collinear or coincident
    return {
      triangles: new Uint32Array(0),
      halfedges: new Int32Array(0),
      hull: new Uint32Array(0),
    };
  }

  let i2x = coords[2 * i2];
  let i2y = coords[2 * i2 + 1];

  // Orient seed triangle CCW in standard Cartesian coordinates (positive signed area)
  // Note: orient2dFast(ax, ay, bx, by, cx, cy) = (ay - cy)*(bx - cx) - (ax - cx)*(by - cy)
  // For (0,0), (1,0), (0,1): (-1)*(1) - (0)*(-1) = -1 < 0.
  // Swap i1 and i2 when orient2dFast > 0 so cross((i0), (i1), (i2)) > 0!
  if (orient2dFast(i0x, i0y, i1x, i1y, i2x, i2y) > 0) {
    const tmp = i1;
    i1 = i2;
    i2 = tmp;
    const tx = i1x;
    const ty = i1y;
    i1x = i2x;
    i1y = i2y;
    i2x = tx;
    i2y = ty;
  }

  const center = circumcenter(i0x, i0y, i1x, i1y, i2x, i2y);
  const centerX = center.x;
  const centerY = center.y;

  for (let i = 0; i < n; i++) {
    const dx = coords[2 * i] - centerX;
    const dy = coords[2 * i + 1] - centerY;
    dists[i] = dx * dx + dy * dy;
  }

  quicksort(ids, dists, 0, n - 1);

  const hashKey = (x, y) =>
    Math.floor(pseudoAngle(x - centerX, y - centerY) * hashSize) % hashSize;

  let hullStart = i0;
  hullNext[i0] = hullPrev[i2] = i1;
  hullNext[i1] = hullPrev[i0] = i2;
  hullNext[i2] = hullPrev[i1] = i0;

  hullTri[i0] = 0;
  hullTri[i1] = 1;
  hullTri[i2] = 2;

  hullHash[hashKey(i0x, i0y)] = i0;
  hullHash[hashKey(i1x, i1y)] = i1;
  hullHash[hashKey(i2x, i2y)] = i2;

  let trianglesLen = 0;

  const link = (a, b) => {
    halfedges[a] = b;
    if (b !== -1) halfedges[b] = a;
  };

  const addTriangle = (a, b, c, ha, hb, hc) => {
    const t = trianglesLen;
    triangles[t] = a;
    triangles[t + 1] = b;
    triangles[t + 2] = c;
    link(t, ha);
    link(t + 1, hb);
    link(t + 2, hc);
    trianglesLen += 3;
    return t;
  };

  const legalize = (a) => {
    let i = 0;
    let ar = 0;
    while (true) {
      const b = halfedges[a];
      const a0 = a - (a % 3);
      ar = a0 + ((a + 2) % 3);

      if (b === -1) {
        if (i === 0) break;
        a = EDGE_STACK[--i];
        continue;
      }

      const b0 = b - (b % 3);
      const al = a0 + ((a + 1) % 3);
      const bl = b0 + ((b + 2) % 3);

      const p0 = triangles[ar];
      const pr = triangles[a];
      const pl = triangles[al];
      const p1 = triangles[bl];

      // Note: because triangles are stored CCW (cross > 0), pass (p1, pr, pl) or flip sign:
      // Actually inCircle(ax,ay, bx,by, cx,cy, px,py) with standard determinant assumes CW (a,b,c).
      // For CCW triangle (p0, pr, pl), passing (pr, p0, pl) gives CW order so inCircle < 0 iff p1 is inside!
      const illegal = inCircle(
        coords[2 * pr],
        coords[2 * pr + 1],
        coords[2 * p0],
        coords[2 * p0 + 1],
        coords[2 * pl],
        coords[2 * pl + 1],
        coords[2 * p1],
        coords[2 * p1 + 1]
      );

      if (illegal) {
        triangles[a] = p1;
        triangles[b] = p0;

        const hbl = halfedges[bl];
        if (hbl === -1) {
          let e = hullStart;
          do {
            if (hullTri[e] === bl) {
              hullTri[e] = a;
              break;
            }
            e = hullPrev[e];
          } while (e !== hullStart);
        }
        link(a, hbl);
        link(b, halfedges[ar]);
        link(ar, bl);

        const br = b0 + ((b + 1) % 3);
        if (i < EDGE_STACK.length) {
          EDGE_STACK[i++] = br;
        }
      } else {
        if (i === 0) break;
        a = EDGE_STACK[--i];
      }
    }
    return ar;
  };

  addTriangle(i0, i1, i2, -1, -1, -1);

  let xp = 0;
  let yp = 0;
  for (let k = 0; k < n; k++) {
    const i = ids[k];
    const x = coords[2 * i];
    const y = coords[2 * i + 1];

    if (
      k > 0 &&
      Math.abs(x - xp) <= EPSILON &&
      Math.abs(y - yp) <= EPSILON
    ) {
      continue;
    }
    xp = x;
    yp = y;

    if (i === i0 || i === i1 || i === i2) continue;

    // Skip duplicate coordinates of seed vertices
    if (
      (Math.abs(x - i0x) <= 1e-12 && Math.abs(y - i0y) <= 1e-12) ||
      (Math.abs(x - i1x) <= 1e-12 && Math.abs(y - i1y) <= 1e-12) ||
      (Math.abs(x - i2x) <= 1e-12 && Math.abs(y - i2y) <= 1e-12)
    ) {
      continue;
    }

    let start = 0;
    const key = hashKey(x, y);
    for (let j = 0; j < hashSize; j++) {
      start = hullHash[(key + j) % hashSize];
      if (start !== -1 && start !== hullNext[start]) break;
    }

    start = hullPrev[start];
    let e = start;
    let q = hullNext[e];
    // For CCW hull, point (x, y) is visible from hull edge e -> q iff cross(e, q, p) < 0,
    // which is orient2dFast(e, q, p) > 0!
    while (
      orient2dFast(
        x,
        y,
        coords[2 * e],
        coords[2 * e + 1],
        coords[2 * q],
        coords[2 * q + 1]
      ) <= 0
    ) {
      e = q;
      if (e === start) {
        e = -1;
        break;
      }
      q = hullNext[e];
    }
    if (e === -1) continue; // Duplicate or interior point

    // Add first triangle from point i to visible edge (e -> q) => CCW triangle (e, i, q)
    let t = addTriangle(e, i, hullNext[e], -1, -1, hullTri[e]);
    hullTri[i] = legalize(t + 2);
    hullTri[e] = t;

    // Walk forward along hull
    let next = hullNext[e];
    q = hullNext[next];
    while (
      orient2dFast(
        x,
        y,
        coords[2 * next],
        coords[2 * next + 1],
        coords[2 * q],
        coords[2 * q + 1]
      ) > 0
    ) {
      t = addTriangle(next, i, q, hullTri[i], -1, hullTri[next]);
      hullTri[i] = legalize(t + 2);
      hullNext[next] = next; // mark removed
      next = q;
      q = hullNext[next];
    }

    // Walk backward along hull
    if (e === start) {
      q = hullPrev[e];
      while (
        orient2dFast(
          x,
          y,
          coords[2 * q],
          coords[2 * q + 1],
          coords[2 * e],
          coords[2 * e + 1]
        ) > 0
      ) {
        t = addTriangle(q, i, e, -1, hullTri[e], hullTri[q]);
        legalize(t + 2);
        hullTri[q] = t;
        hullNext[e] = e; // mark removed
        e = q;
        q = hullPrev[e];
      }
    }

    hullStart = hullPrev[i] = e;
    hullNext[e] = hullPrev[next] = i;
    hullNext[i] = next;

    hullHash[hashKey(x, y)] = i;
    hullHash[hashKey(coords[2 * e], coords[2 * e + 1])] = e;
  }

  // Extract final CCW convex hull
  const hullList = [];
  let he = hullStart;
  for (let guard = 0; guard < n; guard++) {
    hullList.push(he);
    he = hullNext[he];
    if (he === hullStart) break;
  }

  return {
    triangles: triangles.subarray(0, trianglesLen),
    halfedges: halfedges.subarray(0, trianglesLen),
    hull: new Uint32Array(hullList),
  };
}
