// Draw a figure from its template. The sheet is drawn in two passes, one below the
// live map and one above it, so labels and boxes can sit on top of the map. The
// screen, the exports and the document thumbnails all use these same functions.
import { credit as offlineCredit } from './cells.js';
import { fill, mapSlot, sceneOf, valueOf, varsOf } from './figures.js';
import { picture, placeImage } from './images.js';
import { fieldOf, kindOf, kindStyles } from './layerKinds.js';
import { layerLook, services, symbolOf } from './layers.js';
import { drawnLayer } from './layerTrim.js';
import { drawNotes } from './notes.js';
import { areaFill, areaLook, dashes, drawMarker, otherColor, siteLook, strokeWidth } from './symbols.js';

// Map symbols keep one size in these units. A letter page has 100 to the inch and
// a larger one fewer, because it is read from farther away.
export function sheetUnits([w, h]) {
  const long = Math.max(w, h);
  const upi = long <= 12 ? 100 : 1190 / long;
  return { w: Math.round(w * upi), h: Math.round(h * upi), upi };
}

// One line for the review area, and one for each group with a style of its own.
// More than a dozen would crowd out the map, so the rest share a gray one.
export function outlineEntries(p, ids) {
  const own = ids.map((id) => p.groups.find((g) => g.id === id && g.style)).filter(Boolean);
  return [
    ...(own.length < ids.length ? [['Review area', 'area', areaLook(p)]] : []),
    ...own.slice(0, 12).map((g) => [g.name, 'area', areaLook(p, g.id)]),
    ...(own.length > 12 ? [['Other groups', 'area', { ...areaLook(p), color: otherColor }]] : []),
  ];
}
// One line for a layer, and one for each kind that looks different from it.
function layerEntries(l, features) {
  const styles = kindStyles(l);
  const look = layerLook(l);
  if (!styles.size) return [[l.name, symbolOf(features), look]];
  const by = fieldOf(l);
  const own = new Map();
  const rest = [];
  for (const f of features) {
    const value = kindOf(f, by);
    if (!styles.has(value)) rest.push(f);
    else if (own.has(value)) own.get(value).push(f);
    else own.set(value, [f]);
  }
  const kinds = [...own].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0], undefined, { numeric: true }));
  // Kinds that share the gray for the rest also share a line.
  const gray = ([value]) => Object.entries(styles.get(value)).join() === 'color,' + otherColor;
  const shared = kinds.filter(gray).length > 1 ? kinds.filter(gray) : [];
  const others = shared.flatMap(([, list]) => list);
  return [
    ...(rest.length ? [[l.name, symbolOf(rest), look]] : []),
    ...kinds.filter((k) => !shared.includes(k)).map(([value, list]) => [`${l.name}: ${value || 'No value'}`, symbolOf(list), { ...look, ...styles.get(value) }]),
    ...(others.length ? [[`${l.name}: other kinds`, symbolOf(others), { ...look, color: otherColor }]] : []),
  ];
}
// `data` holds what the boundary produced: included and excluded features, and result.
export function legendEntries(p, scene, { included, excluded, result }) {
  const entries = [];
  if (scene.outline && result) entries.push(...outlineEntries(p, result.parts.map((r) => r.id)));
  if (scene.sites && included.length)
    entries.push([
      included.every((f) => f.type === 'point') ? 'Points of interest' : 'Project features',
      symbolOf(included),
      siteLook(p),
    ]);
  // The symbol is that of the features drawn. A layer whose filter leaves none is not on the map.
  for (const l of scene.layers) {
    const { features } = drawnLayer(l, p, included, result);
    if (features.length) entries.push(...layerEntries(l, features));
    else if (!l.features.length) entries.push([l.name, 'area', layerLook(l)]);
  }
  if (scene.excluded && excluded.length) entries.push(['Excluded features', 'excluded']);
  if (scene.ghost && result) entries.push(['Convex outline', 'ghost']);
  return entries;
}

