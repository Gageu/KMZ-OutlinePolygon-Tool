// How things look on the map. The canvas, the legend and the sidebar all draw
// from these, so a sample always matches the figure.
export const palette = {
  '#143f71': 'Navy',
  '#347ccb': 'Blue',
  '#008b86': 'Teal',
  '#457729': 'Green',
  '#67842b': 'Olive',
  '#b07a00': 'Gold',
  '#df4e13': 'Orange',
  '#ba2f3a': 'Red',
  '#b5487f': 'Pink',
  '#8158b4': 'Purple',
  '#7e5340': 'Brown',
  '#30393d': 'Charcoal',
};
// Neighbors in this order are easy to tell apart.
export const groupColors = [
  '#347ccb',
  '#df4e13',
  '#8158b4',
  '#457729',
  '#b5487f',
  '#008b86',
  '#b07a00',
  '#143f71',
  '#ba2f3a',
  '#67842b',
  '#7e5340',
  '#30393d',
];
export const choices = {
  marker: {
    circle: 'Circle',
    ring: 'Ring',
    square: 'Square',
    diamond: 'Diamond',
    triangle: 'Triangle',
    star: 'Star',
    hexagon: 'Hexagon',
    cross: 'Cross',
  },
  size: { small: 'Small', medium: 'Medium', large: 'Large' },
  line: { solid: 'Solid', dashed: 'Dashed', dotted: 'Dotted', dashdot: 'Dash and dot' },
  weight: { thin: 'Thin', medium: 'Medium', thick: 'Thick' },
  fill: {
    none: 'None',
    tint: 'Tint',
    diagonal: 'Diagonal lines',
    reverse: 'Reverse diagonal lines',
    cross: 'Crosshatch',
    horizontal: 'Horizontal lines',
    vertical: 'Vertical lines',
    dots: 'Dots',
  },
};
const plain = { marker: 'circle', size: 'medium', line: 'solid', weight: 'medium' };
export const areaColor = '#df4e13';
const defaults = {
  site: { color: '#143f71', ...plain, fill: 'tint' },
  area: { color: areaColor, ...plain, fill: 'tint' },
  layer: { color: '#b56b10', ...plain, fill: 'diagonal' },
};
// `kind` is what is drawn. Later styles win over earlier ones.
export const lookOf = (kind, ...styles) => Object.assign({ kind }, defaults[kind], ...styles);
export const siteLook = (p) => lookOf('site', p.siteStyle);
// A group can replace parts of the whole-site outline style with its own.
export const areaLook = (p, id) => lookOf('area', p.areaStyle, p.groups?.find((g) => g.id === id)?.style);

// What is left when the colors run out shares this one.
export const otherColor = '#748087';
// Give a color to each kind that has none. Repeating a color would make the map say
// one kind is another, so the smaller kinds, which come last, share a gray.
export function colorKinds(kinds) {
  const free = groupColors.filter((c) => !kinds.some((k) => k.style?.color === c));
  return kinds.map(({ value, style }) => ({ value, style: { ...style, color: style?.color || free.shift() || otherColor } }));
}

// Give a color to each group that has none, or take the colors away.
export function colorGroups(groups, none = false) {
  const free = groupColors.filter((c) => !groups.some((g) => g.style?.color === c));
  let n = 0;
  return groups.map((g) => {
    const { style: old, ...rest } = g;
    const { color, ...style } = old || {};
    if (!none) {
      style.color = color || free[n] || groupColors[n % groupColors.length];
      if (!color) n++;
    }
    return Object.keys(style).length ? { ...rest, style } : rest;
  });
}

export function checkStyle(style, color = true) {
  if (style === undefined) return;
  const fine = ([key, value]) =>
    key === 'color'
      ? color && typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
      : Object.hasOwn(choices, key) && typeof value === 'string' && Object.hasOwn(choices[key], value);
  if (!style || typeof style !== 'object' || Array.isArray(style) || !Object.entries(style).every(fine))
    throw Error('Invalid map style.');
}

