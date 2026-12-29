import { screen as mapScreen, drawOverview, overview, fitView, fillView, envelope, usa } from './overview.js';
import { tileBox } from './cells.js';
import { covers } from './catalog.js';
/**
 * Interactive HTML5 Canvas spatial viewer for KMZ features & generated bounding polygons.
 * Uses Web Mercator projection, retina DPR scaling, cursor-centered wheel zoom,
 * touch pan/pinch, scale bar, north arrow, vertex coordinate hover tooltips,
 * and bundled sample tiles or a local basemap image.
 */

import { layerColor } from './layers.js';
import { METERS_PER_FOOT, ringList } from './geo.js';

// Draw on the processor. A site can hold thousands of lines, which overloads a
// weak graphics chip, and a graphics crash would erase the map.
export const steady = { willReadFrequently: true };
// Above this many features, draw at half sharpness while the map moves.
const heavy = 1000;

const MAX_MERC_LAT = 85.05112878;

function lonToMercX(lon) {
  return (lon + 180) / 360;
}

function latToMercY(lat) {
  const clamped = Math.max(-MAX_MERC_LAT, Math.min(MAX_MERC_LAT, lat));
  const rad = (clamped * Math.PI) / 180;
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2;
}

function mercXToLon(mx) {
  return mx * 360 - 180;
}

function mercYToLat(my) {
  const n = Math.PI - 2 * Math.PI * my;
  return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
}

/**
 * Pick a nice round number for the dynamic scale bar.
 */
function niceRound(val) {
  if (val <= 0) return 1;
  const exp = Math.floor(Math.log10(val));
  const base = Math.pow(10, exp);
  const frac = val / base;
  if (frac < 1.5) return 1 * base;
  if (frac < 3.5) return 2 * base;
  if (frac < 7.5) return 5 * base;
  return 10 * base;
}

export class MapCanvas {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {{ onHoverCoords?: Function, onHoverVertex?: Function }} callbacks
   */
  constructor(canvas, callbacks = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', steady);
    this.callbacks = callbacks;

    // View state in normalized Web Mercator [0..1]
    this.centerX = 0.5;
    this.centerY = 0.5;
    this.worldPx = 512; // Total width of the world in CSS pixels

    // Data layers
    this.includedFeatures = [];
    this.excludedFeatures = [];
    // One outline for each site group, and the convex shapes to compare.
    this.rings = [];
    this.ghosts = [];
    // Hollow areas left out of each outline, in the same order.
    this.holes = [];
    this.ringNames = [];
    this.picked = [];
    this.loop = null;

    // Display options
    this.showVertexNumbers = false;
    this.showConvexGhost = true;
    this.showExcluded = true;
    this.showBasemap = false; // Strictly OFF by default
    this.unitSystem = 'imperial';

    // Hover / pointer state
    this.hoveredVertexIdx = -1;
    this.cursorWgs84 = null;
    this.pointers = new Map();
    this.isDragging = false;
    this.lastPan = null;
    this.lastPinchDist = null;

    // Only the bundled sample is tiled.
    this.tileCache = new Map();
    this._mercCache = new WeakMap();
    this._boundsCache = new WeakMap();
    this._hatches = new Map();
    this._rafScheduled = false;

    this._bindEvents();
    this.resize(1056, 680);
  }

  setData({ includedFeatures = [], excludedFeatures = [], rings = [], ghosts = [], holes = [] }) {
    this.includedFeatures = includedFeatures;
    this.excludedFeatures = excludedFeatures;
    this.rings = ringList(rings);
    this.ghosts = ringList(ghosts);
    this.holes = holes;
    this.hoveredVertexIdx = -1;
    this.scheduleRender();
  }

  setOptions(opts) {
    if ('saved' in opts && opts.saved?.tiles !== this.prevSet?.tiles) {
      this.prevSet = null;
      this.savedImages?.clear();
    }
    Object.assign(this, opts);
    this.scheduleRender();
  }

  resize(width, height) {
    this.cssWidth = width;
    this.cssHeight = height;
    this._sharpen(2);
    this.scheduleRender();
  }
  _sharpen(dpr) {
    this.dpr = dpr;
    this.canvas.width = this.cssWidth * dpr;
    this.canvas.height = this.cssHeight * dpr;
  }
  // Keep a large project smooth while it is dragged or zoomed.
  _glide() {
    const drawn = [this.includedFeatures, this.excludedFeatures, ...(this.layers || []).map((l) => l.features)];
    if (drawn.reduce((n, list) => n + list.length, 0) < heavy) return;
    this.moving = true;
    clearTimeout(this._settle);
    this._settle = setTimeout(() => {
      this.moving = false;
      this.scheduleRender();
    }, 180);
  }

