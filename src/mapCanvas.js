/**
 * Interactive HTML5 Canvas spatial viewer for KMZ features & generated bounding polygons.
 * Uses Web Mercator projection, retina DPR scaling, cursor-centered wheel zoom,
 * touch pan/pinch, scale bar, north arrow, vertex coordinate hover tooltips,
 * and strictly opt-in OSM basemap tiles (OFF by default for maximum privacy).
 */

import { METERS_PER_FOOT } from './geo.js';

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
    this.ctx = canvas.getContext('2d');
    this.callbacks = callbacks;

    // View state in normalized Web Mercator [0..1]
    this.centerX = 0.5;
    this.centerY = 0.5;
    this.worldPx = 512; // Total width of the world in CSS pixels

    // Data layers
    this.includedFeatures = [];
    this.excludedFeatures = [];
    this.polygonWgs84 = null;
    this.convexGhostWgs84 = null;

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

    // Simple tile cache (only used if user explicitly enables basemap)
    this.tileCache = new Map();
    this._mercCache = new WeakMap();
    this._rafScheduled = false;

    this._bindEvents();
    this.resize();
  }

  setData({
    includedFeatures = [],
    excludedFeatures = [],
    polygonWgs84 = null,
    convexGhostWgs84 = null,
  }) {
    this.includedFeatures = includedFeatures;
    this.excludedFeatures = excludedFeatures;
    this.polygonWgs84 = polygonWgs84;
    this.convexGhostWgs84 = convexGhostWgs84;
    this.hoveredVertexIdx = -1;
    this.scheduleRender();
  }

  setOptions(opts) {
    Object.assign(this, opts);
    this.scheduleRender();
  }

  resize() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(100, Math.floor(rect.width));
    const height = Math.max(100, Math.floor(rect.height));
    if (
      this.canvas.width !== Math.floor(width * dpr) ||
      this.canvas.height !== Math.floor(height * dpr)
    ) {
      this.canvas.width = Math.floor(width * dpr);
      this.canvas.height = Math.floor(height * dpr);
      this.canvas.style.width = `${width}px`;
      this.canvas.style.height = `${height}px`;
    }
    this.cssWidth = width;
    this.cssHeight = height;
    this.dpr = dpr;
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
    if (this.polygonWgs84) {
      for (const c of this.polygonWgs84) coords.push(c);
    }
    if (coords.length === 0) {
      for (const f of this.excludedFeatures) {
        for (const pl of f.polylines) {
          for (const c of pl) coords.push(c);
        }
        for (const c of f.points) coords.push(c);
      }
    }
    if (coords.length === 0) return;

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
    const pad = 0.72;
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

    const nextWorldPx = Math.max(
      256,
      Math.min(256 * Math.pow(2, 23), this.worldPx * factor)
    );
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

    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Background & coordinate grid (or optional OSM basemap)
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, w, h);

    if (this.showBasemap) {
      this._drawOsmTiles(ctx, w, h);
    } else {
      this._drawBlueprintGrid(ctx, w, h);
    }

    // 2. Convex comparison ghost
    if (
      this.showConvexGhost &&
      this.convexGhostWgs84 &&
      this.convexGhostWgs84.length >= 3
    ) {
      this._drawPolygonOutline(ctx, this.convexGhostWgs84, {
        stroke: 'rgba(100, 116, 139, 0.75)',
        lineWidth: 1.5,
        dash: [6, 5],
        fill: null,
      });
    }

    // 3. Generated bounding polygon
    if (this.polygonWgs84 && this.polygonWgs84.length >= 3) {
      this._drawPolygonOutline(ctx, this.polygonWgs84, {
        stroke: '#2563eb',
        lineWidth: 2.5,
        dash: null,
        fill: 'rgba(37, 99, 235, 0.14)',
      });
    }

    // 4. Excluded / filtered KMZ features
    if (this.showExcluded && this.excludedFeatures.length > 0) {
      this._drawFeatures(ctx, this.excludedFeatures, {
        stroke: 'rgba(148, 163, 184, 0.7)',
        fill: 'rgba(148, 163, 184, 0.10)',
        pointFill: 'rgba(148, 163, 184, 0.75)',
        lineWidth: 1.25,
        dash: [4, 4],
      });
    }

    // 5. Included KMZ features
    if (this.includedFeatures.length > 0) {
      this._drawFeatures(ctx, this.includedFeatures, {
        stroke: '#ea580c',
        fill: 'rgba(234, 88, 12, 0.14)',
        pointFill: '#ea580c',
        lineWidth: 2.2,
        dash: null,
      });
    }

    // 6. Bounding polygon vertices + optional vertex labels + hover tooltip
    if (this.polygonWgs84 && this.polygonWgs84.length >= 3) {
      this._drawVertices(ctx, this.polygonWgs84);
    }

    // 7. HUD: Scale bar & North arrow
    this._drawHud(ctx, w, h);

    ctx.restore();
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

  _drawOsmTiles(ctx, w, h) {
    const zoom = Math.max(
      1,
      Math.min(19, Math.round(Math.log2(this.worldPx / 256)))
    );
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
        const wrappedTx = ((tx % numTiles) + numTiles) % numTiles;
        const key = `${zoom}/${wrappedTx}/${ty}`;
        const sx = (tx / numTiles - this.centerX) * this.worldPx + w / 2;
        const sy = (ty / numTiles - this.centerY) * this.worldPx + h / 2;

        let entry = this.tileCache.get(key);
        if (!entry) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          entry = { img, loaded: false, failed: false };
          this.tileCache.set(key, entry);
          if (this.tileCache.size > 160) {
            const oldestKey = this.tileCache.keys().next().value;
            this.tileCache.delete(oldestKey);
          }
          img.onload = () => {
            entry.loaded = true;
            this.scheduleRender();
          };
          img.onerror = () => {
            entry.failed = true;
          };
          img.src = `https://tile.openstreetmap.org/${zoom}/${wrappedTx}/${ty}.png`;
        }

        if (entry.loaded) {
          ctx.drawImage(
            entry.img,
            sx,
            sy,
            tileScreenPx + 0.5,
            tileScreenPx + 0.5
          );
        } else {
          ctx.fillStyle = '#e2e8f0';
          ctx.fillRect(sx, sy, tileScreenPx, tileScreenPx);
        }
      }
    }

    // Subtle veil to keep foreground lines crisp over map labels
    ctx.fillStyle = 'rgba(255, 255, 255, 0.25)';
    ctx.fillRect(0, 0, w, h);

    // OSM attribution
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.fillRect(w - 176, h - 20, 172, 16);
    ctx.fillStyle = '#334155';
    ctx.font = '10px system-ui, sans-serif';
    ctx.fillText('© OpenStreetMap contributors', w - 170, h - 8);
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

  _drawPolygonOutline(ctx, ringWgs84, style) {
    const merc = this._getMercCoords(ringWgs84);
    const wp = this.worldPx;
    const ox = this.cssWidth / 2 - this.centerX * wp;
    const oy = this.cssHeight / 2 - this.centerY * wp;

    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < merc.length; i += 2) {
      const sx = merc[i] * wp + ox;
      const sy = merc[i + 1] * wp + oy;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    if (style.fill) {
      ctx.fillStyle = style.fill;
      ctx.fill();
    }
    if (style.dash) ctx.setLineDash(style.dash);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
  }

  _drawFeatures(ctx, features, style) {
    const wp = this.worldPx;
    const ox = this.cssWidth / 2 - this.centerX * wp;
    const oy = this.cssHeight / 2 - this.centerY * wp;

    ctx.save();
    if (style.dash) ctx.setLineDash(style.dash);
    ctx.strokeStyle = style.stroke;
    ctx.lineWidth = style.lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (const f of features) {
      if (f.type === 'polygon' || f.type === 'overlay') {
        for (const ring of f.polylines) {
          if (ring.length < 2) continue;
          const merc = this._getMercCoords(ring);
          ctx.beginPath();
          for (let i = 0; i < merc.length; i += 2) {
            const sx = merc[i] * wp + ox;
            const sy = merc[i + 1] * wp + oy;
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.closePath();
          if (style.fill) {
            ctx.fillStyle = style.fill;
            ctx.fill();
          }
          ctx.stroke();
        }
      } else if (f.type === 'line') {
        for (const line of f.polylines) {
          if (line.length < 2) continue;
          const merc = this._getMercCoords(line);
          ctx.beginPath();
          for (let i = 0; i < merc.length; i += 2) {
            const sx = merc[i] * wp + ox;
            const sy = merc[i + 1] * wp + oy;
            if (i === 0) ctx.moveTo(sx, sy);
            else ctx.lineTo(sx, sy);
          }
          ctx.stroke();
        }
      }

      if (f.points.length > 0) {
        const mercPts = this._getMercCoords(f.points);
        ctx.fillStyle = style.pointFill;
        for (let i = 0; i < mercPts.length; i += 2) {
          const sx = mercPts[i] * wp + ox;
          const sy = mercPts[i + 1] * wp + oy;
          ctx.beginPath();
          ctx.arc(sx, sy, 4, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          ctx.strokeStyle = style.stroke;
          ctx.lineWidth = style.lineWidth;
        }
      }
    }
    ctx.restore();
  }

  _drawVertices(ctx, ringWgs84) {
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
      const isHovered = i === this.hoveredVertexIdx;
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
        const label = isHovered
          ? `#${i + 1}: ${lat.toFixed(6)}, ${lon.toFixed(6)}`
          : `${i + 1}`;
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
    const metersPerWorldPx =
      (40075016.686 * Math.cos((centerLat * Math.PI) / 180)) / this.worldPx;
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

    barPx = Math.max(24, Math.min(180, barPx));
    const bx = 14;
    const by = h - 18;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.roundRect(bx - 6, by - 22, barPx + 14, 28, 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(bx, by - 4);
    ctx.lineTo(bx, by);
    ctx.lineTo(bx + barPx, by);
    ctx.lineTo(bx + barPx, by - 4);
    ctx.stroke();

    ctx.fillStyle = '#0f172a';
    ctx.font = '600 11px system-ui, sans-serif';
    ctx.fillText(barLabel, bx + 2, by - 8);

    // North Arrow (bottom-right above attribution)
    const nx = w - 26;
    const ny = h - 46;
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.arc(nx, ny, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#dc2626';
    ctx.beginPath();
    ctx.moveTo(nx, ny - 9);
    ctx.lineTo(nx + 4, ny + 1);
    ctx.lineTo(nx, ny - 1);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(nx, ny - 9);
    ctx.lineTo(nx - 4, ny + 1);
    ctx.lineTo(nx, ny - 1);
    ctx.closePath();
    ctx.fill();

    ctx.font = '700 9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('N', nx, ny + 10);
    ctx.restore();
  }

  _bindEvents() {
    const getPos = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      return { x: e.clientX - rect.left, y: e.clientY - rect.top };
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.setPointerCapture(e.pointerId);
      const pos = getPos(e);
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
      if (this.polygonWgs84) {
        let bestDist = 11;
        for (let i = 0; i < this.polygonWgs84.length; i++) {
          const v = this.toScreen(this.polygonWgs84[i][0], this.polygonWgs84[i][1]);
          const d = Math.hypot(v.x - pos.x, v.y - pos.y);
          if (d < bestDist) {
            bestDist = d;
            foundIdx = i;
          }
        }
      }
      if (foundIdx !== this.hoveredVertexIdx) {
        this.hoveredVertexIdx = foundIdx;
        this.canvas.style.cursor = foundIdx >= 0 ? 'pointer' : 'grab';
        this.scheduleRender();
      }
    });

    const endPointer = (e) => {
      this.pointers.delete(e.pointerId);
      if (this.pointers.size < 2) this.lastPinchDist = null;
      if (this.pointers.size === 0) {
        this.isDragging = false;
        this.lastPan = null;
        this.canvas.style.cursor =
          this.hoveredVertexIdx >= 0 ? 'pointer' : 'grab';
      }
    };

    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const pos = getPos(e);
        const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
        this.zoomBy(factor, pos);
      },
      { passive: false }
    );

    this.canvas.addEventListener('dblclick', (e) => {
      const pos = getPos(e);
      this.zoomBy(1.6, pos);
    });
  }
}
