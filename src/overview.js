import { mx, my, latitude, longitude } from './cells.js';
export const usa = [-126, 23.5, -65, 50];
export const jumps = {
  'United States': usa,
  Washington: [-125, 45.4, -116.9, 49.2],
  Alaska: [-170, 51, -129, 72],
  Hawaii: [-160.5, 18.8, -154.5, 22.5],
  'Puerto Rico': [-67.5, 17.8, -65.2, 18.6],
};
export function fitView([w, s, e, n], width, height, pad = 0.92) {
  const centerX = (mx(w) + mx(e)) / 2,
    centerY = (my(n) + my(s)) / 2;
  return { centerX, centerY, worldPx: Math.min(width / (mx(e) - mx(w)), height / (my(s) - my(n))) * pad };
}
export function fillView([w, s, e, n], width, height) {
  return {
    centerX: (mx(w) + mx(e)) / 2,
    centerY: (my(n) + my(s)) / 2,
    worldPx: Math.max(width / (mx(e) - mx(w)), height / (my(s) - my(n))) * 1.001,
  };
}
export function envelope(boxes) {
  return [
    Math.min(...boxes.map((b) => b[0])),
    Math.min(...boxes.map((b) => b[1])),
    Math.max(...boxes.map((b) => b[2])),
    Math.max(...boxes.map((b) => b[3])),
  ];
}
export function screen({ centerX, centerY, worldPx }, width, height) {
  const left = centerX - width / (2 * worldPx),
    top = centerY - height / (2 * worldPx);
  return {
    left,
    top,
    worldPx,
    width,
    height,
    xy: (x, y) => [(mx(x) - left) * worldPx, (my(y) - top) * worldPx],
    geo: (x, y) => [longitude(left + x / worldPx), latitude(top + y / worldPx)],
  };
}

let atlas, pending;
function shape(rings) {
  const path = new Path2D();
  let l = 1,
    t = 1,
    r = 0,
    b = 0;
  for (const line of rings) {
    for (let i = 0; i < line.length; i += 2) {
      const x = mx(line[i]),
        y = my(line[i + 1]);
      l = Math.min(l, x);
      t = Math.min(t, y);
      r = Math.max(r, x);
      b = Math.max(b, y);
      if (!i) path.moveTo(x * 1e5, y * 1e5);
      else path.lineTo(x * 1e5, y * 1e5);
    }
  }
  return { path, l, t, r, b };
}
export function overview() {
  // One static, identical download at any center and zoom.
  return (pending ??= fetch(new URL('../maps/overview.json', import.meta.url))
    .then((r) => r.json())
    .then((data) => {
      const states = data.states.map(([name, parts]) => {
        const paths = parts.map(shape).sort((a, b) => (b.r - b.l) * (b.b - b.t) - (a.r - a.l) * (a.b - a.t));
        const { l, r, t, b } = paths[0];
        return { name, paths, box: [longitude(l), latitude(b), longitude(r), latitude(t)] };
      });
      atlas = {
        states,
        places: data.places,
        cities: data.cities,
        neighbors: data.neighbors.map(shape),
        rivers: data.rivers.map((p) => shape([p])),
        roads: data.roads.map((p) => shape([p])),
        lakes: data.lakes.map(shape),
      };
      return atlas;
    })
    .catch((e) => {
      pending = null;
      throw e;
    }));
}

export function drawOverview(ctx, v) {
  const { width, height, worldPx: z, left, top, xy } = v;
  const water = '#c6e1eb';
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, width, height);
  if (!atlas) return false;
  const right = left + width / z,
    bottom = top + height / z;
  const visible = (p) =>
    p.r >= left && p.l <= right && p.b >= top && p.t <= bottom && Math.max(p.r - p.l, p.b - p.t) * z > 0.65;
  ctx.save();
  ctx.translate(-left * z, -top * z);
  ctx.scale(z / 1e5, z / 1e5);
  ctx.lineJoin = 'round';
  function paint(items, fill, stroke, size = 1) {
    ctx.fillStyle = fill || 'transparent';
    ctx.strokeStyle = stroke || 'transparent';
    ctx.lineWidth = (size * 1e5) / z;
    for (const p of items)
      if (visible(p)) {
        if (fill) ctx.fill(p.path, 'evenodd');
        if (stroke) ctx.stroke(p.path);
      }
  }
  paint(atlas.neighbors, '#e1e6dd', '#aac3c0');
  const greens = ['#e5eddf', '#f4f0dc', '#ebefdc', '#eff1e5', '#e8efdf', '#f3efdf'];
  atlas.states.forEach(({ paths }, i) => paint(paths, greens[i % greens.length]));
  paint(atlas.rivers, null, '#99c9da', z < 8500 ? 0.5 : 1.3);
  paint(atlas.lakes, water, '#accfd8', 0.5);
  if (z > 12000) {
    paint(atlas.roads, null, '#ffffff', z > 50000 ? 3 : 1.4);
    paint(atlas.roads, null, '#d3b98c', z > 50000 ? 1.5 : 0.7);
  }
  atlas.states.forEach(({ paths }) => paint(paths, null, '#849990', 1));
  ctx.restore();
  ctx.save();
  const occupied = [];
  function label(name, x, y, city, size, color) {
    if (x < 1 || x > width || y < 6 || y > height - 6) return;
    ctx.font = (city ? '600 ' : '500 ') + size + 'px "Segoe UI",sans-serif';
    const w = ctx.measureText(name).width;
    const a = city ? x + 5 : x - w / 2;
    if (
      a < 2 ||
      a + w > width - 2 ||
      occupied.some(([l, t, r, b]) => a < r && a + w > l && y - size / 2 < b && y + size / 2 > t)
    )
      return;
    occupied.push([a - 10, y - size / 2 - 5, a + w + 9, y + size / 2 + 5]);
    ctx.fillStyle = color;
    if (city) {
      ctx.beginPath();
      ctx.arc(x, y, size > 12 ? 2.8 : 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffffce';
    ctx.strokeText(name, a, y);
    ctx.fillText(name, a, y);
  }
  if (z < 15000) {
    for (const {
      name,
      box: [w, s, e, n],
    } of atlas.states)
      if (((e - w) * z) / 360 > name.length * 6)
        label(name.toUpperCase(), ...xy((w + e) / 2, (s + n) / 2), false, z > 6000 ? 12 : 10, '#65786f');
  }
  if (z <= 30000)
    for (const [name, x, y, pop] of atlas.cities) {
      if ((z < 8000 && pop < 750000) || (z < 16000 && pop < 150000) || (z < 40000 && pop < 45000)) continue;
      label(name, ...xy(x, y), true, pop > 500000 ? 13 : 11, '#284453');
    }
  if (z > 30000) {
    const [w, s] = v.geo(0, height),
      [e, n] = v.geo(width, 0);
    for (const [name, x, y] of atlas.places) {
      if (x < w || x > e || y < s || y > n) continue;
      label(name.slice(0, -4), ...xy(x, y), true, 12, '#3b5659');
    }
  }
  ctx.restore();
  return true;
}