const base = { site: 3, area: 3.9, layer: 1.7 };
const weights = { thin: 0.6, medium: 1, thick: 1.8 };
export const strokeWidth = ({ kind, weight }) => base[kind] * weights[weight];
const sizes = { small: 0.7, medium: 1, large: 1.5 };
export const markerRadius = ({ kind, size }) => (kind === 'site' ? 8.5 : 5) * sizes[size];
// Dashes grow with the line. They are drawn with round ends, which add to each one.
export function dashes({ line }, width) {
  const w = Math.max(1.4, width);
  return { dashed: [2.6 * w, 2.8 * w], dotted: [0.01, 2.2 * w], dashdot: [3.6 * w, 2.4 * w, 0.01, 2.4 * w] }[line] || [];
}

// Corners around a center, for a marker as heavy as a circle of radius 1.
const spokes = (n, radii, turn = -90) =>
  Array.from({ length: n * radii.length }, (_, i) => {
    const a = ((turn + (360 * i) / (n * radii.length)) * Math.PI) / 180;
    const r = radii[i % radii.length];
    return [r * Math.cos(a), r * Math.sin(a)];
  });
const corners = {
  square: spokes(4, [1.26], -45),
  diamond: spokes(4, [1.36]),
  triangle: spokes(3, [1.5]).map(([x, y]) => [x, y + 0.2]),
  star: spokes(5, [1.6, 0.72]),
  hexagon: spokes(6, [1.18]),
  cross: [
    [-0.42, -1.25],
    [0.42, -1.25],
    [0.42, -0.42],
    [1.25, -0.42],
    [1.25, 0.42],
    [0.42, 0.42],
    [0.42, 1.25],
    [-0.42, 1.25],
    [-0.42, 0.42],
    [-1.25, 0.42],
    [-1.25, -0.42],
    [-0.42, -0.42],
  ],
};
// How far a marker extends from its center.
export const markerReach = (look) =>
  markerRadius(look) * Math.max(1, ...(corners[look.marker] || []).flat().map(Math.abs));