export function sourceLine(p, f, scene) {
  const sample = p.sample ? ['Sample project · Illustrative overlays'] : [];
  if (f.image) return [...sample, f.image.source].filter(Boolean).join(' · ');
  const map =
    offlineCredit(p, scene.base) ||
    {
      overview: 'US overview · US Census Bureau and Natural Earth · generalized',
      grid: 'WGS 84 coordinate grid',
      sample: 'USGS Topo · Data available from U.S. Geological Survey, National Geospatial Program',
      raster: p.raster?.source,
    }[scene.base];
  const providers = scene.layers.filter((l) => Object.hasOwn(services, l.service)).map((l) => services[l.service][3]);
  return [...sample, map, ...new Set(providers)].filter(Boolean).join(' · ');
}

const legendRow = 1.94; // Row height as a share of the text size
// Where everything goes, in sheet units. A legend that may grow takes the room it
// needs from the map, and moves the strip around it up.
export function arrange(t, entries = []) {
  const { w, h, upi } = sheetUnits(t.sheet);
  const boxes = Object.fromEntries(t.elements.map((e) => [e.id, [e.x * upi, e.y * upi, e.w * upi, e.h * upi]]));
  const legend = t.elements.find((e) => e.type === 'legend');
  const map = mapSlot(t);
  if (legend?.grow && map) {
    const row = legendRow * pointSize(legend, 11, upi);
    const need = Math.ceil(entries.length / (legend.columns || 1)) * row + row;
    const [, top, , height] = boxes[legend.id];
    const [, mapTop, , mapHeight] = boxes[map.id];
    const near = 0.2 * upi;
    const above = mapTop + mapHeight <= top + near;
    const extra = above ? Math.min(Math.max(0, need - height), mapHeight * 0.55) : 0;
    if (extra > 0)
      for (const e of t.elements) {
        const box = boxes[e.id],
          bottom = box[1] + box[3];
        const inBand = box[1] >= top - near / 2 && bottom <= top + height + near / 2;
        if (e === map || (e.type === 'box' && Math.abs(bottom - mapTop - mapHeight) < near && bottom <= top + near)) box[3] -= extra;
        else if (e === legend || (inBand && box[3] >= height - near)) {
          box[1] -= extra;
          box[3] += extra;
        } else if (inBand) box[1] -= box[3] || Math.abs(box[1] - top) > near / 2 ? extra / 2 : extra;
      }
  }
  // The live map draws on whole units.
  if (map) boxes[map.id] = boxes[map.id].map(Math.round);
  return { w, h, upi, boxes, slot: map && boxes[map.id] };
}
const pointSize = (el, points, upi) => ((el.size || points) * upi) / 72;

// Everything needed to draw one figure. `screen` adds hints for what is still empty.
export function sheetJob(p, f, t, data, { screen = false } = {}) {
  const scene = sceneOf(p, f);
  const entries = f.image || !mapSlot(t) ? [] : legendEntries(p, scene, data);
  const layout = arrange(t, entries);
  const job = { p, f, t, scene, entries, layout, screen, vars: varsOf(p, f, t), unfit: new Set() };
  job.content = f.image && picture(p.images[f.image.id]?.src);
  job.live = !!layout.slot && !f.image;
  job.imageOf = (el) => {
    const id = el.field ? valueOf(p, f, t.fields.find((x) => x.key === el.field)) : el.image;
    return id ? picture(p.images[id]?.src) : undefined;
  };
  // Where a picture was drawn, so notes can stay on their spot.
  job.pictureBox = (on) => {
    if (on === 'image') return job.content && layout.slot && placeImage(job.content, layout.slot);
    const el = t.elements.find((e) => e.type === 'image' && 'field:' + e.field === on);
    const image = el && job.imageOf(el);
    return image && placeImage(image, layout.boxes[el.id], el.fit);
  };
  return job;
}

export function wrap(c, text, width) {
  const lines = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const word of paragraph.split(' ')) {
      const next = line ? line + ' ' + word : word;
      if (!line || c.measureText(next).width <= width) line = next;
      else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}
