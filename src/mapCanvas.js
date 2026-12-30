import { screen as mapScreen, drawOverview, overview, fitView, fillView, envelope, usa } from './overview.js';
import { tileBox } from './cells.js';
import { covers } from './catalog.js';
/**
 * Interactive HTML5 Canvas spatial viewer for KMZ features & generated bounding polygons.
 * Uses Web Mercator projection, retina DPR scaling, cursor-centered wheel zoom,
 * drag and glide, box zoom, touch pinch, scale bar, north arrow, vertex coordinate
 * hover tooltips, and bundled sample tiles or a local basemap image.
 */

import { layerLook } from './layers.js';
import { areaFill, dashes, drawMarker, inkOf, lookOf, markerRadius, markerReach, strokeWidth } from './symbols.js';
import { METERS_PER_FOOT, ringList } from './geo.js';
import { featureAt } from './groups.js';
import { pointInPolygon } from './geometry.js';
import { joined, makePath, nowhere, outside, stretches, walk } from './paths.js';

// Draw on the processor. A site can hold thousands of lines, which overloads a
// weak graphics chip, and a graphics crash would erase the map.
export const steady = { willReadFrequently: true };
// Above this much work, draw at half sharpness while the map moves. Each line on
// screen counts as one, and each feature as ten.
const heavy = 10000;
// Above this much work, keep the drawn layers and slide them along with the map.
const busy = 1500;
// How long to spend on the next picture of the layers in each frame, in milliseconds.
const patience = 4;
// The surroundings: how many times as wide as the map, and how sharp.
const wide = { reach: 3, sharp: 0.5 };
// The bundled images of the sample, as [west, north, across, down] for each zoom.
const sample = { 14: [2646, 5726, 4, 4], 15: [5292, 11452, 8, 6] };
// The size of its tiles, in pixels. A tile is the least that is drawn at once, so the
// more there is to draw, the smaller they are.
const tileFor = (work) => Math.max(70, Math.min(180, 180 * Math.sqrt(20000 / work)));
// How far a symbol or a wide line can reach past its place, in pixels.
const margin = 24;
const reducedMotion = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

// The farthest and closest zoom.
const inRange = (px) => Math.max(256, Math.min(256 * 2 ** 23, px));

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

// Kinds of features in a layer can have looks of their own.
const lookIn = (layer, f) => (f && layer.lookOf ? layer.lookOf(f) : layerLook(layer));

export class MapCanvas {
  /**
   * @param {HTMLCanvasElement} canvas
   * @param {object} callbacks onMove (the view changed), onHoverCoords, onHitPoint (the key of the site point
   *   at a spot, or ''), onHit (which outline is there, or -1), onSelectPoint, onSelect (the id of a clicked
   *   outline), onSelectNone, onPlace, onLoop and onRender
   */
  constructor(canvas, callbacks = {}, still = false) {
    this.canvas = canvas;
    // Drawn on request only, for exports and thumbnails.
    this.still = still;
    // Canvas pixels for each unit, when the map is not moving.
    this.sharp = 2;
    // A figure whose framing is held still.
    this.locked = false;
    this.showScale = this.showNorth = true;
    // Boxes the automatic names stay out of.
    this.avoid = [];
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
    this.ringIds = [];
    this.picked = [];
    this.loop = null;
    // A rectangle to zoom to, while it is being drawn.
    this.box = null;
    // How the site features and each outline look.
    this.siteLook = lookOf('site');
    this.ringLooks = [];
    // Where each outline's name was drawn, so the name can be clicked.
    this.nameBoxes = [];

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
    this.press = null;
    this.pinch = null;
    this.hoverRing = -1;
    this.hoverPoint = '';
    // The layer features under the mouse, on top first, each with its layer.
    this.hoverOver = [];
    // Space held over the map pans with any tool.
    this.spaceHeld = false;
    this._motion = null;

    // Only the bundled sample is tiled.
    this.tileCache = new Map();
    this._paths = new WeakMap();
    // How much the last frame had to draw, and how much of that was layers.
    this.work = this.layerWork = 0;
    // The layers as last drawn, on a canvas of their own. During a zoom there can also
    // be an older picture under it, the next one, and a canvas to draw on.
    this._kept = this._under = this._next = this._spare = null;
    // The surroundings at half sharpness, for the edges when a zoom out begins.
    this._wide = null;
    // The view that a zoom will end with, and the way that the last one went.
    this.zoomTo = null;
    this._lastPx = 0;
    this._outward = false;
    this._boundsCache = new WeakMap();
    this._fills = new Map();
    this._rafScheduled = false;

    if (!still) this._bindEvents();
    this.resize(1056, 680);
  }

  setData({ includedFeatures = [], excludedFeatures = [], rings = [], ghosts = [], holes = [] }) {
    this.includedFeatures = includedFeatures;
    this.excludedFeatures = excludedFeatures;
    this.rings = ringList(rings);
    this.ghosts = ringList(ghosts);
    this.holes = holes;
    this.hoveredVertexIdx = this.hoverRing = -1;
    this.hoverPoint = '';
    this.scheduleRender();
  }
  // Show a site feature somewhere else while it is being moved. Says whether it was there.
  swapFeature(was, now) {
    const i = this.includedFeatures.indexOf(was);
    if (i < 0) return false;
    this.includedFeatures[i] = now;
    this._glide();
    this.scheduleRender();
    return true;
  }

  setOptions(opts) {
    if ('saved' in opts && opts.saved?.tiles !== this.prevSet?.tiles) {
      this.prevSet = null;
      this.savedImages?.clear();
    }
    Object.assign(this, opts);
    if ('layers' in opts) {
      this.hoverOver = [];
      this._kept = this._under = this._next = this._wide = null;
    }
    if (this.hoverRing >= this.rings.length) this.hoverRing = -1;
    this._cursor();
    this.scheduleRender();
  }

