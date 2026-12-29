import { credit as offlineCredit } from './cells.js';
import { rectangle, drawFrame } from './frames.js';
import { layerLook, services, symbolOf } from './layers.js';
import { steady } from './mapCanvas.js';
import { areaFill, areaLook, dashes, drawMarker, siteLook, strokeWidth } from './symbols.js';

export const formats = {
  letter: ['Letter landscape', 1100, 850],
  tabloid: ['Tabloid landscape', 1190, 770],
  portrait: ['Letter portrait', 850, 1100],
};
const margin = 22;
// One line for the review area, and one for each group with a style of its own.
// More than a dozen would crowd out the map, so the rest share a gray one.
export function outlineEntries(p, ids) {
  const own = ids.map((id) => p.groups.find((g) => g.id === id && g.style)).filter(Boolean);
  return [
    ...(own.length < ids.length ? [['Review area', 'area', areaLook(p)]] : []),
    ...own.slice(0, 12).map((g) => [g.name, 'area', areaLook(p, g.id)]),
    ...(own.length > 12 ? [['Other groups', 'area', { ...areaLook(p), color: '#748087' }]] : []),
  ];
}
export function renderSheet(page, map, p, images = {}) {
  const [, w, h] = formats[p.figure.format];
  const entries = [];
  if (p.outline && map.rings.length) entries.push(...outlineEntries(p, map.ringIds));
  if (p.sites && map.includedFeatures.length)
    entries.push([
      map.includedFeatures.every((f) => f.type === 'point') ? 'Points of interest' : 'Project features',
      symbolOf(map.includedFeatures),
      siteLook(p),
    ]);
  for (const l of p.layers)
    if (l.visible)
      entries.push([
        l.name,
        l.features.length ? symbolOf(l.features) : 'area',
        layerLook(l),
      ]);
  if (map.showExcluded && map.excludedFeatures.length) entries.push(['Excluded features', 'excluded']);
  if (map.showConvexGhost && map.ghosts.length) entries.push(['Convex outline', 'ghost']);
  const frame = p.figure.frame;
  if (p.figure.legend === false || images.plate) entries.length = 0;
  const cols = w < 1000 ? 1 : 2;
  const foot = Math.max(115, Math.ceil(entries.length / cols) * 31 + 32);
  const [mx, my, mw, mh] = frame
    ? rectangle(
        frame.elements.find((e) => e.type === 'map'),
        w,
        h,
      )
    : [margin, margin, w - 2 * margin, h - 2 * margin - foot - 27];
  map.offset = [mx, my];
  map.canvas.hidden = !!images.plate;
  const place = (x, y) => [(x / w) * 100 + '%', (y / h) * 100 + '%'];
  if (map.cssHeight !== mh || map.cssWidth !== mw) map.resize(mw, mh);
  const canvas = map.canvas;
  [canvas.style.left, canvas.style.top] = place(mx, my);
  [canvas.style.width, canvas.style.height] = place(mw, mh);
  page.width = 2 * w;
  page.height = 2 * h;
  const paper = page.parentElement;
  paper.style.setProperty('--ratio', w / h);
  paper.style.aspectRatio = `${w}/${h}`;
  paper.style.width = `min(100cqw, ${(100 * w) / h}cqh)`;
  const c = page.getContext('2d', steady);
  c.scale(2, 2);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, w, h);
  const text = (label, x, y, size, max, weight = 400, color = '#212e32') => {
    c.fillStyle = color;
    c.font = `${weight} ${size}px "${frame?.font || 'Arial'}", sans-serif`;
    c.fillText(label, x, y, max);
  };
  function legend(left, top, width, height, cols, fontSize) {
    const colW = width / cols;
    const rows = Math.ceil(entries.length / cols);
    entries.forEach(([name, kind, look], i) => {
      const x = left + colW * Math.floor(i / rows);
      const gap = Math.min(31, height / rows);
      const y = top + height / 2 + ((i % rows) - (rows - 1) / 2) * gap;
      c.save();
      c.translate(x, y);
      const scale = Math.min(1, gap / 23, colW / 85);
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
      text(name, 35, 5, fontSize, colW / scale - 45);
      c.restore();
    });
  }
  if (frame) drawFrame(c, w, h, p, images, legend);
  else {
    const y = margin + mh,
      titleW = Math.round(mw * 0.438),
      numW = 137;
    c.strokeStyle = '#364544';
    c.lineWidth = 1.5;
    c.strokeRect(margin - 0.75, margin - 0.75, mw + 1.5, mh + foot + 1.5);
    c.beginPath();
    c.moveTo(margin, y);
    c.lineTo(w - margin, y);
    for (const x of [margin + titleW, w - margin - numW]) {
      c.moveTo(x, y);
      c.lineTo(x, y + foot);
    }
    c.stroke();
    const cy = y + foot / 2;
    text(p.figure.title, margin + 20, cy - 16, 27, titleW - 40, 700);
    text(p.name, margin + 20, cy + 14, 19, titleW - 40, 500);
    text(p.location, margin + 20, cy + 38, 16, titleW - 40, 400, '#526062');
    legend(margin + titleW + 21, y, mw - titleW - numW - 18, foot, cols, 16);
    c.textAlign = 'center';
    const x = w - margin - numW / 2;
    text('FIGURE', x, cy - 27, 15, 108, 700, '#526062');
    text(p.figure.number, x, cy + 14, 40, 110, 700);
    text(p.figure.date, x, cy + 40, 15, 114, 400, '#526062');
  }
  c.textAlign = 'left';
  const credit =
    offlineCredit(p) ||
    {
      overview: 'US overview · US Census Bureau and Natural Earth · generalized',
      grid: 'WGS 84 coordinate grid',
      sample: 'USGS Topo',
    }[p.base];
  const attribution = images.plate
    ? p.plateSource
    : p.base === 'raster'
      ? p.raster.source
      : credit === 'USGS Topo'
        ? 'USGS Topo · Data available from U.S. Geological Survey, National Geospatial Program.'
        : credit;
  const providers = images.plate
    ? []
    : p.layers
        .filter((l) => l.visible && Object.hasOwn(services, l.service))
        .map((l) => services[l.service][3]);
  text([attribution, ...new Set(providers)].join(' · '), margin, h - 11, 13.5, mw * 0.71, 400, '#536062');
  c.textAlign = 'right';
  text(
    p.sample ? 'Sample project · Illustrative overlays' : p.figure.credit,
    w - margin,
    h - 11,
    13.5,
    mw * 0.28,
    400,
    '#536062',
  );
}

export function snapshot(page, map) {
  map.exporting = true;
  try {
    if (!map.canvas.hidden) {
      map.render();
      if (map.loading) throw Error('Map tiles are loading. Try again in a moment.');
      if (map.missing) throw Error('Incomplete basemap. Adjust the view or switch to the coordinate grid.');
    }
    const out = document.createElement('canvas');
    out.width = page.width;
    out.height = page.height;
    const c = out.getContext('2d');
    c.drawImage(page, 0, 0);
    if (!map.canvas.hidden) c.drawImage(map.canvas, ...map.offset.map((v) => v * 2));
    return out;
  } finally {
    map.exporting = false;
    map.scheduleRender();
  }
}