export function drawMarker(ctx, marker, x, y, r, color, edge = 0) {
  ctx.beginPath();
  if (corners[marker]) {
    for (const [dx, dy] of corners[marker]) ctx.lineTo(x + dx * r, y + dy * r);
    ctx.closePath();
  } else ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  // The edge sits half outside the marker, so draw it first and keep it whole.
  ctx.fill();
  if (edge) {
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = edge;
    ctx.stroke();
  }
  if (marker !== 'ring') return;
  ctx.beginPath();
  ctx.arc(x, y, r * 0.5, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
}

const tints = { site: '18', area: '29', layer: '41' };
// A color or pattern for the inside of an area, or null for no fill.
export function areaFill(ctx, { kind, color, fill }) {
  if (fill === 'none') return null;
  if (fill === 'tint') return color === areaColor && kind === 'area' ? '#ff742329' : color + tints[kind];
  const tile = document.createElement('canvas');
  tile.width = tile.height = 10;
  // Software drawing, like the map itself, so a graphics reset cannot blank it.
  const pen = tile.getContext('2d', { willReadFrequently: true });
  pen.fillStyle = color + (kind === 'layer' ? '41' : '18');
  pen.fillRect(0, 0, 10, 10);
  pen.strokeStyle = pen.fillStyle = color + 'b0';
  pen.lineWidth = 1.6;
  pen.beginPath();
  for (let i = -10; i <= 10; i += 10) {
    if (fill === 'diagonal' || fill === 'cross') {
      pen.moveTo(i, 10);
      pen.lineTo(i + 10, 0);
    }
    if (fill === 'reverse' || fill === 'cross') {
      pen.moveTo(i, 0);
      pen.lineTo(i + 10, 10);
    }
  }
  if (fill === 'horizontal') {
    pen.moveTo(0, 5);
    pen.lineTo(10, 5);
  }
  if (fill === 'vertical') {
    pen.moveTo(5, 0);
    pen.lineTo(5, 10);
  }
  pen.stroke();
  if (fill === 'dots')
    for (const [x, y] of [
      [2.5, 2.5],
      [7.5, 7.5],
    ]) {
      pen.beginPath();
      pen.arc(x, y, 1.5, 0, Math.PI * 2);
      pen.fill();
    }
  return ctx.createPattern(tile, 'repeat');
}
// A darker shade of a color, for names drawn over the map.
export function inkOf(color) {
  if (color === areaColor) return '#a53407';
  const n = parseInt(color.slice(1), 16);
  return '#' + [16, 8, 0].map((s) => Math.round(((n >> s) & 255) * 0.72).toString(16).padStart(2, '0')).join('');
}

// The same symbols as small pictures for the sidebar.
const round = (v) => +v.toFixed(2);
function markerSvg(marker, r, color, edge = 0) {
  const outline = edge ? ` stroke="#fff" stroke-width="${edge}"` : '';
  if (corners[marker])
    return `<path d="M${corners[marker].map((c) => c.map((v) => round(v * r)).join(' ')).join('L')}Z" fill="${color}"${outline}/>`;
  return `<circle r="${round(r)}" fill="${color}"${outline}/>${marker === 'ring' ? `<circle r="${round(r * 0.5)}" fill="#fff"/>` : ''}`;
}
function fillSvg(fill, w, h) {
  const step = 4.5;
  let d = '';
  for (let k = -h; k < w; k += step) {
    if (fill === 'diagonal' || fill === 'cross') d += `M${round(k)} ${h}l${h} ${-h}`;
    if (fill === 'reverse' || fill === 'cross') d += `M${round(k)} 0l${h} ${h}`;
  }
  if (fill === 'horizontal') for (let y = step / 2; y < h; y += step) d += `M0 ${y}h${w}`;
  if (fill === 'vertical') for (let x = step / 2; x < w; x += step) d += `M${x} 0v${h}`;
  if (fill === 'dots')
    for (let y = 2.5, odd = 0; y < h; y += 3.2, odd ^= 1) for (let x = 2.5 + odd * 2.2; x < w; x += 4.4) d += `M${round(x)} ${round(y)}h.01`;
  return d;
}
// `symbol` is area, line, route or point, as in the legend.
// A layer whose parts have colors of their own.
export function mixedSample(colors) {
  const bars = colors.slice(0, 4);
  const w = 18 / bars.length;
  return `<svg class="swatch" aria-hidden="true" width="24" height="18" viewBox="-12 -9 24 18">${bars.map((c, i) => `<rect x="${round(-9 + i * w)}" y="-6.5" width="${round(w)}" height="13" fill="${c}"/>`).join('')}</svg>`;
}
export function sample(symbol, look, extra = '') {
  const { color, fill, marker } = look;
  const width = Math.min(3.4, Math.max(0.9, strokeWidth(look) * 0.8));
  const dash = dashes(look, width * 0.85);
  const stroke = `stroke="${color}" stroke-width="${round(width)}" stroke-linecap="round"${dash.length ? ` stroke-dasharray="${dash.map(round).join(' ')}"` : ''}`;
  const r = { small: 4, medium: 5.4, large: 6.6 }[look.size];
  let body = '';
  if (symbol === 'area') {
    const [w, h] = [18, 13];
    const inside = fillSvg(fill, w, h);
    body = `<rect x="-9" y="-6.5" width="${w}" height="${h}" rx="2" fill="${fill === 'none' ? '#fff' : color}" fill-opacity="${fill === 'none' ? 1 : 0.16}"/>
      ${inside ? `<svg x="-9" y="-6.5" width="${w}" height="${h}"><path d="${inside}" stroke="${color}" stroke-width="${fill === 'dots' ? 1.9 : 1}" stroke-linecap="round" fill="none"/></svg>` : ''}
      <rect x="-9" y="-6.5" width="${w}" height="${h}" rx="2" fill="none" ${stroke}/>`;
  }
  if (symbol === 'line' || symbol === 'route') body = `<path d="M-10 0H10" ${stroke}/>`;
  if (symbol === 'point' || symbol === 'route') body += markerSvg(marker, symbol === 'point' ? r : r * 0.8, color, symbol === 'route' ? 1 : 0);
  return `<svg class="swatch ${extra}" aria-hidden="true" width="24" height="18" viewBox="-12 -9 24 18">${body}</svg>`;
}
