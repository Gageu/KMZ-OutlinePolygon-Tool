// What fills the space under the tabs: the working map, or one figure on its sheet.
// The live map is one canvas that both use. Its view belongs to whichever is open.
import { fitTo, sceneOf, viewOf } from './figures.js';
import { noteBoxes } from './notes.js';
import { mapOptions, slotOptions } from './renderer.js';
import { paintNotes, paintSheet, sheetJob } from './sheet.js';

export function createStage({ map, stage, paper, sheet, over }) {
  const viewport = map.canvas;
  let job = null,
    size = '';
  const share = (el, [x, y, w, h], layout) => {
    for (const [side, v] of [
      ['left', x / layout.w],
      ['top', y / layout.h],
      ['width', w / layout.w],
      ['height', h / layout.h],
    ])
      el.style[side] = v * 100 + '%';
  };
  function clean(canvas, { w, h }) {
    [canvas.width, canvas.height] = [2 * w, 2 * h];
    const c = canvas.getContext('2d', { willReadFrequently: true });
    c.scale(2, 2);
    return c;
  }
  const view = () => ({ centerX: map.centerX, centerY: map.centerY, worldPx: map.worldPx });

  // The map fills the space, with no sheet around it.
  function fillStage() {
    const w = stage.clientWidth,
      h = stage.clientHeight;
    // Behind another page there is no size to fill yet.
    if (w < 40 || h < 40) return false;
    map.sharp = Math.min(2, Math.max(1, devicePixelRatio || 1));
    const next = [w, h, map.sharp].join();
    if (next === size) return false;
    map.resize(w, h);
    size = next;
    return true;
  }
  function drawMap(p, result) {
    job = null;
    stage.classList.add('bare');
    paper.removeAttribute('style');
    viewport.removeAttribute('style');
    sheet.hidden = over.hidden = true;
    viewport.hidden = false;
    fillStage();
    map.setOptions({ ...mapOptions(p, sceneOf(p), result, map.includedFeatures), showScale: true, showNorth: true, avoid: [], locked: false });
  }
  function drawFigure(p, f, t, data, locked) {
    job = sheetJob(p, f, t, data, { screen: true });
    const { layout } = job;
    stage.classList.remove('bare');
    paper.style.setProperty('--ratio', layout.w / layout.h);
    paper.style.aspectRatio = `${layout.w}/${layout.h}`;
    paper.style.width = `min(100cqw, ${(100 * layout.w) / layout.h}cqh)`;
    sheet.hidden = over.hidden = false;
    viewport.hidden = !job.live;
    paintSheet(clean(sheet, layout), job, 'below');
    if (job.live) {
      const [, , w, h] = layout.slot;
      share(viewport, layout.slot, layout);
      map.sharp = 2;
      const next = [w, h, 2].join();
      if (next !== size) map.resize(w, h);
      size = next;
      const wanted = fitTo(f.view, w, h);
      // Rounding alone is no reason to interrupt a map that is still gliding.
      if (Object.entries(wanted).some(([k, v]) => Math.abs(map[k] - v) > 1e-9 * v)) map.setView(wanted);
      map.setOptions({ ...mapOptions(p, job.scene, data.result, data.included), ...slotOptions(t), avoid: noteBoxes(job, wanted), locked });
    }
    drawOver();
  }
  // Notes and anything the template puts on top of the map.
  function drawOver() {
    const c = clean(over, job.layout);
    paintSheet(c, job, 'above');
    paintNotes(c, job, view());
  }

  return {
    drawMap,
    drawFigure,
    fillStage,
    get job() {
      return job;
    },
    view,
    // The ground a figure shows now, to keep with it.
    figureView: () => viewOf(map, map.cssWidth, map.cssHeight),
    // Notes follow the ground while the map moves under them.
    follow() {
      if (!job?.live || !job.f.notes.some((n) => n.on === 'ground')) return;
      map.avoid = noteBoxes(job, view());
      drawOver();
    },
    redrawOver: () => job && drawOver(),
    // Screen pixels for each unit of the sheet.
    scale: () => (job ? paper.getBoundingClientRect().width / job.layout.w : 1),
    toSheet(e) {
      const box = paper.getBoundingClientRect(),
        k = box.width / job.layout.w;
      return [(e.clientX - box.left) / k, (e.clientY - box.top) / k];
    },
  };
}
