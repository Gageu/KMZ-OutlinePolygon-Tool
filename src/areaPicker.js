import { overview, screen, drawOverview, fitView, envelope, jumps, usa } from './overview.js';
import {
  products,
  cellAt,
  missingKeys,
  same,
  downloadTiles,
  removeCell,
  mergeLayers,
  mx,
  my,
  latitude,
  longitude,
} from './cells.js';
import { gridBounds, services, regions, publicBounds, portals, originOf } from './catalog.js';
import { originHtml } from './origins.js';
import { requestLayer, queryURL, serviceLayer } from './layers.js';
import { icon } from './icons.js';
import { parseCoordinates } from './gis.js';

const label = ([w, s]) =>
  Math.abs(s) + '° ' + (s < 0 ? 'S' : 'N') + '   ' + Math.abs(w) + '° ' + (w < 0 ? 'W' : 'E');
const limit = 12;
const zoomGrid = 150000;
export function areaPicker({ project: p, site, initial, esc, commit, save, closed, shownBase, useBase, reveal, showing }) {
  const modal = document.createElement('dialog');
  modal.id = 'areas';
  modal.setAttribute('aria-labelledby', 'areaTitle');
  modal.innerHTML = `<div class="areaHead"><h2 id="areaTitle">Download map areas</h2>
 <button data-do="done" aria-label="Close">${icon('x')}</button></div>
 <div class="areaBody">
 <div class="areaMap">
 <div class="areaTools"><div class="placeSearch"><input type="search" aria-label="Find a city or coordinates" placeholder="City, state or latitude, longitude" autocomplete="off"><div class="results" hidden></div></div>
 <button class="outline" data-do="home" title="US overview">US</button>
 <button class="outline" data-do="site" ${site ? '' : 'disabled'} title="Zoom to project area">${icon('fit')} Project</button></div>
 <div class="mapBox">
 <canvas aria-label="US cell selector. Arrow keys to pan, plus or minus to zoom, space to select the center cell." tabindex="0"></canvas>
 <div class="areaZoom"><button aria-label="Zoom in" data-do="in">${icon('plus')}</button><button aria-label="Zoom out" data-do="out">${icon('minus')}</button></div>
 <div class="mapCoach"></div>
 </div>
 <div class="mapKey"><span><i></i>Selected</span><span><i></i>In project</span>${site ? '<span><i></i>Site</span>' : ''}<span class="coords"></span></div>
 </div>
 <div class="areaSide">
 <label>Download source<select class="source">
 <optgroup label="Basemaps">${Object.entries(products)
   .map(([k, name]) => `<option value="${k}">${name} · ${originOf(k).short}</option>`)
   .join('')}</optgroup>
 <optgroup label="Reference layers">${Object.entries(services)
   .map(([k, [name]]) => `<option value="${k}">${name.replace(' · ', ' ')} · ${originOf(k).short}</option>`)
   .join('')}</optgroup></select></label>
 <details class="about"><summary></summary><div></div></details>
 <div class="areaSummary"><b class="selection"></b><button data-do="clear">Clear</button></div>
 <div class="cellList"></div>
 <select class="reuse" aria-label="Reuse downloaded cells" hidden></select>
 <details class="precise"><summary>Enter a cell or use a preset</summary>
 <select aria-label="Named area"><option value="">Washington presets…</option>${Object.keys(regions)
   .map((k) => `<option>${k}</option>`)
   .join('')}</select>
 <div class="manual"><label>West edge<input type="number" step="0.1" placeholder="-122.4"></label><label>South edge<input type="number" step="0.1" placeholder="47.6"></label><button class="outline" data-do="manual">Add</button></div>
 </details>
 <details class="stored"><summary></summary><div></div></details>
 <div class="areaInfo" role="status"></div>
 <div class="areaBottom">
 <p class="fine">The provider sees the cells you choose and your IP address. Your project stays in this browser.</p>
 <button class="primary wide" data-do="download"></button>
 <button class="outline wide" data-do="save">${icon('save')} Save project file</button>
 </div>
 </div></div>`;
  const $ = (q) => modal.querySelector(q);
  const canvas = $('canvas'),
    ctx = canvas.getContext('2d'),
    search = $('[type=search]'),
    source = $('.source'),
    results = $('.results'),
    status = $('.areaInfo');
  source.value = initial;
  let view,
    selected = [],
    pointer,
    drag,
    atlas,
    controller,
    failed,
    // Answers of a download that did not finish, so another try goes on from there.
    pages = new Map(),
    choices = [],
    width,
    height,
    pending = false;
  const raster = () => Object.hasOwn(products, source.value);
  const layer = () => p.layers.find((l) => l.service === source.value && (l.cells || l.bounds));
  function saved() {
    if (raster()) return p.offline[source.value]?.cells || [];
    const l = layer();
    return l?.cells || (l?.bounds ? [l.bounds] : []);
  }
  const exists = (box) => saved().some((b) => same(b, box));
  const fresh = () => selected.filter((b) => !exists(b));
  const siteBox = site?.length
    ? site.flat().reduce(
        ([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)],
        [180, 90, -180, -90],
      )
    : null;
  function focused(box, detail = false) {
    view = fitView(box, width, height, 0.83);
    if (detail) view.worldPx = Math.min(330000, view.worldPx);
    pointer = null;
    schedule();
  }
  function jump(x, y) {
    view = { centerX: mx(x), centerY: my(y), worldPx: 250000 };
    pointer = null;
    schedule();
  }
  function zoom(factor, x = width / 2, y = height / 2) {
    const prev = view.worldPx;
    view.worldPx = Math.min(1200000, Math.max(1400, prev * factor));
    view.centerX += (x - width / 2) * (1 / prev - 1 / view.worldPx);
    view.centerY += (y - height / 2) * (1 / prev - 1 / view.worldPx);
    schedule();
  }
  function schedule() {
    if (!pending) {
      pending = true;
      requestAnimationFrame(draw);
    }
  }
  function draw() {
    pending = false;
    if (!modal.open || !view) return;
    const v = screen(view, width, height),
      { xy, geo } = v;
    drawOverview(ctx, v);
    const [west, south] = geo(0, height),
      [east, north] = geo(width, 0);
    const grid = view.worldPx >= zoomGrid;
    const size = view.worldPx / 3600;
    const hovering = pointer || [width / 2, height / 2];
    const [lon, lat] = geo(...hovering);
    $('.coords').textContent = lat.toFixed(3) + '°, ' + lon.toFixed(3) + '°';
    const coach = $('.mapCoach');
    coach.textContent = grid
      ? 'Click cells to select · Drag to pan · Shift + drag for a box'
      : 'Click to zoom to the grid · Drag to pan';
    canvas.style.cursor = drag ? 'grabbing' : grid ? 'pointer' : 'zoom-in';
    function box([w, s, e, n], fill, stroke, border = 2) {
      const [x, y] = xy(w, n),
        [u, t] = xy(e, s);
      const dx = Math.max(4, u - x),
        dy = Math.max(4, t - y);
      ctx.fillStyle = fill;
      ctx.fillRect(x, y, dx, dy);
      ctx.lineWidth = border;
      ctx.strokeStyle = stroke;
      ctx.strokeRect(x, y, dx, dy);
    }
    if (grid) {
      ctx.beginPath();
      for (let x = Math.ceil(west * 10); x <= east * 10; x++) {
        const a = xy(x / 10, lat)[0];
        ctx.moveTo(a, 0);
        ctx.lineTo(a, height);
      }
      for (let y = Math.ceil(south * 10); y <= north * 10; y++) {
        const b = xy(lon, y / 10)[1];
        ctx.moveTo(0, b);
        ctx.lineTo(width, b);
      }
      ctx.strokeStyle = '#31495555';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    for (const b of saved()) box(b, '#2a73b83d', '#2a6593');
    for (const b of selected) box(b, '#03836755', '#006149');
    if (grid && pointer && !drag) {
      try {
        box(cellAt(lon, lat), '#ffffff35', '#42645d', 1.5);
      } catch {}
    }
    if (siteBox) {
      const [w, s, e, n] = siteBox;
      const [x, y] = xy((w + e) / 2, (s + n) / 2);
      ctx.beginPath();
      if ((e - w) * 10 * size < 8 && (n - s) * 10 * size < 8) ctx.arc(x, y, 4.5, 0, Math.PI * 2);
      else {
        for (const ring of site) {
          ring.forEach(([a, b], i) => (i ? ctx.lineTo(...xy(a, b)) : ctx.moveTo(...xy(a, b))));
          ctx.closePath();
        }
      }
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.strokeStyle = '#ad4219';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#db5e29a0';
      ctx.fill();
    }
    if (drag?.select && pointer)
      box(
        envelope(
          [drag.start, pointer].map((pair) => {
            const a = geo(...pair);
            return [...a, ...a];
          }),
        ),
        '#19624a20',
        '#116350',
      );
    if (canvas.matches(':focus-visible')) {
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, 5, 0, Math.PI * 2);
      ctx.strokeStyle = '#182d35';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }
  function reuseOptions() {
    const available = [
      ...Object.entries(p.offline).map(([k, s]) => [k, products[k], s.cells]),
      ...p.layers.filter((l) => l.service && l.cells).map((l) => [l.service, l.name, l.cells]),
    ].filter(([k]) => k !== source.value);
    const menu = $('.reuse');
    menu.hidden = !available.length;
    menu.innerHTML =
      '<option value="">Reuse cells from…</option>' +
      available
        .map(([, name, cells], i) => `<option value="${i}">${esc(name)} (${cells.length})</option>`)
        .join('');
    menu.onchange = () => {
      if (menu.value === '') return;
      const boxes = available[+menu.value][2].filter((b) => !exists(b));
      if (!boxes.length) {
        note('All these cells are already available for this source.');
        menu.value = '';
        return;
      }
      selected = boxes.slice(0, limit);
      focused(envelope(selected), true);
      note(boxes.length > limit ? 'First 12 missing cells selected. Repeat to add the next batch.' : '');
      update();
    };
  }
  function update() {
    reuseOptions();
    if ($('.about').dataset.key !== source.value) {
      $('.about').dataset.key = source.value;
      $('.about summary').textContent = originOf(source.value).publisher;
      $('.about div').innerHTML = originHtml(source.value, esc);
    }
    const count = fresh().length;
    $('.selection').textContent = selected.length + ' selected';
    $('.areaSummary').hidden = !selected.length;
    const rows = (boxes, old) =>
      boxes
        .map(
          (b, i) =>
            `<div><button data-${old ? 'stored' : 'chosen'}="${i}" title="Center on this cell">${icon('pin')} ${label(b)}</button>${old && !raster() ? '' : `<button data-${old ? 'remove' : 'drop'}="${i}" aria-label="${old ? 'Remove saved' : 'Deselect'} cell ${label(b)}">${icon('x')}</button>`}</div>`,
        )
        .join('');
    $('.cellList').innerHTML =
      rows(selected, false) ||
      '<p>Zoom in on the map and click the cells you need.</p>';
    const cells = saved();
    $('.stored summary').textContent =
      `In this project · ${cells.length} cell${cells.length === 1 ? '' : 's'}`;
    $('.stored div').innerHTML =
      rows(cells, true) + (raster() ? '' : '<p>Manage this reference layer in Layers.</p>');
    $('.stored').hidden = !cells.length;
    const download = $('[data-do=download]');
    download.disabled = (!count && !cells.length) || !!controller;
    download.innerHTML =
      icon('download') +
      (count
        ? `Download ${count} cell${count === 1 ? '' : 's'}`
        : cells.length
          ? raster()
            ? 'View saved map'
            : 'View saved layer'
          : 'Download cells');
    $('[data-do=save]').hidden = !Object.keys(p.offline).length && !p.layers.some((l) => l.cells);
    schedule();
  }
  function note(text) {
    status.textContent = text;
  }
  function choose(box, toggle = true) {
    if (controller) return;
    const index = selected.findIndex((b) => same(b, box));
    if (index >= 0 && toggle) selected.splice(index, 1);
    else if (index < 0) {
      if (selected.length >= limit)
        throw Error('Download up to 12 cells at a time. Add more in the next batch.');
      selected.push(box);
    }
    note(exists(box) ? 'Already in the project. Only new cells will be requested.' : '');
    update();
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }
  canvas.onpointerdown = (e) => {
    if (drag || e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    pointer = point(e);
    drag = {
      id: e.pointerId,
      start: pointer,
      view: { ...view },
      select: e.shiftKey && view.worldPx >= zoomGrid,
    };
  };
  canvas.onpointermove = (e) => {
    if (drag && drag.id !== e.pointerId) return;
    pointer = point(e);
    if (drag && !drag.select) {
      view.centerX = drag.view.centerX + (drag.start[0] - pointer[0]) / view.worldPx;
      view.centerY = drag.view.centerY + (drag.start[1] - pointer[1]) / view.worldPx;
    }
    schedule();
  };
  canvas.onpointerup = (e) => {
    if (!drag || drag.id !== e.pointerId) return;
    const { start, select } = drag;
    drag = null;
    const end = point(e),
      v = screen(view, width, height);
    const [x, y] = v.geo(...end);
    try {
      if (select) {
        const a = cellAt(...v.geo(...start)),
          b = cellAt(x, y);
        for (let i = Math.round(Math.min(a[0], b[0]) * 10); i <= Math.round(Math.max(a[0], b[0]) * 10); i++)
          for (let j = Math.round(Math.min(a[1], b[1]) * 10); j <= Math.round(Math.max(a[1], b[1]) * 10); j++)
            choose(gridBounds(i, j), false);
      } else if (Math.hypot(start[0] - end[0], start[1] - end[1]) < 5) {
        if (view.worldPx >= zoomGrid) choose(cellAt(x, y));
        else {
          view = { centerX: mx(x), centerY: my(y), worldPx: Math.min(250000, view.worldPx * 9) };
          pointer = null;
        }
      }
    } catch (e) {
      note(e.message);
    }
    schedule();
  };
  canvas.onpointercancel = () => {
    drag = null;
    schedule();
  };
  canvas.onpointerleave = () => {
    pointer = null;
    schedule();
  };
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(-Math.max(-300, Math.min(300, e.deltaY)) * 0.0025), ...point(e));
  };
  canvas.onkeydown = (e) => {
    const key = e.key;
    if (!['+', '=', '-', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
    e.preventDefault();
    pointer = null;
    if (key === ' ')
      try {
        if (view.worldPx >= zoomGrid) choose(cellAt(longitude(view.centerX), latitude(view.centerY)));
        else zoom(5);
      } catch (err) {
        note(err.message);
      }
    else if (key.startsWith('Arrow')) {
      const step = view.worldPx >= zoomGrid ? view.worldPx / 3600 : 75;
      view.centerX += (((key === 'ArrowRight') - (key === 'ArrowLeft')) * step) / view.worldPx;
      view.centerY +=
        (((key === 'ArrowDown') - (key === 'ArrowUp')) * step) /
        view.worldPx /
        Math.cos((latitude(view.centerY) * Math.PI) / 180);
    } else zoom(key === '-' ? 0.5 : 2);
    schedule();
  };
  canvas.onblur = canvas.onfocus = schedule;
  function suggest() {
    const q = search.value.trim().toLowerCase().replaceAll(',', '').replace(/\s+/g, ' ');
    let place;
    try {
      [place] = parseCoordinates(search.value);
    } catch {
      // Not coordinates, so search place names instead.
    }
    choices = [];
    if (place && !place.name) {
      const [lon, lat] = place.coords;
      choices = [{ name: `${+lat.toFixed(6)}°, ${+lon.toFixed(6)}°`, go: () => jump(lon, lat) }];
    } else {
      const list = q
        ? { ...jumps, ...Object.fromEntries((atlas?.states || []).map((s) => [s.name, s.box])), ...jumps }
        : jumps;
      for (const [name, box] of Object.entries(list))
        if (name.toLowerCase().startsWith(q)) choices.push({ name, go: () => focused(box) });
      if (q)
        for (const [name, x, y] of atlas?.places || []) {
          if (choices.length >= 9) break;
          if (name.toLowerCase().replace(',', '').startsWith(q)) choices.push({ name, go: () => jump(x, y) });
        }
    }
    results.innerHTML =
      choices.map(({ name }, i) => `<button data-place="${i}">${esc(name)}</button>`).join('') ||
      '<p>No matching places. Try decimal coordinates.</p>';
    results.hidden = false;
  }
  function pickPlace(i) {
    choices[i].go();
    search.value = choices[i].name;
    results.hidden = true;
    canvas.focus();
  }
  search.oninput = search.onfocus = suggest;
  search.onkeydown = (e) => {
    if (e.key === 'Enter' && choices.length) {
      e.preventDefault();
      pickPlace(0);
    }
    if (e.key === 'ArrowDown') results.querySelector('button')?.focus();
    if (e.key === 'Escape' && !results.hidden) {
      e.preventDefault();
      results.hidden = true;
    }
  };
  modal.onpointerdown = (e) => {
    if (!e.target.closest('.placeSearch')) results.hidden = true;
  };
  $('.precise select').onchange = (e) => {
    if (!e.target.value) return;
    const box = publicBounds(e.target.value);
    focused(box, true);
    try {
      choose(box, false);
    } catch (err) {
      note(err.message);
    }
    e.target.value = '';
  };
  source.onchange = () => {
    note('');
    failed = null;
    update();
  };
  function busy(on) {
    $('.areaSide')
      .querySelectorAll('select,input,button')
      .forEach((b) => (b.disabled = on));
    if (on) {
      const btn = $('[data-do=download]');
      btn.disabled = false;
      btn.textContent = 'Cancel download';
    } else update();
  }
  function addLayer(old, added) {
    const combined = mergeLayers(old, added);
    if (old) {
      // It shows where the new cells were asked for, on Map or on a figure.
      combined.visible = old.visible;
      p.layers[p.layers.indexOf(old)] = combined;
      reveal(combined);
    } else p.layers.push(combined);
  }
  function apply(kind, boxes, label) {
    if (Object.hasOwn(products, kind)) useBase(kind);
    commit(kind, boxes, label);
  }
  async function start() {
    if (controller) {
      controller.abort();
      return;
    }
    const kind = source.value,
      boxes = fresh(),
      old = layer();
    if (!boxes.length) {
      // Looking at cells that already show is not an edit.
      const hidden = raster() ? shownBase() !== kind : old && !showing(old);
      if (old) reveal(old);
      apply(kind, selected.length ? selected : saved(), hidden ? 'show map cells' : '');
      modal.close();
      return;
    }
    if (!raster() && !old && p.layers.length >= 24)
      throw Error('Remove a reference layer first. A project holds 24 layers.');
    const task = new AbortController();
    controller = task;
    busy(true);
    const timer = setTimeout(() => task.abort(new Error('Download timed out. Try fewer cells.')), 240000);
    failed = null;
    let got = 0;
    try {
      if (raster()) {
        const current = p.offline[kind];
        note('Requesting ' + missingKeys(current, boxes).length + ' new tiles…');
        const next = await downloadTiles(kind, boxes, current, task.signal, (i, n) =>
          note(`Downloading tiles · ${i} of ${n}`),
        );
        task.signal.throwIfAborted();
        p.offline[kind] = next;
      } else {
        failed = boxes[0];
        const cells = `Downloading ${boxes.length} cell${boxes.length === 1 ? '' : 's'}`;
        note(cells + '…');
        const added = await requestLayer(kind, boxes, {
          signal: task.signal,
          have: old?.features,
          pages,
          progress: (n) => {
            got = n;
            note(`${cells} · ${n.toLocaleString()} records so far`);
          },
        });
        task.signal.throwIfAborted();
        failed = null;
        pages.clear();
        addLayer(old, [added]);
      }
      apply(kind, selected);
      note(
        `Added ${boxes.length} cell${boxes.length === 1 ? '' : 's'}. Save the project file for offline use.`,
      );
      selected = [];
      $('[data-do=done]').textContent = 'Done';
      $('[data-do=done]').setAttribute('aria-label', 'Done');
    } catch (e) {
      if (task.signal.aborted) {
        note(task.signal.reason?.name === 'AbortError' ? 'Download cancelled.' : task.signal.reason.message);
      } else if (failed) {
        const [provider, site] = portals[services[kind][2]];
        status.innerHTML = `${esc(e.message.replace(/\.$/, ''))}. ${got && e.unfinished ? `Nothing was added yet. The ${got.toLocaleString()} records that arrived are kept while this window is open.` : 'Nothing was added.'}<p>You can also add one cell by hand. <a target="_blank" rel="noreferrer" href="${esc(queryURL(kind, [failed]))}">Open GeoJSON for ${label(failed)} ↗</a>, save the full response, then load that file.</p><button data-do="response" class="outline">Load saved response</button><p>Or check the provider’s own map: <a target="_blank" rel="noreferrer" href="${esc(site)}">${esc(provider)} ↗</a></p>`;
      } else note(e.message);
    } finally {
      task.abort();
      clearTimeout(timer);
      controller = null;
      busy(false);
    }
  }
  modal.onclick = async (e) => {
    e.stopPropagation();
    const b = e.target.closest('button');
    if (!b) return;
    const d = b.dataset;
    try {
      if (d.place !== undefined) pickPlace(+d.place);
      if (d.chosen !== undefined) focused(selected[+d.chosen], true);
      if (d.stored !== undefined) {
        focused(saved()[+d.stored], true);
        choose(saved()[+d.stored], false);
      }
      if (d.drop !== undefined) choose(selected[+d.drop]);
      if (d.remove !== undefined) {
        const kind = source.value,
          box = saved()[+d.remove];
        if (!confirm('Remove ' + products[kind] + ' coverage for ' + label(box) + ' from this project?'))
          return;
        const next = removeCell(p.offline[kind], box);
        if (next.cells.length) p.offline[kind] = next;
        else {
          delete p.offline[kind];
          if (p.base === kind) p.base = 'overview';
        }
        commit(null, []);
        note('Cell removed.');
        update();
      }
      switch (d.do) {
        case 'done':
          controller?.abort();
          modal.close();
          break;
        case 'home':
          focused(usa);
          break;
        case 'site':
          focused(siteBox, true);
          break;
        case 'in':
          zoom(2);
          break;
        case 'out':
          zoom(0.5);
          break;
        case 'manual': {
          const [x, y] = [...modal.querySelectorAll('.manual input')].map((i) => i.valueAsNumber * 10);
          const box = gridBounds(x, y);
          focused(box, true);
          choose(box, false);
          break;
        }
        case 'clear':
          selected = [];
          note('');
          update();
          // The Clear button is gone with the selection.
          canvas.focus({ preventScroll: true });
          break;
        case 'save':
          if (await save()) note('Project file saved with all downloaded cells.');
          break;
        case 'download':
          await start();
          break;
        case 'response': {
          const box = failed,
            kind = source.value;
          const input = document.createElement('input');
          input.type = 'file';
          input.accept = '.json,.geojson';
          input.onchange = async () => {
            try {
              const file = input.files[0];
              if (!file) return;
              const cell = serviceLayer(kind, [box], JSON.parse(await file.text()), file.name);
              if (!modal.open || kind !== source.value || controller) return;
              addLayer(layer(), [cell]);
              apply(kind, [box]);
              note('Saved response added. Verify its source date in Layer details.');
              update();
            } catch (err) {
              note(err.message);
            }
          };
          input.click();
          break;
        }
      }
    } catch (err) {
      note(err.message);
    }
  };
  document.body.append(modal);
  modal.showModal();
  function resize() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    const dpr = Math.min(devicePixelRatio, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (!view) {
      if (saved().length) focused(envelope(saved()), true);
      else focused(usa);
    } else schedule();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();
  update();
  modal.oncancel = () => controller?.abort();
  modal.onclose = () => {
    controller?.abort();
    observer.disconnect();
    modal.remove();
    closed();
  };
  overview()
    .then((data) => {
      atlas = data;
      schedule();
      if (document.activeElement === search) suggest();
    })
    .catch(() => note('Overview unavailable. Check that maps/overview.json is present.'));
}