// Wrap text into its box, then shrink it to no less than 60%. What still does not
// fit is reported, so nobody sends out a figure with a cut-off title.
export function drawText(c, text, [x, y, w, h], { font, size, bold, align = 'left', valign = 'middle', color }) {
  if (!text.trim()) return true;
  const set = (px) => (c.font = `${bold ? 700 : 400} ${px}px "${font}", sans-serif`);
  let px = size,
    lines,
    fits;
  for (;;) {
    set(px);
    lines = wrap(c, text, w);
    const wide = Math.max(...lines.map((l) => c.measureText(l).width));
    // One line may be a little taller than its box, as in a tight title strip.
    fits = wide <= w + 0.5 && (lines.length === 1 ? px * 0.95 <= h : lines.length * px * 1.2 <= h + px * 0.2);
    if (fits || px <= size * 0.6) break;
    px = Math.max(size * 0.6, px * 0.95);
  }
  const row = px * 1.2;
  const block = lines.length * row;
  const top = valign === 'top' ? y : valign === 'bottom' ? y + h - block : y + (h - block) / 2;
  c.save();
  if (!fits) {
    c.beginPath();
    c.rect(x, y, w, h);
    c.clip();
  }
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'middle';
  const at = align === 'right' ? x + w : align === 'center' ? x + w / 2 : x;
  lines.forEach((line, i) => c.fillText(line, at, Math.max(top, fits ? top : y) + row * (i + 0.5)));
  c.restore();
  return fits;
}

function drawLegend(c, el, [left, top, width, height], job) {
  const { entries, layout, t } = job;
  if (!entries.length) return;
  const fontSize = pointSize(el, 11, layout.upi);
  const cols = Math.min(el.columns || 1, entries.length);
  const colW = width / cols;
  const rows = Math.ceil(entries.length / cols);
  const natural = legendRow * fontSize;
  const gap = Math.min(natural, height / rows);
  const unit = fontSize / 16;
  const scale = unit * Math.min(1, gap / (natural * 0.74));
  if (scale < unit * 0.6) job.unfit.add('Legend');
  entries.forEach(([name, kind, look], i) => {
    const x = left + colW * Math.floor(i / rows);
    const y = top + height / 2 + ((i % rows) - (rows - 1) / 2) * gap;
    c.save();
    c.translate(x, y);
    c.scale(scale, scale);
    c.strokeStyle = look?.color || '#748087';
    const size = { small: 0.75, medium: 1, large: 1.2 }[look?.size];
    const stroke = (width) => {
      c.lineWidth = width;
      c.lineCap = 'round';
      c.setLineDash(dashes(look, width * 0.8));
    };
    if (kind === 'line' || kind === 'route') {
      stroke(Math.min(5, Math.max(2.4, strokeWidth(look))));
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(24, 0);
      c.stroke();
    }
    if (kind === 'point' || kind === 'route')
      drawMarker(c, look.marker, 12, 0, (kind === 'point' ? 7 : 5.5) * size, look.color);
    else if (kind !== 'line') {
      c.fillStyle = look ? areaFill(c, look) || 'transparent' : '#ffffff';
      c.fillRect(0, -8, 24, 16);
      if (look) stroke(Math.min(4.5, strokeWidth(look) * (look.kind === 'area' ? 0.77 : 1)));
      else c.lineWidth = 1.4;
      if (kind === 'ghost') c.setLineDash([4, 3]);
      c.strokeRect(0, -8, 24, 16);
    }
    c.setLineDash([]);
    c.font = `400 16px "${t.font}", sans-serif`;
    c.fillStyle = t.color;
    c.textAlign = 'left';
    c.textBaseline = 'middle';
    const room = colW / scale - 45;
    const wide = c.measureText(name).width;
    // A long name takes two smaller lines before it is squeezed, if they stay clear of the next row.
    c.font = `400 12.5px "${t.font}", sans-serif`;
    const lines = wide > room && gap / scale >= 28 ? wrap(c, name, room) : [];
    if (lines.length === 2 && lines.every((line) => c.measureText(line).width <= room)) lines.forEach((line, n) => c.fillText(line, 35, n ? 7.5 : -5.5));
    else {
      c.font = `400 16px "${t.font}", sans-serif`;
      if (wide > room * 1.5) job.unfit.add('Legend');
      c.fillText(name, 35, 1, Math.max(10, room));
    }
    c.restore();
  });
}

