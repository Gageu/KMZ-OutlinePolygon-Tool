// Draw figures away from the screen, one at a time, for exports, thumbnails and the
// check before export. The map on screen is never touched, so a figure can be drawn
// while someone works on another one.
import { MapCanvas } from './mapCanvas.js';
import { legacy } from './cells.js';
import { fitTo, mapSlot, mark, marks, sceneOf, templateOf } from './figures.js';
import { groupName } from './groups.js';
import { looksOf } from './layers.js';
import { drawnLayer } from './layerTrim.js';
import { picture } from './images.js';
import { noteBoxes, outsideFrame } from './notes.js';
import { paintNotes, paintSheet, sheetJob } from './sheet.js';
import { areaLook, siteLook } from './symbols.js';

// What a map canvas needs to draw a scene, for Map and for figures alike.
// `included` holds the site features that a trimmed layer is measured from.
export function mapOptions(p, scene, result, included = []) {
  const parts = result?.parts || [];
  return {
    base: scene.base,
    saved: p.offline[scene.base],
    legacyImage: legacy(p, scene.base),
    raster: p.raster && { ...p.raster, image: picture(p.raster.src) },
    siteLook: siteLook(p),
    ringLooks: parts.map((r) => areaLook(p, r.id)),
    ringIds: parts.map((r) => r.id),
    outline: scene.outline,
    sites: scene.sites,
    layers: scene.layers.map((l) => ({ ...drawnLayer(l, p, included, result), lookOf: looksOf(l), visible: true })),
    rings: result?.rings || [],
    holes: result?.holes || [],
    ghosts: parts.map((r) => r.convexRingWgs84),
    ringNames: parts.length > 1 && scene.groupNames ? parts.map((r) => groupName(p, r.id)) : [],
    showConvexGhost: scene.ghost,
    showVertexNumbers: scene.labels,
    showNames: scene.names,
    showExcluded: scene.excluded,
    unitSystem: p.units,
  };
}
export function slotOptions(t) {
  const el = mapSlot(t);
  return { showScale: el?.scaleBar !== false, showNorth: el?.northArrow !== false };
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// `getData` returns the project and what its boundary produced.
export function figureRenderer(getData) {
  let map,
    queue = Promise.resolve();
  const cache = new Map();

  function keyOf(f) {
    const { p, result } = getData();
    const t = templateOf(p, f);
    const scene = sceneOf(p, f);
    const { changed: _, ...own } = f;
    // Undo gives an id back, so an id alone does not say which picture it is.
    const used = [f.image?.id, ...Object.values(f.values), ...Object.values(p.values), ...(t?.elements || []).map((e) => e.image)];
    return JSON.stringify([
      own,
      t,
      p.values,
      ...['name', 'location', 'units', 'sample', 'siteStyle', 'areaStyle', 'groups'].map((k) => p[k]),
      scene.layers.map((l) => [l.id, l.name, l.color, l.style, l.kind, l.service, l.source, l.filter, l.kindStyles, marks(l.features)]),
      f.image || !t ? '' : [marks(p.features), p.types, p.hidden, p.foldersOff, mark(result)],
      used.filter((id) => id && Object.hasOwn(p.images, id)).map((id) => mark(p.images[id])),
      mark(p.offline[scene.base]?.tiles),
      scene.base === 'raster' ? mark(p.raster) : '',
    ]);
  }

  async function draw(f, dpi) {
    const { p, included, excluded, result } = getData();
    const t = templateOf(p, f);
    const job = sheetJob(p, f, t, { included, excluded, result });
    const { w, h, slot, upi } = job.layout;
    const scale = Math.min(dpi / upi, 14000 / Math.max(w, h), Math.sqrt(48e6 / (w * h)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const c = canvas.getContext('2d');
    c.scale(canvas.width / w, canvas.height / h);
    paintSheet(c, job, 'below');
    const report = { missing: false, offFrame: false, notes: 0, unfit: [] };
    let view = null;
    if (job.live) {
      map ??= new MapCanvas(document.createElement('canvas'), {}, true);
      map.exporting = true;
      map.sharp = scale;
      map.resize(slot[2], slot[3]);
      map.setData({ includedFeatures: included, excludedFeatures: excluded });
      map.setOptions({ ...mapOptions(p, job.scene, result, included), ...slotOptions(t) });
      view = fitTo(f.view, slot[2], slot[3]);
      map.setView(view);
      map.avoid = noteBoxes(job, view);
      const until = Date.now() + 25000;
      for (map.render(); map.loading; map.render()) {
        if (Date.now() > until) throw Error('The basemap did not finish loading. Try again.');
        await wait(60);
      }
      c.drawImage(map.canvas, ...slot);
      report.missing = !!map.missing;
      report.offFrame =
        job.scene.outline &&
        !!result?.rings.flat().some(([lon, lat]) => {
          const { x, y } = map.toScreen(lon, lat);
          return x < 0 || y < 0 || x > slot[2] || y > slot[3];
        });
    } else if (f.image && !job.content) throw Error('The picture for this figure could not be read.');
    paintSheet(c, job, 'above');
    paintNotes(c, job, view);
    report.unfit = [...job.unfit];
    report.notes = f.notes.filter((n) => outsideFrame(n, job, view)).length;
    return { canvas, report, ratio: w / h, sheet: t.sheet };
  }

  // Get a figure as a picture. The last one drawn is reused until something in it
  // changes. 100 dots per inch is for the screen, 200 for documents and 300 for print.
  function render(id, { dpi = 100, type = 'image/png' } = {}) {
    const run = async () => {
      const f = getData().p.figures.find((x) => x.id === id);
      if (!f) throw Error('This figure was removed.');
      const slot = [id, dpi, type].join(),
        key = keyOf(f),
        old = cache.get(slot);
      if (old?.key === key) return old;
      const { canvas, ...rest } = await draw(f, dpi);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.94));
      if (!blob) throw Error('This figure is too large for this browser to draw.');
      if (old) URL.revokeObjectURL(old.url);
      const made = { key, blob, url: URL.createObjectURL(blob), width: canvas.width, height: canvas.height, ...rest };
      // Large pictures are only kept while they are being exported.
      if (dpi < 300) cache.set(slot, made);
      else URL.revokeObjectURL(made.url);
      return made;
    };
    const next = queue.then(run);
    queue = next.catch(() => {});
    return next;
  }
  return {
    render,
    // The picture on hand, if it still matches the figure.
    ready(id, dpi = 100) {
      const f = getData().p.figures.find((x) => x.id === id),
        made = cache.get([id, dpi, 'image/png'].join());
      return f && made?.key === keyOf(f) ? made : null;
    },
    // A quick preview of a template that is not in the project yet.
    async preview(template, images, view, size = 200) {
      const { p } = getData();
      await queue;
      const f = {
        id: 'preview',
        template: 'preview',
        number: '1',
        title: 'Figure title',
        values: {},
        notes: [],
        view,
        show: { base: 'grid', layers: [], sites: true, outline: true, labels: false, names: false, groupNames: false, ghost: false, excluded: false },
      };
      const { included, excluded, result } = getData();
      const job = sheetJob(
        { ...p, images: { ...p.images, ...images }, templates: [{ ...template, id: 'preview' }] },
        f,
        template,
        { included, excluded, result },
        { screen: true },
      );
      const { w, h, slot } = job.layout;
      const canvas = document.createElement('canvas');
      // Drawn at the size it is shown, since shrinking a full sheet leaves its text jagged.
      const k = (size * (globalThis.devicePixelRatio || 1)) / Math.max(w, h);
      [canvas.width, canvas.height] = [Math.round(w * k), Math.round(h * k)];
      const c = canvas.getContext('2d');
      c.scale(k, k);
      paintSheet(c, job, 'below');
      if (slot) {
        c.fillStyle = '#e4eae7';
        c.fillRect(...slot);
      }
      paintSheet(c, job, 'above');
      return { canvas, unfit: [...job.unfit] };
    },
    clear() {
      for (const { url } of cache.values()) URL.revokeObjectURL(url);
      cache.clear();
    },
  };
}