  resize(width, height) {
    this.cssWidth = width;
    this.cssHeight = height;
    this._sharpen(this.sharp);
    this.scheduleRender();
  }
  _sharpen(dpr) {
    this.dpr = dpr;
    this.canvas.width = this.cssWidth * dpr;
    this.canvas.height = this.cssHeight * dpr;
  }
  // Keep a large project smooth while it is dragged or zoomed.
  _glide() {
    if (this.work < busy) return;
    this.gliding = true;
    this.moving ||= this.work >= heavy;
    clearTimeout(this._settle);
    this._settle = setTimeout(() => {
      this.gliding = this.moving = false;
      this.scheduleRender();
    }, 180);
  }

  // Move the map a little on every frame until `step` returns false. `step`
  // takes the milliseconds since the last frame.
  _animate(step) {
    const running = this._motion;
    this._motion = step;
    if (running) return;
    let last = performance.now();
    const tick = (now) => {
      const more = this._motion?.(Math.min(50, Math.max(1, now - last)));
      last = now;
      if (!more) {
        this._motion = null;
        return this.scheduleRender();
      }
      this._glide();
      this.render();
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  // Anything that sets the view ends a movement that is still under way.
  stop() {
    this._motion &&= () => false;
    this.zoomLeft = 0;
    this.zoomTo = null;
  }
  // Zoom smoothly. Steps that arrive while the map still moves add up.
  glideZoom(factor, anchor = null) {
    if (reducedMotion?.matches) return this.zoomBy(factor, anchor);
    if (!this.zoomLeft) this.stop();
    this.zoomLeft = (this.zoomLeft || 0) + Math.log(factor);
    const { centerX, centerY, worldPx } = this;
    this._zoom(Math.exp(this.zoomLeft), anchor);
    this.zoomTo = { centerX: this.centerX, centerY: this.centerY, worldPx: this.worldPx };
    Object.assign(this, { centerX, centerY, worldPx });
    this._animate((ms) => {
      const done = Math.abs(this.zoomLeft) < 0.004;
      const part = done ? this.zoomLeft : this.zoomLeft * (1 - Math.exp(-ms / 60));
      const before = this.worldPx;
      this._zoom(Math.exp(part), anchor);
      // The closest and farthest zoom end it early.
      this.zoomLeft = done || this.worldPx === before ? 0 : this.zoomLeft - part;
      if (!this.zoomLeft) this.zoomTo = null;
      return !!this.zoomLeft;
    });
  }
  // Carry on in the direction of a drag that was released while moving.
  _fling(trail, now) {
    const last = trail.at(-1),
      first = trail.find((t) => last.t - t.t < 90);
    if (reducedMotion?.matches || !last || now - last.t > 50 || last.t - first.t < 8) return;
    let [vx, vy] = [last.x - first.x, last.y - first.y].map((d) => d / (last.t - first.t));
    const speed = Math.hypot(vx, vy);
    if (speed < 0.25) return;
    const cap = Math.min(1, 3 / speed);
    [vx, vy] = [vx * cap, vy * cap];
    this.stop();
    this._animate((ms) => {
      this._panBy(vx * ms, vy * ms);
      const slow = Math.exp(-ms / 210);
      [vx, vy] = [vx * slow, vy * slow];
      return Math.hypot(vx, vy) > 0.02;
    });
  }
  _panBy(dx, dy) {
    this.centerX -= dx / this.worldPx;
    this.centerY -= dy / this.worldPx;
  }

  showBox(box, pad = 0.93) {
    this.stop();
    Object.assign(this, fitView(box, this.cssWidth, this.cssHeight, pad));
    this.worldPx = inRange(this.worldPx);
    this.scheduleRender();
  }
  frameCells(boxes) {
    this.stop();
    const outer = envelope(boxes);
    if (!covers(boxes, outer)) return this.showBox(outer);
    Object.assign(this, fillView(outer, this.cssWidth, this.cssHeight));
    this.scheduleRender();
  }
  fitToBounds() {
    this.stop();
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
    this.stop();
    this._zoom(factor, anchorPx);
    this.scheduleRender();
  }
  _zoom(factor, anchorPx) {
    const cx = anchorPx ? anchorPx.x : this.cssWidth / 2;
    const cy = anchorPx ? anchorPx.y : this.cssHeight / 2;

    const beforeMx = this.centerX + (cx - this.cssWidth / 2) / this.worldPx;
    const beforeMy = this.centerY + (cy - this.cssHeight / 2) / this.worldPx;

    const nextWorldPx = Math.max(256, Math.min(256 * Math.pow(2, 23), this.worldPx * factor));
    this.worldPx = nextWorldPx;

    this.centerX = beforeMx - (cx - this.cssWidth / 2) / this.worldPx;
    this.centerY = beforeMy - (cy - this.cssHeight / 2) / this.worldPx;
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

  // Set the view without counting it as a move by the user.
  setView({ centerX, centerY, worldPx }) {
    this.stop();
    Object.assign(this, { centerX, centerY, worldPx });
    this.seen = this._viewKey();
    this.scheduleRender();
  }
  _viewKey() {
    return [this.centerX, this.centerY, this.worldPx].join();
  }
  scheduleRender() {
    if (this.still || this._rafScheduled) return;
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
    const key = this._viewKey();
    if (key !== this.seen) {
      this.seen = key;
      this.callbacks.onMove?.(this);
    }
    const dpr = this.moving && !this.exporting ? 1 : this.sharp;
    if (dpr !== this.dpr) this._sharpen(dpr);

    this.work = 0;
    this._window = this._windowOf(0, 0, w, h);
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
    this._drawLayers(ctx);
    if (this.hoverOver.length && !this.exporting) this._drawHovered(ctx, this.hoverOver[0]);
    if (this.showConvexGhost)
      for (const ring of this.ghosts)
        this._drawPolygonOutline(ctx, ring, { stroke: '#465361', lineWidth: 2, dash: [7, 5] });
    if (this.outline) {
      const looks = this.rings.map((_, i) => this._styleOf(this.ringLooks[i] || lookOf('area')));
      this.rings.forEach((ring, i) => {
        const { fill, lineWidth, stroke } = looks[i];
        // A glow in its own color marks the outline that a click would open.
        if (i === this.hoverRing && !this.exporting)
          this._drawPolygonOutline(ctx, ring, { stroke: stroke + '70', lineWidth: lineWidth + 11 }, this.holes[i]);
        this._drawPolygonOutline(ctx, ring, { stroke: '#fff', lineWidth: lineWidth + 2.1, fill }, this.holes[i]);
      });
      this.rings.forEach((ring, i) =>
        this._drawPolygonOutline(ctx, ring, { ...looks[i], fill: null }, this.holes[i]),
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
      this._drawFeatures(ctx, this.includedFeatures, { ...this._styleOf(this.siteLook), edge: 3 });
    if (!this.outline) this.nameBoxes = [];
    const taken = this.outline ? this._drawRingNames(ctx) : [...this.avoid];
    if (this.sites && this.showNames) this._drawNames(ctx, this.includedFeatures, taken);
    if (!this.exporting) this._drawPicked(ctx);
    if (this.box && !this.exporting) this._drawBox(ctx);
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

  _drawLayers(ctx) {
    // The kept picture can be of where a zoom will end. Only one of this view tells
    // whether there is little enough here to draw directly.
    const here = !this._kept || (!this.zoomTo && this._matches(this._kept, this));
    if (this.still || this.exporting || (here && this.layerWork < busy)) {
      const before = this.work;
      this._paintLayers(ctx);
      this.layerWork = this.work - before;
      this._kept = this._under = this._next = this._spare = this._wide = null;
      // Have a picture ready before the map moves.
      if (this.layerWork >= busy && !this.exporting) this.scheduleRender();
      return;
    }
    this._keepUp();
    this.work += this.layerWork;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const spot = this._spotOf(this._kept);
    const edges = this._share(this._kept) < 1 && this._edges();
    if (edges) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, this.canvas.width, this.canvas.height);
      ctx.rect(...spot);
      ctx.clip('evenodd');
      ctx.drawImage(edges.canvas, ...this._spotOf(edges));
      ctx.restore();
    }
    ctx.drawImage(this._kept.canvas, ...spot);
    ctx.restore();
  }
  // What to show where the kept picture does not reach. Zooming in, that is the one
  // before it. Zooming out, it is the surroundings, or the next picture once enough of
  // its tiles are ready.
  _edges() {
    const shown = (pic) => this._share(pic) * (1 - pic.tiles.length / pic.count);
    return [this._under, this._wide, this._next].filter(Boolean).reduce((best, pic) => (best && shown(best) >= shown(pic) ? best : pic), null);
  }
  _paintLayers(ctx) {
    for (const layer of this.layers || []) if (layer.visible) this._drawLayer(ctx, this._runs(layer), layer.clip);
  }
  // Where a picture of the layers goes on the canvas, in whole pixels.
  _spotOf({ canvas, centerX, centerY, worldPx, dpr }) {
    const { width, height } = this.canvas;
    const k = (this.worldPx * this.dpr) / (worldPx * dpr);
    const [w, h] = [canvas.width * k, canvas.height * k];
    const x = width / 2 + (centerX - this.centerX) * this.worldPx * this.dpr - w / 2;
    const y = height / 2 + (centerY - this.centerY) * this.worldPx * this.dpr - h / 2;
    const [left, top] = [Math.round(x), Math.round(y)];
    return [left, top, Math.round(x + w) - left, Math.round(y + h) - top];
  }

  // Have a picture of the layers for this view. Panning slides the kept one. Zooming
  // stretches it, while the next one is drawn a few tiles a frame for where the zoom
  // will end. That keeps every frame short, however much the layers hold.
  _keepUp() {
    const { layers, sharp, cssWidth, cssHeight } = this;
    const fits = (pic, dpr, reach) => pic?.layers === layers && pic.dpr === dpr && pic.cssWidth === cssWidth * reach && pic.cssHeight === cssHeight * reach;
    const usable = (pic) => fits(pic, sharp, 1);
    if (!fits(this._wide, wide.sharp, wide.reach)) this._wide = null;
    if (!usable(this._next)) this._next = null;
    if (!usable(this._under)) this._under = null;
    const now = { centerX: this.centerX, centerY: this.centerY, worldPx: this.worldPx };
    if (!usable(this._kept) || this._far(this._kept)) {
      // Nothing on hand comes close to this view.
      this._under = this._next = null;
      this._kept = this._pictureOf(now, sharp, { spare: this._kept?.canvas, whole: true });
      this._finish(this._kept);
      this.layerWork = this._kept.work;
      return this._lookAround();
    }
    // Up to half a pixel off is fine on the move. A map at rest is drawn exactly.
    if (this._slide(this._kept) && !this.zoomTo && (this.gliding || this._matches(this._kept, now))) {
      this._under = this._next = null;
      return this._lookAround();
    }
    const goal = this._goal(now);
    if (!this._next && goal && !this._matches(this._kept, goal)) {
      this._next = this._pictureOf(goal, sharp, { spare: this._spare });
      this._spare = null;
    }
    if (!this._next) return;
    if (this._finish(this._next, patience)) {
      // Of the two older pictures, the one that shows more stays for the edges.
      const [more, less] = this._under && this._share(this._under) > this._share(this._kept) ? [this._under, this._kept] : [this._kept, this._under];
      this._under = more;
      this._spare = less?.canvas;
      this._kept = this._next;
      this.layerWork = this._kept.work;
      this._next = null;
      this._slide(this._kept);
    }
    // It is of no more use once the kept picture fills the map, or shows as much.
    if (this._under && this._share(this._kept) >= this._share(this._under)) {
      this._spare = this._under.canvas;
      this._under = null;
    }
    // Go on until the picture is the one this view needs. A zoom under way draws each
    // frame by itself.
    if (this._next || !this._matches(this._kept, now)) {
      if (!this._motion) this.scheduleRender();
    } else this._lookAround();
  }
  // Draw the surroundings a little at a time while the map is still, unless those on
  // hand reach far enough. Moving the map puts it off.
  _lookAround() {
    clearTimeout(this._idle);
    const pic = this._wide;
    if (pic) {
      const k = pic.worldPx / this.worldPx;
      const [x, y, w, h] = this._spotOf(pic);
      const { width, height } = this.canvas;
      const near = k < 1.5 && x < -width / 3 && y < -height / 3 && x + w > (width * 4) / 3 && y + h > (height * 4) / 3;
      if (!near) this._wide = null;
      else if (!pic.tiles.length) return;
    }
    const step = () => {
      if (this.gliding || this._motion || !this._kept) return;
      const { centerX, centerY, worldPx } = this;
      this._wide ||= this._pictureOf({ centerX, centerY, worldPx }, wide.sharp, { reach: wide.reach, spare: pic?.canvas });
      if (!this._finish(this._wide, patience)) this._idle = setTimeout(step, 12);
    };
    this._idle = setTimeout(step, 250);
  }
  // The view to draw next, or null while the kept picture will do. A pinch can end
  // anywhere, so while it zooms out the next picture reaches past the edges.
  _goal(now) {
    if (now.worldPx !== this._lastPx) this._outward = now.worldPx < this._lastPx;
    this._lastPx = now.worldPx;
    if (this.zoomTo || !this.gliding) return this.zoomTo || now;
    const k = this._kept.worldPx / now.worldPx;
    if (this._outward && k > 0.8) return { ...now, worldPx: now.worldPx / 1.6 };
    // A drag that follows a zoom can leave the kept picture at any scale.
    return k < 0.75 / (this._outward ? 1.6 : 1) || this._share(this._kept) < 1 ? now : null;
  }
  // Whether a picture would show a view with nothing out of place.
  _matches(pic, view) {
    const k = pic.worldPx * pic.dpr;
    const x = (pic.centerX - view.centerX) * k,
      y = (pic.centerY - view.centerY) * k;
    return Math.abs(view.worldPx / pic.worldPx - 1) * pic.canvas.width < 0.02 && Math.hypot(x, y) < 0.02;
  }
  // Whether a picture is too coarse for this view or shows too little of it.
  _far(pic) {
    return this.worldPx / pic.worldPx > 6 || this._share(pic) < 0.03;
  }
  // How much of the map a picture reaches, from 0 to 1.
  _share(pic) {
    const { width, height } = this.canvas;
    const [x, y, w, h] = this._spotOf(pic);
    const across = Math.min(width, x + w) - Math.max(0, x),
      down = Math.min(height, y + h) - Math.max(0, y);
    return (Math.max(0, across) * Math.max(0, down)) / (width * height);
  }
  // An empty picture for a view, `reach` times as large as the map, with the tiles it
  // still needs. The outer ones come first, because nothing may be there yet.
  _pictureOf(view, dpr, { spare, reach = 1, whole = false } = {}) {
    const cssWidth = this.cssWidth * reach,
      cssHeight = this.cssHeight * reach;
    const canvas = spare || document.createElement('canvas');
    [canvas.width, canvas.height] = [cssWidth * dpr, cssHeight * dpr];
    const { width, height } = canvas;
    const pic = { ...view, canvas, pen: canvas.getContext('2d', steady), dpr, cssWidth, cssHeight, layers: this.layers, work: 0, tiles: [] };
    const size = whole ? Infinity : tileFor(this.layerWork) * dpr * Math.sqrt(reach);
    const across = Math.max(1, Math.ceil(width / size)),
      down = Math.max(1, Math.ceil(height / size));
    const at = (i, n, all) => Math.round((i * all) / n);
    for (let i = 0; i < across; i++)
      for (let j = 0; j < down; j++) {
        const [x, y] = [at(i, across, width), at(j, down, height)];
        pic.tiles.push([x, y, at(i + 1, across, width) - x, at(j + 1, down, height) - y]);
      }
    const off = ([x, y, w, h]) => Math.max(Math.abs(x + w / 2 - width / 2) / width, Math.abs(y + h / 2 - height / 2) / height);
    pic.tiles.sort((a, b) => off(a) - off(b));
    pic.count = pic.tiles.length;
    return pic;
  }
  // Draw tiles of a picture for about `ms` milliseconds. Says whether it is done.
  _finish(pic, ms = Infinity) {
    const until = performance.now() + ms;
    while (pic.tiles.length) {
      pic.work += this._paintPart(pic, pic.tiles.pop());
      // The canvas puts work off until it has to show something. Reading from it makes
      // the time count now.
      if (pic.tiles.length) pic.pen.getImageData(0, 0, 1, 1);
      if (performance.now() > until) break;
    }
    return !pic.tiles.length;
  }
  // Draw the layers in one rectangle of a picture. Says how much work it was.
  _paintPart(pic, [left, top, w, h]) {
    const { pen, dpr } = pic;
    const { centerX, centerY, worldPx, cssWidth, cssHeight, work, _window } = this;
    for (const key of ['centerX', 'centerY', 'worldPx', 'cssWidth', 'cssHeight']) this[key] = pic[key];
    this._window = this._windowOf(left / dpr, top / dpr, (left + w) / dpr, (top + h) / dpr);
    pen.save();
    pen.beginPath();
    pen.rect(left, top, w, h);
    pen.clip();
    pen.scale(dpr, dpr);
    this._paintLayers(pen);
    pen.restore();
    const done = this.work - work;
    Object.assign(this, { centerX, centerY, worldPx, cssWidth, cssHeight, work, _window });
    return done;
  }
  // Slide a picture along with a pan, by whole pixels, and draw the strips that came
  // into view. Says whether it could: a zoom needs a new picture.
  _slide(pic) {
    const { canvas, pen } = pic;
    const { width, height } = canvas;
    if (Math.abs(this.worldPx / pic.worldPx - 1) * width >= 0.02) return false;
    const scale = pic.worldPx * pic.dpr;
    const dx = Math.round((pic.centerX - this.centerX) * scale),
      dy = Math.round((pic.centerY - this.centerY) * scale);
    if (Math.abs(dx) >= width || Math.abs(dy) >= height) return false;
    if (!dx && !dy) return true;
    pen.globalCompositeOperation = 'copy';
    pen.drawImage(canvas, dx, dy);
    pen.globalCompositeOperation = 'source-over';
    pic.centerX -= dx / scale;
    pic.centerY -= dy / scale;
    if (dx) this._paintPart(pic, [dx > 0 ? 0 : width + dx, 0, Math.abs(dx), height]);
    if (dy) this._paintPart(pic, [Math.max(0, dx), dy > 0 ? 0 : height + dy, width - Math.abs(dx), Math.abs(dy)]);
    return true;
  }

  // Outline the layer feature under the mouse in its own color.
  _drawHovered(ctx, { f, layer }) {
    const look = this._styleOf(lookIn(layer, f));
    const lineWidth = look.lineWidth + 2;
    for (const line of [
      { stroke: '#fff', lineWidth: lineWidth + 4 },
      { stroke: look.stroke, lineWidth },
    ])
      this._drawLayer(ctx, [{ features: [{ ...f, points: [] }], style: line }], layer.clip);
    for (const c of f.points) {
      if (!within(layer.clip, c)) continue;
      const { x, y } = this.toScreen(...c);
      drawMarker(ctx, look.marker, x, y, look.radius + 3, look.pointFill, 3);
    }
  }
  // Draw a layer, cut off at the rings of `clip`. The cut has no line of its own,
  // because the feature goes on past it. A marker is drawn whole or not at all.
  // `runs` are lists of features that share a style, in drawing order.
  _drawLayer(ctx, runs, clip) {
    if (!clip) return runs.forEach(({ features, style }) => this._drawFeatures(ctx, features, style));
    ctx.save();
    ctx.beginPath();
    for (const ring of clip) this._trace(ctx, ring, true);
    ctx.clip();
    const whole = this._window;
    this._window = this._inside(clip);
    for (const { features, style } of runs) this._drawFeatures(ctx, features, { ...style, keep: () => false });
    this._window = whole;
    ctx.restore();
    for (const { features, style } of runs)
      this._drawFeatures(ctx, features, { ...style, pointsOnly: true, keep: (c) => within(clip, c) });
  }
  // Kinds of features can have looks of their own. The order of the layer stays, so
  // that the feature on top is also the one found under the mouse.
  _runs(layer) {
    if (!layer.kindStyles) return [{ features: layer.features, style: this._styleOf(lookIn(layer)) }];
    const styles = new Map();
    const runs = [];
    let last;
    for (const f of layer.features) {
      if (!this._inView(f)) continue;
      const look = lookIn(layer, f);
      if (look !== last) {
        if (!styles.has(look)) styles.set(look, this._styleOf(look));
        runs.push({ features: [], style: styles.get(look) });
        last = look;
      }
      runs.at(-1).features.push(f);
    }
    return runs;
  }
  // What the drawing functions need for a look. Patterns are made once.
  _styleOf(look) {
    const key = [look.kind, look.color, look.fill].join();
    if (!this._fills.has(key)) {
      // Dragging through a color picker can make hundreds of these.
      if (this._fills.size > 300) this._fills.clear();
      this._fills.set(key, areaFill(this.ctx, look));
    }
    const lineWidth = strokeWidth(look);
    return {
      stroke: look.color,
      fill: this._fills.get(key),
      pointFill: look.color,
      lineWidth,
      dash: dashes(look, lineWidth),
      marker: look.marker,
      radius: markerRadius(look),
    };
  }
  _drawBox(ctx) {
    const [a, b] = this.box;
    const rect = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(a.x - b.x), Math.abs(a.y - b.y)];
    ctx.save();
    ctx.fillStyle = '#0a7d6224';
    ctx.fillRect(...rect);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#0a7d62';
    ctx.strokeRect(...rect);
    ctx.restore();
  }
  // Name each site group above its outline.
  _drawRingNames(ctx) {
    const taken = [...this.avoid];
    this.nameBoxes = [];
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
      this.nameBoxes[i] = [x - 3, y - 10, x + width + 3, y + 10];
      taken.push(this.nameBoxes[i]);
      ctx.strokeStyle = '#ffffffee';
      ctx.lineWidth = 5;
      ctx.strokeText(label, x, y);
      ctx.fillStyle = inkOf(this.ringLooks[i]?.color || lookOf('area').color);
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
    for (const [z, [x, y, width, height]] of Object.entries(sample)) {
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

    // Go through the images there are. Zoomed far out, the view has room for millions.
    const [west, north, across, down] = sample[zoom];
    const [east, south] = [west + across - 1, north + down - 1];
    if (xMin < west || xMax > east || yMin < north || yMax > south) this.missing = true;
    for (let ty = Math.max(yMin, north); ty <= Math.min(yMax, south); ty++) {
      for (let tx = Math.max(xMin, west); tx <= Math.min(xMax, east); tx++) {
        const entry = this.tileCache.get([zoom, tx, ty].join('/'));
        const sx = (tx / numTiles - this.centerX) * this.worldPx + w / 2;
        const sy = (ty / numTiles - this.centerY) * this.worldPx + h / 2;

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

  _pathOf(coords) {
    let path = this._paths.get(coords);
    if (path?.xy.length === coords.length * 2) return path;
    const xy = new Float64Array(coords.length * 2);
    for (let i = 0; i < coords.length; i++) {
      xy[i * 2] = lonToMercX(coords[i][0]);
      xy[i * 2 + 1] = latToMercY(coords[i][1]);
    }
    path = makePath(xy);
    this._paths.set(coords, path);
    return path;
  }
  // The part of the world that can show in a rectangle of the screen. The margin is
  // for symbols and line widths that reach in from outside.
  _windowOf(left, top, right, bottom) {
    const [k, ox, oy] = this._placing();
    return [(left - margin - ox) / k, (top - margin - oy) / k, (right + margin - ox) / k, (bottom + margin - oy) / k];
  }
  // The window, no larger than the rings of `clip`.
  _inside(clip) {
    const [w, n, e, s] = clip.reduce((box, ring) => joined(box, this._pathOf(ring).box), nowhere());
    const pad = margin / this.worldPx;
    const [a, b, c, d] = this._window;
    return [Math.max(a, w - pad), Math.max(b, n - pad), Math.min(c, e + pad), Math.min(d, s + pad)];
  }
  // How to get from the points of a path to the screen.
  _placing() {
    const k = this.worldPx;
    return [k, this.cssWidth / 2 - this.centerX * k, this.cssHeight / 2 - this.centerY * k];
  }

  // Add a path in screen space, as far as it can show. Says whether any of it can.
  _trace(ctx, coords, close = false) {
    const path = this._pathOf(coords);
    if (outside(this._window, path.box)) return false;
    const [k, ox, oy] = this._placing();
    const ready = path.at(k);
    ctx.moveTo(ready.points[0] * k + ox, ready.points[1] * k + oy);
    walk(ready, this._window, (x, y) => {
      this.work++;
      ctx.lineTo(x * k + ox, y * k + oy);
    });
    if (close) ctx.closePath();
    return true;
  }
  // On a map that moves, patterns stay in place on the ground. They repeat every 10 pixels.
  _fill(ctx, fill) {
    if (!fill) return;
    const [, ox, oy] = this._placing();
    const [x, y] = this.still || typeof fill === 'string' ? [0, 0] : [ox % 10, oy % 10];
    ctx.fillStyle = fill;
    ctx.translate(x, y);
    ctx.fill('evenodd');
    ctx.translate(-x, -y);
  }
  // Draw the lines of a path that `_trace` has just added. Dashes go one visible
  // stretch at a time. Each starts where the dashes would be if the whole line were
  // drawn, so they stay in place on the map while it moves.
  _stroke(ctx, lines, dash, close = false) {
    if (!dash?.length) return ctx.stroke();
    const [k, ox, oy] = this._placing();
    const repeat = dash.reduce((a, b) => a + b, 0) * (dash.length % 2 ? 2 : 1);
    for (const coords of lines) {
      const path = this._pathOf(coords);
      if (outside(this._window, path.box)) continue;
      const ready = path.at(k);
      const { points, last } = ready;
      const to = (i) => ctx.lineTo(points[i * 2] * k + ox, points[i * 2 + 1] * k + oy);
      const found = stretches(ready, this._window);
      const open = close && (points[0] !== points[last * 2] || points[1] !== points[last * 2 + 1]);
      // Few rings leave out their closing line. It is short to draw, so it always is.
      if (open && found.at(-1)?.[1] !== last) found.push([last, last, ready.lengths[last]]);
      for (const [from, end, before] of found) {
        ctx.beginPath();
        for (let i = from; i <= end; i++) to(i);
        if (open && end === last) to(0);
        ctx.lineDashOffset = (before * k) % repeat;
        ctx.stroke();
      }
    }
    ctx.lineDashOffset = 0;
  }

  // Each outline followed by its hollows.
  _allRings() {
    return this.rings.flatMap((ring, i) => [ring, ...(this.holes[i] || [])]);
  }

  _drawPolygonOutline(ctx, ringWgs84, style, holes = []) {
    ctx.save();
    ctx.beginPath();
    const rings = [ringWgs84, ...holes];
    for (const ring of rings) this._trace(ctx, ring, true);
    this._fill(ctx, style.fill);
    if (style.dash) ctx.setLineDash(style.dash);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth;
    ctx.lineJoin = 'round';
    // Dots are dashes with no length, which only round ends make visible.
    if (style.marker) ctx.lineCap = 'round';
    this._stroke(ctx, rings, style.dash, true);
    ctx.restore();
  }

  _featureBounds(f) {
    let box = this._boundsCache.get(f);
    if (box) return box;
    box = [f.points, ...f.polylines].reduce((all, coords) => joined(all, this._pathOf(coords).box), nowhere());
    this._boundsCache.set(f, box);
    return box;
  }
  _inView(f) {
    return !outside(this._window, this._featureBounds(f));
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
      this.work += 10;
      if (style.pointsOnly) {
        // The shapes are drawn already.
      } else if (f.type === 'polygon' || f.type === 'overlay') {
        for (const [idx, outer] of f.polylines.entries()) {
          const rings = [outer, ...(f.holes?.[idx] || [])].filter((ring) => ring.length > 1);
          ctx.beginPath();
          if (!rings.filter((ring) => this._trace(ctx, ring, true)).length) continue;
          this._fill(ctx, style.fill);
          this._stroke(ctx, rings, style.dash, true);
        }
      } else if (f.type === 'line') {
        for (const line of f.polylines) {
          if (line.length < 2) continue;
          ctx.beginPath();
          if (this._trace(ctx, line)) this._stroke(ctx, [line], style.dash);
        }
      }

      if (f.points.length > 0) {
        if (style.marker) ctx.setLineDash([]);
        for (const [lon, lat] of f.points) {
          if (style.keep && !style.keep([lon, lat])) continue;
          const { x, y } = this.toScreen(lon, lat);
          drawMarker(ctx, style.marker, x, y, style.radius || 5, style.pointFill, style.edge || 1.4);
        }
        ctx.setLineDash(style.dash || []);
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = style.lineWidth;
      }
    }
    ctx.restore();
  }

  // Name the site features. A label moves around its feature to avoid others,
  // and is left off when no position is free.
  _drawNames(ctx, features, taken = []) {
    const visible = features.filter((f) => f.name && this._inView(f)).slice(0, 300);
    // Room for the marker and its white edge.
    const r = Math.max(9, markerReach(this.siteLook) + 1.5);
    for (const f of visible)
      for (const c of f.points) {
        const { x, y } = this.toScreen(...c);
        taken.push([x - r, y - r, x + r, y + r]);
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
              [x + r + 5, y],
              [x - r - 5 - width, y],
              [x - width / 2, y - r - 11],
              [x - width / 2, y + r + 11],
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
    const { xy } = this._pathOf(ringWgs84);
    const wp = this.worldPx;
    const ox = this.cssWidth / 2 - this.centerX * wp;
    const oy = this.cssHeight / 2 - this.centerY * wp;

    ctx.save();
    const n = ringWgs84.length;
    const baseRadius = n > 120 ? 2.4 : n > 50 ? 3.2 : 4.2;
    const baseStroke = n > 120 ? 1.3 : 2;
    const labelStep = n > 80 ? Math.ceil(n / 40) : 1;

    for (let i = 0; i < n; i++) {
      const sx = xy[i * 2] * wp + ox;
      const sy = xy[i * 2 + 1] * wp + oy;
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
    if (this.showScale) {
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
    }
    if (!this.showNorth) return ctx.restore();
    ctx.fillStyle = '#222e34';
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

    const { canvas } = this;
    const placing = () => this.tool && this.tool !== 'pan';

    // A press becomes a click, a drag of the map, a loop or a zoom box. Nothing is
    // placed or opened until the button is released without having moved.
    canvas.addEventListener('pointerdown', (e) => {
      if (this.locked) return;
      const grab = e.button === 1 || (e.button === 0 && this.spaceHeld);
      if ((e.button !== 0 && !grab) || this.pointers.size > 1) return;
      this.stop();
      const pos = getPos(e);
      canvas.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, pos);
      if (this.pointers.size === 2) {
        this.press = this.loop = this.box = null;
        this.pinch = pinchOf(this.pointers);
        return this._cursor();
      }
      const kind = grab ? 'pan' : this.tool === 'group' ? 'loop' : e.shiftKey && !placing() ? 'box' : 'tap';
      this.press = {
        id: e.pointerId,
        kind,
        at: pos,
        client: [e.clientX, e.clientY],
        slop: e.pointerType === 'mouse' ? 4 : 9,
        moved: false,
        trail: [],
        ...(kind === 'tap' && !placing() ? this._hit(pos, e.pointerType !== 'mouse') : nothing),
      };
      // Leaving a field in the sidebar can clear the outlines before the button
      // comes up, so note which one this was.
      this.press.ringId = this.ringIds[this.press.ring];
      if (kind === 'loop') this.loop = [this.toWgs84(pos.x, pos.y)];
      this._cursor();
    });
    // Stop the browser's own scrolling mode for the middle button.
    canvas.addEventListener('mousedown', (e) => e.button === 1 && e.preventDefault());

    canvas.addEventListener('pointermove', (e) => {
      const pos = getPos(e);
      const { press } = this;
      if (this.pointers.has(e.pointerId)) this.pointers.set(e.pointerId, pos);
      if (this.pointers.size === 2) {
        const next = pinchOf(this.pointers);
        this._glide();
        this._panBy(next.x - this.pinch.x, next.y - this.pinch.y);
        if (this.pinch.d > 0 && next.d > 0) this._zoom(next.d / this.pinch.d, next);
        this.pinch = next;
        return this.scheduleRender();
      }
      if (!press) {
        if (!this.pointers.size && e.pointerType !== 'touch') this._hover(pos, e.shiftKey);
        return;
      }
      if (press.id !== e.pointerId) return;
      if (press.kind === 'loop') {
        const last = this.toScreen(...this.loop.at(-1));
        if (Math.hypot(last.x - pos.x, last.y - pos.y) < 4) return;
        this.loop.push(this.toWgs84(pos.x, pos.y));
        return this.scheduleRender();
      }
      if (!press.moved) {
        if (Math.hypot(e.clientX - press.client[0], e.clientY - press.client[1]) < press.slop) return;
        press.moved = true;
        press.last = press.at;
        this._point(nothing);
        this._cursor();
      }
      if (press.kind === 'box') this.box = [press.at, pos];
      else {
        this._panBy(pos.x - press.last.x, pos.y - press.last.y);
        press.last = pos;
        press.trail.push({ ...pos, t: e.timeStamp });
        if (press.trail.length > 12) press.trail.shift();
        this._glide();
      }
      this.scheduleRender();
    });

    const endPointer = (e) => {
      if (!this.pointers.delete(e.pointerId)) return;
      const done = e.type === 'pointerup';
      const { press, loop, box } = this;
      this.press = this.loop = this.box = null;
      if (this.pinch) {
        this.pinch = null;
        // Continue panning with the finger that stays down after a pinch.
        const [[id, pos] = []] = this.pointers;
        if (pos) this.press = { id, kind: 'pan', moved: true, last: pos, trail: [] };
      } else if (press && done) {
        if (loop) {
          // A click can wobble by a few pixels.
          if (loop.length < 4) this.callbacks.onPlace?.(loop[0]);
          else this.callbacks.onLoop?.(loop.map((c) => this.toScreen(...c)));
        } else if (box) {
          const [a, b] = box;
          if (Math.abs(a.x - b.x) > 5 && Math.abs(a.y - b.y) > 5) {
            const [w, n] = this.toWgs84(Math.min(a.x, b.x), Math.min(a.y, b.y));
            const [east, south] = this.toWgs84(Math.max(a.x, b.x), Math.max(a.y, b.y));
            this.showBox([w, south, east, n], 1);
          }
        } else if (press.moved) this._fling(press.trail, e.timeStamp);
        else if (press.kind === 'tap') {
          if (placing()) this.callbacks.onPlace?.(this.toWgs84(press.at.x, press.at.y));
          else if (press.point) this.callbacks.onSelectPoint?.(press.point);
          else if (press.ring >= 0) this.callbacks.onSelect?.(press.ringId);
          else this.callbacks.onSelectNone?.();
          // A finger cannot hover, so a tap names what is under it.
          if (e.pointerType === 'touch' && !placing() && !press.point) this._point({ ...nothing, over: this._layersAt(press.at, true) });
        }
      }
      this._cursor();
      this.scheduleRender();
    };
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('pointerenter', () => (this.over = true));
    canvas.addEventListener('pointerleave', (e) => {
      this.over = false;
      this._hoverAt = null;
      // This also follows every tap.
      if (e.pointerType !== 'touch') this._point(nothing);
      this._cursor();
      this.scheduleRender();
    });

    // Space belongs to a focused button or field, so it moves the map only when
    // the keyboard is on the map or on nothing.
    const hold = (on) => {
      if (this.spaceHeld === on) return;
      this.spaceHeld = on;
      this._cursor();
    };
    document.addEventListener('keydown', (e) => {
      if (e.key !== ' ' || !this.over || this.locked || ![canvas, document.body].includes(e.target)) return;
      e.preventDefault();
      hold(true);
    });
    document.addEventListener('keyup', (e) => e.key === ' ' && hold(false));
    window.addEventListener('blur', () => hold(false));

    canvas.addEventListener(
      'wheel',
      (e) => {
        if (this.locked) return;
        e.preventDefault();
        // One mouse notch is about 100 px. Trackpads send many small steps, and
        // a trackpad pinch arrives as smaller steps with the Ctrl flag.
        const pixels = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
        const step = Math.max(-300, Math.min(300, pixels));
        if (!step) return;
        this._glide();
        if (Math.abs(step) >= 50 && !e.ctrlKey) return this.glideZoom(Math.exp(-step * 0.0026), getPos(e));
        this.zoomBy(Math.exp(-step * (e.ctrlKey ? 0.008 : 0.002)), getPos(e));
      },
      { passive: false },
    );

    this.canvas.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey || this.locked) return;
      const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
      const placing = this.tool && this.tool !== 'pan';
      if (arrows[e.key]) {
        // Shift takes small steps so a point can be placed precisely.
        const px = e.shiftKey ? -4 : -80;
        this.stop();
        this._panBy(arrows[e.key][0] * px, arrows[e.key][1] * px);
      } else if (e.key === '+' || e.key === '=') this.glideZoom(1.4);
      else if (e.key === '-') this.glideZoom(1 / 1.4);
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
      if (!placing() && !this.spaceHeld && !this.locked) this.glideZoom(2, getPos(e));
    });
  }

  // Drop a loop or zoom box that is being drawn. Says whether there was one.
  cancel() {
    if (!this.box && !this.loop) return false;
    this.press = this.loop = this.box = null;
    this._cursor();
    this.scheduleRender();
    return true;
  }
  // A site point sits on top of the outline around it.
  _hit(pos, touch = false) {
    const point = this.callbacks.onHitPoint?.(pos, touch) || '';
    return { point, ring: point ? -1 : (this.callbacks.onHit?.(pos) ?? -1) };
  }
  // The top feature of each layer at a spot, at most three.
  _layersAt(pos, touch = false) {
    const [lon, lat] = this.toWgs84(pos.x, pos.y);
    const [mx, my] = [lonToMercX(lon), latToMercY(lat)];
    const kx = this.worldPx / 360;
    const scale = [kx, kx / Math.cos((lat * Math.PI) / 180)];
    const found = [];
    for (const layer of [...(this.layers || [])].reverse()) {
      if (!layer.visible || !within(layer.clip, [lon, lat])) continue;
      const f = layer.features.findLast((f) => {
        const reach = markerReach(lookIn(layer, f)) + (touch ? 10 : 3);
        const pad = reach / this.worldPx;
        const [west, north, east, south] = this._featureBounds(f);
        return mx >= west - pad && mx <= east + pad && my >= north - pad && my <= south + pad && featureAt(f, [lon, lat], scale, reach);
      });
      if (f && found.push({ f, layer }) === 3) break;
    }
    return found;
  }
  _point({ point, ring, over }) {
    const same = over.length === this.hoverOver.length && over.every(({ f }, i) => f === this.hoverOver[i].f);
    if (ring === this.hoverRing && point === this.hoverPoint && same) return;
    this.hoverOver = over;
    this.hoverRing = ring;
    this.hoverPoint = point;
    this.scheduleRender();
  }
  // Look at most once a frame, because a site can have many long outlines.
  _hover(pos, shift) {
    this.shiftHeld = shift;
    if (this._hoverAt) {
      this._hoverAt = pos;
      return;
    }
    this._hoverAt = pos;
    requestAnimationFrame(() => {
      const at = this._hoverAt;
      this._hoverAt = null;
      if (!at || this.press) return;
      const [lon, lat] = this.toWgs84(at.x, at.y);
      this.cursorWgs84 = [lon, lat];
      this.callbacks.onHoverCoords?.(lat, lon);
      let found = -1;
      if (this.showVertexNumbers) {
        let best = 11;
        this._allRings()
          .flat()
          .forEach((c, i) => {
            const v = this.toScreen(...c);
            const d = Math.hypot(v.x - at.x, v.y - at.y);
            if (d < best) [best, found] = [d, i];
          });
      }
      if (found !== this.hoveredVertexIdx) {
        this.hoveredVertexIdx = found;
        this.scheduleRender();
      }
      const free = !(this.tool && this.tool !== 'pan') && !this.spaceHeld && !shift;
      const hit = free ? this._hit(at) : nothing;
      this._point({ ...hit, over: free && !hit.point ? this._layersAt(at) : [] });
      this._cursor();
    });
  }
  _cursor() {
    const { press } = this;
    const placing = this.tool && this.tool !== 'pan';
    const next = this.locked
      ? 'default'
      : press && (press.kind === 'pan' || (press.kind === 'tap' && (press.moved || (!placing && !press.point && press.ring < 0))))
        ? 'grabbing'
        : this.spaceHeld
          ? 'grab'
          : placing || press?.kind === 'box'
            ? 'crosshair'
            : this.shiftHeld
              ? 'zoom-in'
              : this.hoverPoint || this.hoverRing >= 0 || this.hoveredVertexIdx >= 0
                ? 'pointer'
                : 'grab';
    if (this.canvas.style.cursor !== next) this.canvas.style.cursor = next;
  }
}

const corners = new WeakMap();
// Whether a place is inside any of the rings a layer is cut off at, if it is.
function within(clip, [x, y]) {
  if (!clip) return true;
  if (!corners.has(clip)) corners.set(clip, clip.map((ring) => ring.map((c) => ({ x: c[0], y: c[1] }))));
  return corners.get(clip).some((ring) => pointInPolygon({ x, y }, ring) !== 'outside');
}
const nothing = { point: '', ring: -1, over: [] };

// The middle of two fingers and the distance between them.
function pinchOf(pointers) {
  const [a, b] = pointers.values();
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) };
}

const overlap = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