function hint(c, label, [x, y, w, h], job) {
  const { upi } = job.layout;
  c.save();
  c.setLineDash([5, 4]);
  c.lineWidth = 1.2;
  c.strokeStyle = '#8b999d';
  c.strokeRect(x + 1, y + 1, w - 2, h - 2);
  c.restore();
  drawText(c, label, [x + 4, y + 2, w - 8, h - 4], {
    font: 'Segoe UI',
    size: Math.min(h * 0.6, (11 * upi) / 72),
    align: 'center',
    color: '#5b6a6f',
  });
}
const draw = {
  text(c, el, box, job) {
    const { vars, t, layout } = job;
    const style = {
      font: t.font,
      size: pointSize(el, 11, layout.upi),
      bold: el.bold,
      align: el.align,
      valign: el.valign,
      color: el.color || t.color,
    };
    const label = fill(el.text, vars);
    const fields = [...el.text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
    if (!drawText(c, label, box, style)) job.unfit.add(fields.map((k) => nameOf(t, k)).join(', ') || `"${label.slice(0, 30)}"`);
    if (job.screen && !label.trim() && fields.length) {
      const names = fields.map((k) => nameOf(t, k)).join(' · ');
      drawText(c, names, box, { ...style, bold: false, size: Math.min(style.size, (11 * layout.upi) / 72), color: '#8b999d' });
    }
  },
  box(c, el, [x, y, w, h], { t, layout }) {
    if (el.fill) {
      c.fillStyle = el.fill;
      c.fillRect(x, y, w, h);
    }
    stroke(c, el, t, layout) && c.strokeRect(x, y, w, h);
  },
  line(c, el, [x, y, w, h], { t, layout }) {
    if (!stroke(c, el, t, layout)) return;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + w, y + h);
    c.stroke();
  },
  legend(c, el, box, job) {
    drawLegend(c, el, box, job);
    if (job.screen && !job.entries.length && !job.f.image) hint(c, 'Legend', box, job);
  },
  sources(c, el, box, { p, f, t, scene, layout, unfit }) {
    const text = sourceLine(p, f, scene);
    const style = { font: t.font, size: pointSize(el, 8, layout.upi), align: el.align, color: el.color || t.color };
    if (!drawText(c, text, box, style)) unfit.add('Map sources');
  },
  image(c, el, box, job) {
    const image = job.imageOf(el);
    if (!image) return job.screen && hint(c, el.field ? nameOf(job.t, el.field) : 'Picture', box, job);
    c.save();
    c.beginPath();
    c.rect(...box);
    c.clip();
    c.imageSmoothingQuality = 'high';
    c.drawImage(image, ...placeImage(image, box, el.fit));
    c.restore();
  },
  // A finished map or drawing takes the place of the live map.
  map(c, el, box, job) {
    if (job.live) return;
    if (job.content) {
      c.imageSmoothingQuality = 'high';
      c.drawImage(job.content, ...placeImage(job.content, box));
    } else if (job.screen) hint(c, 'Image', box, job);
  },
};
function stroke(c, el, t, { upi }) {
  const weight = el.weight ?? 1;
  c.strokeStyle = el.color || t.color;
  c.lineWidth = (weight * upi) / 72;
  return weight > 0;
}
export const nameOf = (t, key) =>
  t.fields.find((f) => f.key === key)?.label ||
  { title: 'Figure title', figure: 'Figure number', project: 'Project name', location: 'Project location' }[key] ||
  key;

// `pass` is "below" or "above" the live map. Without a live map everything is below.
export function paintSheet(c, job, pass) {
  const { t, layout } = job;
  const at = job.live ? t.elements.findIndex((e) => e.type === 'map') : t.elements.length;
  if (pass === 'below') {
    c.fillStyle = '#ffffff';
    c.fillRect(0, 0, layout.w, layout.h);
  }
  t.elements.forEach((el, i) => {
    if (pass === 'below' ? i >= at : i <= at) return;
    c.save();
    draw[el.type](c, el, layout.boxes[el.id], job);
    c.restore();
  });
}
export function paintNotes(c, job, view) {
  if (job.f.notes.length) drawNotes(c, job, view);
}