  showBox(box, pad = 0.93) {
    Object.assign(this, fitView(box, this.cssWidth, this.cssHeight, pad));
    this.scheduleRender();
  }
  frameCells(boxes) {
    const outer = envelope(boxes);
    if (!covers(boxes, outer)) return this.showBox(outer);
    Object.assign(this, fillView(outer, this.cssWidth, this.cssHeight));
    this.scheduleRender();
  }
  fitToBounds() {
    const coords = [];
    for (const f of this.includedFeatures) {
      for (const pl of f.polylines) {
        for (const c of pl) coords.push(c);
      }
      for (const c of f.points) coords.push(c);
    }
    for (const ring of this.rings) coords.push(...ring);
    if (coords.length === 0) {
      for (const f of this.excludedFeatures) {
        for (const pl of f.polylines) {
          for (const c of pl) coords.push(c);
        }
        for (const c of f.points) coords.push(c);
      }
    }
    if (!coords.length) {
      if (this.saved) return this.frameCells(this.saved.cells);
      return this.showBox(this.base === 'raster' ? this.raster.bounds : usa);
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;

    for (const [lon, lat] of coords) {
      const mx = lonToMercX(lon);
      const my = latToMercY(lat);
      if (mx < minX) minX = mx;
      if (mx > maxX) maxX = mx;
      if (my < minY) minY = my;
      if (my > maxY) maxY = my;
    }

    this.centerX = 0.5 * (minX + maxX);
    this.centerY = 0.5 * (minY + maxY);

    const spanX = Math.max(maxX - minX, 1e-6);
    const spanY = Math.max(maxY - minY, 1e-6);
    const pad = this.base === 'sample' ? 0.46 : 0.68;
    const scaleX = (this.cssWidth * pad) / spanX;
    const scaleY = (this.cssHeight * pad) / spanY;
    this.worldPx = Math.max(256, Math.min(256 * Math.pow(2, 22), Math.min(scaleX, scaleY)));
    this.scheduleRender();
  }

  zoomBy(factor, anchorPx = null) {
    const cx = anchorPx ? anchorPx.x : this.cssWidth / 2;
    const cy = anchorPx ? anchorPx.y : this.cssHeight / 2;

    const beforeMx = this.centerX + (cx - this.cssWidth / 2) / this.worldPx;
    const beforeMy = this.centerY + (cy - this.cssHeight / 2) / this.worldPx;

    const nextWorldPx = Math.max(256, Math.min(256 * Math.pow(2, 23), this.worldPx * factor));
    this.worldPx = nextWorldPx;

    this.centerX = beforeMx - (cx - this.cssWidth / 2) / this.worldPx;
    this.centerY = beforeMy - (cy - this.cssHeight / 2) / this.worldPx;
    this.scheduleRender();
  }

  toScreen(lon, lat) {
    const mx = lonToMercX(lon);
    const my = latToMercY(lat);
    return {
      x: (mx - this.centerX) * this.worldPx + this.cssWidth / 2,
      y: (my - this.centerY) * this.worldPx + this.cssHeight / 2,
    };
  }

  toWgs84(px, py) {
    const mx = this.centerX + (px - this.cssWidth / 2) / this.worldPx;
    const my = this.centerY + (py - this.cssHeight / 2) / this.worldPx;
    return [mercXToLon(mx), mercYToLat(my)];
  }

  scheduleRender() {
    if (this._rafScheduled) return;
    this._rafScheduled = true;
    requestAnimationFrame(() => {
      this._rafScheduled = false;
      this.render();
    });
  }

  render() {
    const ctx = this.ctx;
    const w = this.cssWidth;
    const h = this.cssHeight;
    if (!w || !h) return;
    const dpr = this.moving && !this.exporting ? 1 : 2;
    if (dpr !== this.dpr) this._sharpen(dpr);

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    ctx.fillStyle = '#f5f6f3';
    ctx.fillRect(0, 0, w, h);
    this.missing = this.loading = false;
    if (this.base === 'overview' || this.saved) {
      if (!drawOverview(ctx, mapScreen(this, w, h))) {
        if (!this.overviewPending && !this.overviewError) {
          this.overviewPending = true;
          overview()
            .catch(() => {
              this.overviewError = true;
            })
            .finally(() => {
              this.overviewPending = false;
              this.scheduleRender();
            });
        }
        if (this.base === 'overview') {
          this.loading = !this.overviewError;
          this.missing = !!this.overviewError;
        }
      }
      if (this.saved) this._drawSaved(ctx, w, h);
    } else if (this.base === 'grid') this._drawBlueprintGrid(ctx, w, h);
    else if (this.base === 'raster') {
      const [west, south, east, north] = this.raster.bounds;
      const a = this.toScreen(west, north),
        b = this.toScreen(east, south);
      ctx.drawImage(this.raster.image, a.x, a.y, b.x - a.x, b.y - a.y);
      this.missing = a.x > 0.1 || a.y > 0.1 || b.x < w - 0.1 || b.y < h - 0.1;
    } else this._drawTiles(ctx, w, h);
    for (const layer of this.layers || []) {
      if (!layer.visible) continue;
      const color = layerColor(layer);
      if (!this._hatches.has(color)) this._hatches.set(color, hatch(ctx, color));
      this._drawFeatures(ctx, layer.features, {
        stroke: color,
        fill: this._hatches.get(color),
        pointFill: color,
        lineWidth: 1.7,
      });
    }
    if (this.showConvexGhost)
      for (const ring of this.ghosts)
        this._drawPolygonOutline(ctx, ring, { stroke: '#465361', lineWidth: 2, dash: [7, 5] });
    if (this.outline) {
      this.rings.forEach((ring, i) =>
        this._drawPolygonOutline(ctx, ring, { stroke: '#fff', lineWidth: 6, fill: '#ff742329' }, this.holes[i]),
      );
      this.rings.forEach((ring, i) =>
        this._drawPolygonOutline(ctx, ring, { stroke: '#df4e13', lineWidth: 3.9 }, this.holes[i]),
      );
      let first = 0;
      for (const ring of this._allRings()) {
        if (this.showVertexNumbers) this._drawVertices(ctx, ring, first);
        first += ring.length;
      }
    }
    if (this.showExcluded)
      this._drawFeatures(ctx, this.excludedFeatures, {
        stroke: '#828282',
        fill: '#82828220',
        pointFill: '#828282',
        lineWidth: 2,
        dash: [5, 5],
      });
    if (this.sites)
      this._drawFeatures(ctx, this.includedFeatures, {
        stroke: this.siteColor,
        fill: this.siteColor + '18',
        pointFill: this.siteColor,
        lineWidth: 3,
        site: true,
      });
    const taken = this.outline ? this._drawRingNames(ctx) : [];
    if (this.sites && this.showNames) this._drawNames(ctx, this.includedFeatures, taken);
    if (!this.exporting) this._drawPicked(ctx);
    this._drawHud(ctx, w, h);
    if (this.measure?.length && !this.exporting)
      this._drawFeatures(ctx, [{ type: 'line', polylines: [this.measure], points: this.measure }], {
        stroke: '#1b2527',
        lineWidth: 3,
        dash: [7, 4],
        pointFill: '#1b2527',
      });
    if (this.tool && this.tool !== 'pan' && !this.exporting && this.canvas.matches(':focus-visible'))
      this._drawCrosshair(ctx, w / 2, h / 2);
    ctx.restore();
    this.callbacks.onRender?.(this);
  }

  // Name each site group above its outline.
  _drawRingNames(ctx) {
    const taken = [];
    ctx.save();
    ctx.font = '700 15px Arial';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    this.ringNames.forEach((name, i) => {
      const spots = (this.rings[i] || []).map((c) => this.toScreen(...c));
      if (!spots.length) return;
      const [left, right] = [Math.min(...spots.map((s) => s.x)), Math.max(...spots.map((s) => s.x))];
      const [top, bottom] = [Math.min(...spots.map((s) => s.y)), Math.max(...spots.map((s) => s.y))];
      if (right < 0 || left > this.cssWidth || bottom < 0 || top > this.cssHeight) return;
      const label = name.length > 42 ? name.slice(0, 41) + '…' : name;
      const width = ctx.measureText(label).width;
      const x = Math.max(6, Math.min(this.cssWidth - width - 6, (left + right - width) / 2));
      const free = (y) => {
        const box = [x - 3, y - 10, x + width + 3, y + 10];
        return y > 10 && y < this.cssHeight - 10 && !taken.some((t) => overlap(t, box)) && box;
      };
      // Above the outline, then below it, then inside its top edge.
      const y = [top - 15, bottom + 15, Math.max(top, 0) + 17].find(free) ?? Math.max(14, top - 15);
      taken.push([x - 3, y - 10, x + width + 3, y + 10]);
      ctx.strokeStyle = '#ffffffee';
      ctx.lineWidth = 5;
      ctx.strokeText(label, x, y);
      ctx.fillStyle = '#a53407';
      ctx.fillText(label, x, y);
    });
    ctx.restore();
    return taken;
  }
  // Features picked for a group, and the loop while it is being drawn.
  _drawPicked(ctx) {
    for (const [color, extra] of [
      ['#ffffff', 5],
      ['#0a7d62', 0],
    ]) {
      ctx.save();
      ctx.strokeStyle = color;
      ctx.lineJoin = ctx.lineCap = 'round';
      for (const f of this.picked) {
        ctx.lineWidth = 5 + extra;
        for (const path of f.polylines) {
          ctx.beginPath();
          this._trace(ctx, path, f.type !== 'line');
          ctx.stroke();
        }
        ctx.lineWidth = 3.5 + extra;
        for (const c of f.points) {
          const { x, y } = this.toScreen(...c);
          ctx.beginPath();
          ctx.arc(x, y, 14, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      ctx.restore();
    }
    if (this.loop?.length > 1)
      this._drawPolygonOutline(ctx, this.loop, {
        stroke: '#0a7d62',
        lineWidth: 2.5,
        dash: [7, 5],
        fill: '#0a7d6224',
      });
  }

  // Marks where Enter places a point when the map is used from the keyboard.
  _drawCrosshair(ctx, x, y) {
    ctx.beginPath();
    for (const [dx, dy] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      ctx.moveTo(x + dx * 5, y + dy * 5);
      ctx.lineTo(x + dx * 19, y + dy * 19);
    }
    for (const [color, width] of [
      ['#fff', 6],
      ['#1b2527', 2.5],
    ]) {
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.stroke();
    }
  }

  _drawBlueprintGrid(ctx, w, h) {
    const targetSpacing = 80;
    const minPx = 0;
    const maxPx = w;
    const [lonLeft, latTop] = this.toWgs84(0, 0);
    const [lonRight, latBottom] = this.toWgs84(w, h);

    const lonSpan = Math.abs(lonRight - lonLeft);
    const latSpan = Math.abs(latTop - latBottom);
    const stepLon = niceRound((lonSpan * targetSpacing) / Math.max(w, 1));
    const stepLat = niceRound((latSpan * targetSpacing) / Math.max(h, 1));

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.fillStyle = 'rgba(100, 116, 139, 0.72)';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';

    if (stepLon > 0 && lonSpan / stepLon < 40) {
      const startLon = Math.floor(Math.min(lonLeft, lonRight) / stepLon) * stepLon;
      const endLon = Math.ceil(Math.max(lonLeft, lonRight) / stepLon) * stepLon;
      for (let lon = startLon; lon <= endLon + 1e-12; lon += stepLon) {
        const pt = this.toScreen(lon, (latTop + latBottom) / 2);
        if (pt.x < minPx || pt.x > maxPx) continue;
        ctx.beginPath();
        ctx.moveTo(pt.x, 0);
        ctx.lineTo(pt.x, h);
        ctx.stroke();
        ctx.fillText(`${lon.toFixed(stepLon < 0.01 ? 4 : 3)}°`, pt.x + 4, 14);
      }
    }

    if (stepLat > 0 && latSpan / stepLat < 40) {
      const startLat = Math.floor(Math.min(latBottom, latTop) / stepLat) * stepLat;
      const endLat = Math.ceil(Math.max(latBottom, latTop) / stepLat) * stepLat;
      for (let lat = startLat; lat <= endLat + 1e-12; lat += stepLat) {
        const pt = this.toScreen((lonLeft + lonRight) / 2, lat);
        if (pt.y < 0 || pt.y > h) continue;
        ctx.beginPath();
        ctx.moveTo(0, pt.y);
        ctx.lineTo(w, pt.y);
        ctx.stroke();
        ctx.fillText(`${lat.toFixed(stepLat < 0.01 ? 4 : 3)}°`, 6, pt.y - 4);
      }
    }
  }

  viewBounds() {
    return [...this.toWgs84(0, this.cssHeight), ...this.toWgs84(this.cssWidth, 0)];
  }

  _drawSaved(ctx, w, h) {
    if (this.prevSet?.tiles !== this.saved.tiles) {
      this.prevSet = this.saved;
      this.savedImages = new Map();
      this.tileBoxes = Object.keys(this.saved.tiles).map((id) => [id, tileBox(id)]);
    }
    const visible = [];
    const draw = (image, [west, south, east, north]) => {
      const a = this.toScreen(west, north),
        b = this.toScreen(east, south);
      ctx.drawImage(image, a.x, a.y, b.x - a.x + 0.35, b.y - a.y + 0.35);
    };
    if (this.legacyImage) {
      visible.push(this.raster.bounds);
      draw(this.raster.image, this.raster.bounds);
    }
    const view = this.viewBounds();
    const keep = new Set();
    for (const [key, box] of this.tileBoxes) {
      const [west, south, east, north] = box;
      if (east < view[0] || west > view[2] || north < view[1] || south > view[3]) continue;
      visible.push(box);
      if (this.worldPx < 33000) continue;
      keep.add(key);
      let image = this.savedImages.get(key);
      if (!image) {
        image = new Image();
        this.savedImages.set(key, image);
        image.onload = image.onerror = () => this.scheduleRender();
        image.src = this.saved.tiles[key];
      }
      if (!image.complete) this.loading = true;
      else if (!image.naturalWidth) this.missing = true;
      else draw(image, box);
    }
    for (const key of this.savedImages.keys()) if (!keep.has(key)) this.savedImages.delete(key);
    if (this.worldPx < 33000) {
      // Show a footprint at continental zoom rather than decoding every tile.
      for (const [w, s, e, n] of this.saved.cells) {
        const a = this.toScreen(w, n),
          b = this.toScreen(e, s);
        ctx.fillStyle = '#096e65ac';
        ctx.fillRect(a.x, a.y, Math.max(4, b.x - a.x), Math.max(4, b.y - a.y));
      }
      this.missing = true;
    } else if (!covers(visible, view)) this.missing = true;
  }
  _loadSample() {
    // Always request the same static assets, even on a hosted copy. Never
    // encode a user-selected viewport in a tile request.
    for (const [z, x, y, width, height] of [
      [14, 2646, 5726, 4, 4],
      [15, 5292, 11452, 8, 6],
    ]) {
      for (let col = x; col < x + width; col++)
        for (let row = y; row < y + height; row++) {
          const img = new Image();
          const entry = { img, loaded: false, failed: false };
          this.tileCache.set([z, col, row].join('/'), entry);
          img.onload = () => {
            entry.loaded = true;
            this.scheduleRender();
          };
          img.onerror = () => {
            entry.failed = true;
            this.scheduleRender();
          };
          img.referrerPolicy = 'no-referrer';
          img.src = './maps/' + [z, col, row].join('-') + '.jpg';
        }
    }
  }
  _drawTiles(ctx, w, h) {
    if (!this.tileCache.size) this._loadSample();
    const zoom = this.worldPx < 5e6 ? 14 : 15;
    const numTiles = Math.pow(2, zoom);
    const tileScreenPx = this.worldPx / numTiles;

    const topLeftMx = this.centerX - w / 2 / this.worldPx;
    const topLeftMy = this.centerY - h / 2 / this.worldPx;
    const botRightMx = this.centerX + w / 2 / this.worldPx;
    const botRightMy = this.centerY + h / 2 / this.worldPx;

    const xMin = Math.floor(topLeftMx * numTiles);
    const xMax = Math.floor(botRightMx * numTiles);
    const yMin = Math.max(0, Math.floor(topLeftMy * numTiles));
    const yMax = Math.min(numTiles - 1, Math.floor(botRightMy * numTiles));

    for (let ty = yMin; ty <= yMax; ty++) {
      for (let tx = xMin; tx <= xMax; tx++) {
        const entry = this.tileCache.get([zoom, tx, ty].join('/'));
        const sx = (tx / numTiles - this.centerX) * this.worldPx + w / 2;
        const sy = (ty / numTiles - this.centerY) * this.worldPx + h / 2;

        if (!entry) {
          this.missing = true;
          continue;
        }
        if (entry.loaded) {
          ctx.drawImage(entry.img, sx, sy, tileScreenPx + 0.5, tileScreenPx + 0.5);
        } else {
          if (entry.failed) this.missing = true;
          else this.loading = true;
          ctx.fillStyle = '#edf0ec';
          ctx.fillRect(sx, sy, tileScreenPx, tileScreenPx);
        }
      }
    }

    ctx.fillStyle = '#ffffff18';
    ctx.fillRect(0, 0, w, h);
  }

  _getMercCoords(coordArray) {
    let cached = this._mercCache.get(coordArray);
    if (cached && cached.length === coordArray.length * 2) {
      return cached;
    }
    const buf = new Float64Array(coordArray.length * 2);
    for (let i = 0; i < coordArray.length; i++) {
      buf[i * 2] = lonToMercX(coordArray[i][0]);
      buf[i * 2 + 1] = latToMercY(coordArray[i][1]);
    }
    this._mercCache.set(coordArray, buf);
    return buf;
  }

  // Add a path in screen space, skipping vertices too close to tell apart.
  _trace(ctx, coords, close = false) {
    const merc = this._getMercCoords(coords);
    const wp = this.worldPx;
    const ox = this.cssWidth / 2 - this.centerX * wp;
    const oy = this.cssHeight / 2 - this.centerY * wp;
    let px, py;
    for (let i = 0; i < merc.length; i += 2) {
      const sx = merc[i] * wp + ox;
      const sy = merc[i + 1] * wp + oy;
      if (i === 0) ctx.moveTo(sx, sy);
      else if (i < merc.length - 2 && Math.abs(sx - px) + Math.abs(sy - py) < 0.35) continue;
      else ctx.lineTo(sx, sy);
      px = sx;
      py = sy;
    }
    if (close) ctx.closePath();
  }

  // Each outline followed by its hollows.
  _allRings() {
    return this.rings.flatMap((ring, i) => [ring, ...(this.holes[i] || [])]);
  }

  _drawPolygonOutline(ctx, ringWgs84, style, holes = []) {
    ctx.save();
    ctx.beginPath();
    for (const ring of [ringWgs84, ...holes]) this._trace(ctx, ring, true);
    if (style.fill) {
      ctx.fillStyle = style.fill;
      ctx.fill('evenodd');
    }
    if (style.dash) ctx.setLineDash(style.dash);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  _featureBounds(f) {
    let box = this._boundsCache.get(f);
    if (box) return box;
    box = [Infinity, Infinity, -Infinity, -Infinity];
    for (const coords of [f.points, ...f.polylines]) {
      const merc = this._getMercCoords(coords);
      for (let i = 0; i < merc.length; i += 2) {
        box[0] = Math.min(box[0], merc[i]);
        box[1] = Math.min(box[1], merc[i + 1]);
        box[2] = Math.max(box[2], merc[i]);
        box[3] = Math.max(box[3], merc[i + 1]);
      }
    }
    this._boundsCache.set(f, box);
    return box;
  }
  // Large reference layers often extend well past the sheet. Leave a margin
  // for symbols and line widths that reach in from outside.
  _inView(f) {
    const [west, north, east, south] = this._featureBounds(f);
    const dx = (this.cssWidth / 2 + 14) / this.worldPx;
    const dy = (this.cssHeight / 2 + 14) / this.worldPx;
    return (
      east >= this.centerX - dx &&
      west <= this.centerX + dx &&
      south >= this.centerY - dy &&
      north <= this.centerY + dy
    );
  }

  _drawFeatures(ctx, features, style) {
    ctx.save();
    if (style.dash) ctx.setLineDash(style.dash);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const f of features) {
      if (!this._inView(f)) continue;
      if (f.type === 'polygon' || f.type === 'overlay') {
        for (const [idx, outer] of f.polylines.entries()) {
          ctx.beginPath();
          for (const ring of [outer, ...(f.holes?.[idx] || [])]) {
            if (ring.length > 1) this._trace(ctx, ring, true);
          }
          if (style.fill) {
            ctx.fillStyle = style.fill;
            ctx.fill('evenodd');
          }
          ctx.stroke();
        }
      } else if (f.type === 'line') {
        for (const line of f.polylines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          this._trace(ctx, line);
          ctx.stroke();
        }
      }

      if (f.points.length > 0) {
        ctx.fillStyle = style.pointFill;
        for (const [lon, lat] of f.points) {
          const { x, y } = this.toScreen(lon, lat);
          ctx.beginPath();
          ctx.arc(x, y, style.site ? 8.5 : 5, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = style.site ? 3 : 1.4;
          ctx.stroke();
          ctx.strokeStyle = style.stroke;
          ctx.lineWidth = style.lineWidth;
        }
      }
    }
    ctx.restore();
  }

  // Name the site features. A label moves around its feature to avoid others,
  // and is left off when no position is free.
  _drawNames(ctx, features, taken = []) {
    const visible = features.filter((f) => f.name && this._inView(f)).slice(0, 300);
    for (const f of visible)
      for (const c of f.points) {
        const { x, y } = this.toScreen(...c);
        taken.push([x - 9, y - 9, x + 9, y + 9]);
      }
    ctx.save();
    ctx.font = '600 14px Arial';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    for (const f of visible) {
      const label = f.name.length > 42 ? f.name.slice(0, 41) + '…' : f.name;
      const width = ctx.measureText(label).width;
      const { x, y } = this._labelAnchor(f);
      const spots =
        f.type === 'point'
          ? [
              [x + 14, y],
              [x - 14 - width, y],
              [x - width / 2, y - 20],
              [x - width / 2, y + 20],
            ]
          : [
              [x - width / 2, y],
              [x - width / 2, y - 18],
              [x - width / 2, y + 18],
            ];
      for (const [left, middle] of spots) {
        const box = [left - 2, middle - 9, left + width + 2, middle + 9];
        if (box[0] < 4 || box[1] < 4 || box[2] > this.cssWidth - 4 || box[3] > this.cssHeight - 4) continue;
        if (taken.some((t) => overlap(t, box))) continue;
        taken.push(box);
        ctx.strokeStyle = '#ffffffe8';
        ctx.lineWidth = 4;
        ctx.strokeText(label, left, middle);
        ctx.fillStyle = '#17262b';
        ctx.fillText(label, left, middle);
        break;
      }
    }
    ctx.restore();
  }
  _labelAnchor(f) {
    if (f.type === 'point') return this.toScreen(...f.points[0]);
    if (f.type !== 'line') {
      const [west, north, east, south] = this._featureBounds(f);
      return this.toScreen(mercXToLon((west + east) / 2), mercYToLat((north + south) / 2));
    }
    // Halfway along the longest part of a line.
    let path = [],
      total = -1;
    for (const line of f.polylines) {
      const points = line.map((c) => this.toScreen(...c));
      const length = points.reduce(
        (n, b, i) => n + (i ? Math.hypot(b.x - points[i - 1].x, b.y - points[i - 1].y) : 0),
        0,
      );
      if (length > total) [path, total] = [points, length];
    }
    let left = total / 2;
    for (let i = 1; i < path.length; i++) {
      const [a, b] = [path[i - 1], path[i]];
      const d = Math.hypot(b.x - a.x, b.y - a.y);
      if (d >= left && d) return { x: a.x + ((b.x - a.x) * left) / d, y: a.y + ((b.y - a.y) * left) / d };
      left -= d;
    }
    return path[0];
  }

  // Hover counts vertices across all rings, so each ring starts at `first`.
  _drawVertices(ctx, ringWgs84, first = 0) {
    const merc = this._getMercCoords(ringWgs84);
    const wp = this.worldPx;
    const ox = this.cssWidth / 2 - this.centerX * wp;
    const oy = this.cssHeight / 2 - this.centerY * wp;

    ctx.save();
    const n = ringWgs84.length;
    const baseRadius = n > 120 ? 2.4 : n > 50 ? 3.2 : 4.2;
    const baseStroke = n > 120 ? 1.3 : 2;
    const labelStep = n > 80 ? Math.ceil(n / 40) : 1;

    for (let i = 0; i < n; i++) {
      const sx = merc[i * 2] * wp + ox;
      const sy = merc[i * 2 + 1] * wp + oy;
      const isHovered = !this.exporting && first + i === this.hoveredVertexIdx;
      const radius = isHovered ? 6.5 : baseRadius;

      ctx.beginPath();
      ctx.arc(sx, sy, radius, 0, Math.PI * 2);
      ctx.fillStyle = isHovered ? '#1d4ed8' : '#ffffff';
      ctx.fill();
      ctx.lineWidth = isHovered ? 2.5 : baseStroke;
      ctx.strokeStyle = '#2563eb';
      ctx.stroke();

      if (isHovered || (this.showVertexNumbers && i % labelStep === 0)) {
        ctx.font = '600 11px system-ui, sans-serif';
        const [lon, lat] = ringWgs84[i];
        const label = isHovered ? `#${i + 1}: ${lat.toFixed(6)}, ${lon.toFixed(6)}` : `${i + 1}`;
        if (isHovered) {
          const tw = ctx.measureText(label).width;
          const bx = Math.min(this.cssWidth - tw - 16, sx + 10);
          const by = Math.max(26, sy - 10);
          ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
          ctx.beginPath();
          ctx.roundRect(bx - 6, by - 14, tw + 12, 20, 4);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.fillText(label, bx, by);
        } else {
          ctx.fillStyle = '#1e3a8a';
          ctx.fillText(label, sx + 7, sy - 6);
        }
      }
    }
    ctx.restore();
  }

  _drawHud(ctx, w, h) {
    // Dynamic Scale Bar (bottom-left)
    const centerLat = mercYToLat(this.centerY);
    const metersPerWorldPx = (40075016.686 * Math.cos((centerLat * Math.PI) / 180)) / this.worldPx;
    const targetMeters = Math.max(0.1, metersPerWorldPx * 110);

    let barLabel = '';
    let barPx = 80;
    if (this.unitSystem === 'imperial') {
      const targetFeet = targetMeters / METERS_PER_FOOT;
      if (targetFeet >= 5280 * 0.5) {
        const miles = niceRound(targetFeet / 5280);
        barPx = (miles * 5280 * METERS_PER_FOOT) / metersPerWorldPx;
        barLabel = `${miles} mi`;
      } else {
        const feet = niceRound(targetFeet);
        barPx = (feet * METERS_PER_FOOT) / metersPerWorldPx;
        barLabel = `${feet >= 1000 ? feet.toLocaleString() : feet} ft`;
      }
    } else {
      if (targetMeters >= 1000) {
        const km = niceRound(targetMeters / 1000);
        barPx = (km * 1000) / metersPerWorldPx;
        barLabel = `${km} km`;
      } else {
        const m = niceRound(targetMeters);
        barPx = m / metersPerWorldPx;
        barLabel = `${m} m`;
      }
    }

    ctx.save();
    ctx.font = '600 14px Arial';
    ctx.fillStyle = '#ffffffed';
    ctx.fillRect(17, h - 65, barPx + 26, 48);
    ctx.fillStyle = ctx.strokeStyle = '#222e34';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(30, h - 34, barPx, 6);
    ctx.fillRect(30, h - 34, barPx / 2, 6);
    ctx.fillText('0', 27, h - 41);
    ctx.textAlign = 'right';
    ctx.fillText(barLabel, 32 + barPx, h - 41);
    ctx.translate(w - 47, 54);
    ctx.textAlign = 'center';
    ctx.font = 'bold 19px Arial';
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#fff';
    ctx.strokeText('N', 0, -12);
    ctx.fillText('N', 0, -12);
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.lineTo(15, 40);
    ctx.lineTo(0, 31);
    ctx.lineTo(-15, 40);
    ctx.closePath();
    ctx.stroke();
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.moveTo(0, 3);
    ctx.lineTo(11, 35);
    ctx.lineTo(0, 28);
    ctx.fill();
    ctx.restore();
  }

  _bindEvents() {
    const getPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return {
        x: ((e.clientX - rect.left) * this.cssWidth) / rect.width,
        y: ((e.clientY - rect.top) * this.cssHeight) / rect.height,
      };
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const pos = getPos(e);
      if (this.tool !== 'pan' && this.tool) {
        // Only a primary click or tap places a point. A right click or a
        // second finger must not add site geometry.
        if (!e.isPrimary || e.button !== 0) return;
        if (this.tool === 'group') this.loop = [this.toWgs84(pos.x, pos.y)];
        else this.callbacks.onPlace?.(this.toWgs84(pos.x, pos.y));
        return;
      }
      this.pointers.set(e.pointerId, pos);
      if (this.pointers.size === 1) {
        this.isDragging = true;
        this.lastPan = pos;
        this.canvas.style.cursor = 'grabbing';
      } else if (this.pointers.size === 2) {
        this.isDragging = false;
        const pts = [...this.pointers.values()];
        this.lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const pos = getPos(e);
      if (this.loop && e.isPrimary) {
        const last = this.toScreen(...this.loop.at(-1));
        if (Math.hypot(last.x - pos.x, last.y - pos.y) < 4) return;
        this.loop.push(this.toWgs84(pos.x, pos.y));
        this.scheduleRender();
        return;
      }
      if (this.pointers.has(e.pointerId)) {
        this.pointers.set(e.pointerId, pos);
      }

      if (this.pointers.size === 2) {
        const pts = [...this.pointers.values()];
        const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        if (this.lastPinchDist && d > 0) {
          const factor = d / this.lastPinchDist;
          const mid = {
            x: 0.5 * (pts[0].x + pts[1].x),
            y: 0.5 * (pts[0].y + pts[1].y),
          };
          this._glide();
          this.zoomBy(factor, mid);
        }
        this.lastPinchDist = d;
        return;
      }

      if (this.isDragging && this.lastPan) {
        const dx = pos.x - this.lastPan.x;
        const dy = pos.y - this.lastPan.y;
        this.centerX -= dx / this.worldPx;
        this.centerY -= dy / this.worldPx;
        this.lastPan = pos;
        this._glide();
        this.scheduleRender();
        return;
      }

      // Hover readout + vertex highlight
      const [lon, lat] = this.toWgs84(pos.x, pos.y);
      this.cursorWgs84 = [lon, lat];
      if (this.callbacks.onHoverCoords) {
        this.callbacks.onHoverCoords(lat, lon);
      }

      let foundIdx = -1;
      if (this.showVertexNumbers) {
        let bestDist = 11;
        this._allRings().flat().forEach((c, i) => {
          const v = this.toScreen(...c);
          const d = Math.hypot(v.x - pos.x, v.y - pos.y);
          if (d < bestDist) {
            bestDist = d;
            foundIdx = i;
          }
        });
      }
      if (foundIdx !== this.hoveredVertexIdx) {
        this.hoveredVertexIdx = foundIdx;
        this.canvas.style.cursor = foundIdx >= 0 ? 'pointer' : 'grab';
        this.scheduleRender();
      }
    });

    const endPointer = (e) => {
      if (this.loop && e.isPrimary) {
        const { loop } = this;
        this.loop = null;
        this.scheduleRender();
        if (e.type === 'pointercancel') return;
        // A click can wobble by a few pixels.
        if (loop.length < 4) this.callbacks.onPlace?.(loop[0]);
        else this.callbacks.onLoop?.(loop.map((c) => this.toScreen(...c)));
        return;
      }
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.lastPinchDist = null;
      if (this.pointers.size === 1) {
        // Continue panning with the finger that stays down after a pinch.
        this.isDragging = true;
        this.lastPan = [...this.pointers.values()][0];
      }
      if (this.pointers.size === 0) {
        this.isDragging = false;
        this.lastPan = null;
        this.canvas.style.cursor = this.hoveredVertexIdx >= 0 ? 'pointer' : 'grab';
      }
    };

    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        // One mouse notch is about 100 px. Trackpads send many small steps, and
        // a trackpad pinch arrives as smaller steps with the Ctrl flag.
        const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
        const step = Math.max(-300, Math.min(300, pixels));
        this._glide();
        this.zoomBy(Math.exp(-step * (e.ctrlKey ? 0.008 : 0.00166)), getPos(e));
      },
      { passive: false },
    );

    this.canvas.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const placing = this.tool && this.tool !== 'pan';
      if (arrows[e.key]) {
        // Shift takes small steps so a point can be placed precisely.
        const px = e.shiftKey ? 4 : 80;
        this.centerX += (arrows[e.key][0] * px) / this.worldPx;
        this.centerY += (arrows[e.key][1] * px) / this.worldPx;
      } else if (e.key === '+' || e.key === '=') this.zoomBy(1.4);
      else if (e.key === '-') this.zoomBy(1 / 1.4);
      else if (e.key === '0') this.fitToBounds();
      else if (e.key === 'Enter' && placing) {
        if (!e.repeat) this.callbacks.onPlace?.(this.toWgs84(this.cssWidth / 2, this.cssHeight / 2));
      } else if (e.key === 'Backspace' && this.tool === 'measure') this.measure = this.measure.slice(0, -1);
      else return;
      e.preventDefault();
      this.scheduleRender();
    });
    this.canvas.addEventListener('focus', () => this.scheduleRender());
    this.canvas.addEventListener('blur', () => this.scheduleRender());

    this.canvas.addEventListener('dblclick', (e) => {
      const pos = getPos(e);
      if (this.tool === 'pan') this.zoomBy(1.6, pos);
    });
  }
}

const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
export function hatch(ctx, color) {
  const tile = document.createElement('canvas');
  tile.width = tile.height = 10;
  const pen = tile.getContext('2d', steady);
  pen.fillStyle = color + '41';
  pen.fillRect(0, 0, 10, 10);
  pen.strokeStyle = color + 'b0';
  pen.lineWidth = 1.6;
  pen.beginPath();
  for (let i = -10; i <= 10; i += 10) {
    pen.moveTo(i, 10);
    pen.lineTo(i + 10, 0);
  }
  pen.stroke();
  return ctx.createPattern(tile, 'repeat');
}
