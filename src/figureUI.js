// The figure side of the map screen: its tabs, toolbar, sidebar panels, notes and
// the dialogs for templates. `app` gives access to the open project and to the
// shared parts of the page.
import {
  addFigure,
  applyTemplate,
  copyFigure,
  figureName,
  figureOf,
  identify,
  mapShow,
  mapSlot,
  missingFields,
  moveFigure,
  namesOf,
  freeKeys,
  hasOwnValue,
  moveScopes,
  newId,
  removeFigure,
  showing,
  templateOf,
  unusedValues,
  useStarter,
  usersOf,
  valueOf,
} from './figures.js';
import { agentGuide, problemText } from './guideText.js';
import { decode, picture, readImage, readPhoto } from './images.js';
import { layerLook, symbolOf } from './layers.js';
import { anchorAt, noteSize, placeNote } from './notes.js';
import { areaLook, sample, siteLook } from './symbols.js';
import { checkTemplate, freeName, parseTemplate, sheetName, starters, templateFile } from './templates.js';

const suggested = {
  titleBlock: 'Site map',
  reportExhibit: 'Site map',
  vicinity: 'Vicinity map',
  sitePlan: 'Site plan',
  photoSheet: 'Site photos',
};
export function figureUI(app) {
  const { $, esc, icon, btn, action, options, dialog, modal, notify, changed, map, stage } = app;
  let adjusting = false,
    // A label or callout waiting for the click that places it.
    placing = '',
    oldNumbers = null,
    told = false;

  const current = () => (app.place.startsWith('figure:') ? figureOf(app.p, app.place.slice(7)) : null);
  const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
  const picker = (attr, label, glyph) => `<button type="button" class="outline wide add" ${attr}>${icon(glyph)}${esc(label)}</button>`;

  // Tabs
  function tabs() {
    const { p, place } = app;
    const layout = place.startsWith('template:') && p.templates.find((t) => t.id === place.slice(9));
    const tab = (id, label, title, extra = '') =>
      `<button type="button" role="tab" id="place-${id.replace(':', '-')}" data-place="${id}" aria-selected="${id === place}" aria-controls="stage" tabindex="${id === place ? 0 : -1}" title="${esc(title)}">${label}${extra}</button>`;
    $('#placeTabs').innerHTML =
      tab('map', `${icon('map')}Map`, 'The working map') +
      p.figures
        .map((f) =>
          tab(
            'figure:' + f.id,
            `<b>${esc(f.number)}</b><span>${esc(f.title || 'Untitled')}</span>`,
            figureName(f),
            f.changed ? '<i class="mark" title="Its data changed"></i><span class="sr">, its data changed</span>' : '',
          ),
        )
        .join('') +
      // The layout being edited has a tab until it is closed.
      (layout ? tab(place, `${icon('layout')}<span>${esc(layout.name)} layout</span>`, 'The layout of this template') : '');
    const f = current();
    $('#placeMenu').innerHTML = `<span>${f ? esc(figureName(f)) : layout ? esc(layout.name) + ' layout' : 'Map'}</span>${icon('down')}`;
    overflow();
  }
  function overflow() {
    const list = $('#placeTabs');
    $('#allPlaces').hidden = list.scrollWidth <= list.clientWidth + 2;
  }
  function revealTab() {
    $('#placeTabs [aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  $('#placeTabs').addEventListener('keydown', (e) => {
    const list = [...$('#placeTabs').children],
      at = list.indexOf(document.activeElement);
    const next = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: list.length - 1 }[e.key];
    if (next === undefined || at < 0) return;
    e.preventDefault();
    const { place } = list[(next + list.length) % list.length].dataset;
    app.openPlace(place);
    $(`#placeTabs [data-place="${place}"]`).focus();
  });

  // Toolbar of an open figure
  function toolbar() {
    const f = current();
    $('#figureTools').hidden = !f;
    if (!f) return;
    const live = !!stage.job?.live;
    const off = live && adjusting ? '' : 'disabled';
    const spots = live || stage.job?.content || stage.job?.t.elements.some((e) => e.field && stage.job.imageOf(e));
    app.keepFocus($('#figureTools'), () => {
      $('#figureTools').innerHTML = `
        ${live ? `<button type="button" class="outline toggle" data-act="adjust" aria-pressed="${adjusting}" title="${adjusting ? 'Hold the framing still' : 'Move or zoom the map in this figure'}">${icon('hand')}<span>Adjust view</span></button>
        <button type="button" data-act="minus" title="Zoom out" aria-label="Zoom out" ${off}>${icon('minus')}</button>
        <button type="button" data-act="plus" title="Zoom in" aria-label="Zoom in" ${off}>${icon('plus')}</button>
        <button type="button" data-act="fit" title="Fit project" aria-label="Fit project" ${off}>${icon('fit')}</button>
        <b></b>` : ''}
        <button type="button" data-act="addNote:label" aria-pressed="${placing === 'label'}" ${spots ? '' : 'disabled'} title="Write on the figure">${icon('text')}<span>Label</span></button>
        <button type="button" data-act="addNote:callout" aria-pressed="${placing === 'callout'}" ${spots ? '' : 'disabled'} title="Point at something on the figure">${icon('callout')}<span>Callout</span></button>
        <button type="button" class="outline end" data-menu="figure" aria-haspopup="menu">Figure${icon('down')}</button>`;
    });
  }
  const layerCount = (id) => showing(app.p, id);
  function menu(kind) {
    const { p } = app,
      f = current(),
      at = p.figures.indexOf(f);
    if (kind === 'places')
      return [
        { id: 'place:map', label: 'Map', on: app.place === 'map' },
        ...p.figures.map((x) => ({ id: 'place:figure:' + x.id, label: figureName(x), on: x === f })),
      ];
    return [
      { id: 'copyView', label: "Copy Map's view", off: !mapSlot(templateOf(p, f)) || !!f.image },
      { id: 'duplicate', label: 'Duplicate' },
      '-',
      { id: 'moveFigure:-1', label: 'Move left', off: at === 0 },
      { id: 'moveFigure:1', label: 'Move right', off: at === p.figures.length - 1 },
      '-',
      { id: 'exportFigure', label: 'Export this figure…' },
      { id: 'manageTemplates', label: 'Figure templates…' },
      '-',
      { id: 'deleteFigure', label: 'Delete figure', danger: true },
    ];
  }

  // Sidebar: the Figure tab
  function fieldHtml(f, x) {
    const { p } = app;
    const value = valueOf(p, f, x);
    const shared = x.scope === 'project',
      own = hasOwnValue(f, x.key);
    const empty = x.required && !String(value).trim();
    const id = 'field-' + x.key;
    const notes = [x.help, empty && 'Required before export.'].filter(Boolean);
    const about = notes.length || shared ? `aria-describedby="${id}-note"` : '';
    const foot = `${notes.length ? `<span>${esc(notes.join(' '))}</span>` : ''}
      ${shared ? `<button type="button" class="inline" data-act="${own ? 'shareValue' : 'ownValue'}:${x.key}">${own ? 'Use the shared one' : 'Use a different one here'}</button>` : ''}`;
    const note = foot.trim() ? `<div class="fine ${empty ? 'needed' : ''}" id="${id}-note">${foot}</div>` : '';
    if (x.type === 'image') {
      const image = p.images[value];
      return `<div class="figureField"><span class="fieldName" id="${id}-name">${esc(x.label)}</span>${
        image
          ? `<div class="photo"><img src="${esc(image.src)}" alt=""><div><span>${esc(image.name)}</span>
            <button type="button" class="inline" data-act="pickField:${x.key}" aria-describedby="${id}-name">Replace</button>
            <button type="button" class="inline" data-act="clearField:${x.key}" aria-describedby="${id}-name">Remove</button></div></div>`
          : picker(`data-act="pickField:${x.key}" aria-describedby="${id}-name"`, 'Choose image', 'upload')
      }${note}</div>`;
    }
    const input =
      x.type === 'paragraph'
        ? `<textarea data-field="${x.key}" rows="3" ${about}>${esc(value)}</textarea>`
        : `<input data-field="${x.key}" value="${esc(value)}" ${about}>`;
    return `<div class="figureField"><label>${esc(x.label)}${input}</label>${note}</div>`;
  }
  function figurePanel() {
    const { p } = app,
      f = current(),
      t = templateOf(p, f);
    const group = (scope) => t.fields.filter((x) => x.scope === scope).map((x) => fieldHtml(f, x)).join('');
    const own = group('figure'),
      shared = group('project');
    const same = p.figures.filter((x) => x !== f && x.number === f.number);
    const left = unusedValues(f, t);
    const image = f.image && p.images[f.image.id];
    return `${f.changed ? `<div class="note changedNote"><p>The data behind this figure changed since you last checked it.</p>${btn('data-act="looksRight"', 'Looks right', 'check')}</div>` : ''}
      <div class="templateRow"><div><b>${esc(t.name)}</b><small>${esc(sheetName(t.sheet))}</small></div>
        <span><button type="button" class="outline" data-act="changeTemplate">Change</button><button type="button" class="outline" data-act="editLayout:${t.id}">Edit layout</button></span></div>
      <hr>
      <label>Title<input data-figure="title" value="${esc(f.title)}" maxlength="120" ${f.title.trim() ? '' : 'aria-describedby="titleNote"'}></label>
      ${f.title.trim() ? '' : '<p class="fine needed" id="titleNote">Required before export.</p>'}
      <label>Figure number<input data-figure="number" value="${esc(f.number)}" maxlength="12" ${same.length ? 'aria-describedby="numberNote"' : ''}></label>
      ${same.length ? `<p class="fine needed" id="numberNote">${esc(same[0].title || 'Another figure')} has this number too.</p>` : ''}
      ${own}
      ${shared ? `<h3>Same on all figures</h3>${shared}` : ''}
      ${
        mapSlot(t)
          ? `<h3>In the map area</h3><label class="sr" for="content">Content</label><select id="content" data-content>${options({ map: 'Live map of this project', image: 'A finished map or drawing' }, f.image ? 'image' : 'map')}</select>
          ${
            f.image
              ? `${image ? `<div class="photo"><img src="${esc(image.src)}" alt=""><div><span>${esc(image.name)}</span><button type="button" class="inline" data-act="pickContent">Replace</button></div></div>` : ''}
              <label>Source and date<input data-figure="source" value="${esc(f.image.source)}" aria-describedby="sourceNote"></label><p class="fine" id="sourceNote">Printed as the credit line. The legend is left out.</p>`
              : ''
          }`
          : ''
      }
      ${left.length ? `<p class="fine kept">Kept from another template: ${esc(left.join(', '))}. These return if you switch back.</p>` : ''}`;
  }

  // Sidebar: the Layers shown tab
  function shownPanel() {
    const { p } = app,
      f = current(),
      t = templateOf(p, f);
    if (f.image || !mapSlot(t))
      return `<div class="empty"><p>${f.image ? 'This figure holds a finished map, so it has no layers to show.' : `The ${esc(t.name)} template has no map, so there are no layers to show.`}</p></div>`;
    const { show } = f;
    const line = (key, label, on, mark = '') =>
      `<label class="check">${`<input type="checkbox" data-show="${key}" ${on ? 'checked' : ''}>`}${mark}<span>${esc(label)}</span></label>`;
    const { included } = app.data();
    return `<h3>Your site</h3>
      ${line('sites', 'Project features', show.sites, sample(symbolOf(included.length ? included : p.features), siteLook(p)))}
      ${line('outline', 'Review area', show.outline, sample('area', areaLook(p)))}
      <hr><h3>Reference layers</h3>
      ${p.layers
        .map((l) => line('layer:' + l.id, l.name, show.layers.includes(l.id), sample(l.features.length ? symbolOf(l.features) : 'area', layerLook(l))))
        .reverse()
        .join('')}
      ${p.layers.length ? '' : '<p class="fine">None in this project yet.</p>'}
      <button type="button" class="outline wide add" data-act="add">${icon('plus')}Add layer</button>
      <hr><h3>Labels and extras</h3>
      ${line('names', 'Feature labels', show.names)}
      ${p.groups.length ? line('groupNames', 'Group names', show.groupNames) : ''}
      ${line('labels', 'Vertex numbers', show.labels)}
      ${line('excluded', 'Features left out', show.excluded)}
      ${p.mode === 'convex' ? '' : line('ghost', 'Convex outline', show.ghost)}
      <button type="button" class="outline wide" data-act="matchMap">Show what Map shows</button>
      <p class="fine">Colors and styles are set on Map and are the same on every figure.</p>`;
  }

  // Sidebar: one note
  const noteOf = (id) => current()?.notes.find((n) => n.id === id);
  function notePanel() {
    const n = noteOf(app.view.id);
    return `${app.backTo('Figure')}<h2 class="panelTitle" tabindex="-1">${n.to[0] || n.to[1] ? 'Callout' : 'Label'}</h2>
      <label>Text<textarea data-note-text="${n.id}" rows="3" aria-describedby="noteHelp">${esc(n.text)}</textarea></label>
      <p class="fine" id="noteHelp">Leave this empty for an arrow without words.</p>
      <label>Text size<select data-note-size="${n.id}">${options(Object.fromEntries([8, 9, 10, 11, 12, 14, 16, 18, 22, 28].map((s) => [s, s + ' pt'])), String(n.size || noteSize))}</select></label>
      <p class="fine">Drag the text to move it, or the round handle to point somewhere else. The arrow keys move the text too. Notes are never screened.</p>
      <div class="panelActions">${action('deleteNote', 'Delete', 'x')}</div>`;
  }

  // Notes on the sheet can be picked, dragged and moved with the arrow keys.
  function handles() {
    const box = $('#handles');
    const f = current(),
      { job } = stage;
    if (!f || !job) return box.replaceChildren();
    const open = app.view?.kind === 'note' ? app.view.id : '';
    const pct = (v, of) => (v / of) * 100 + '%';
    const { w, h } = job.layout;
    app.keepFocus(box, () => {
      box.innerHTML = f.notes
        .map((n) => {
          const at = placeNote(n, job, stage.view());
          if (!at) return '';
          let [x, y, bw, bh] = at.box;
          const least = 18;
          if (bw < least) [x, bw] = [x - (least - bw) / 2, least];
          if (bh < least) [y, bh] = [y - (least - bh) / 2, least];
          if (x > w || y > h || x + bw < 0 || y + bh < 0) return '';
          return `<button type="button" class="noteBox ${n.id === open ? 'on' : ''}" data-note="${n.id}" aria-label="${esc(n.text.trim() ? 'Note: ' + n.text : 'Arrow')}" aria-pressed="${n.id === open}" style="left:${pct(x, w)};top:${pct(y, h)};width:${pct(bw, w)};height:${pct(bh, h)}"></button>${
            n.id === open
              ? `<button type="button" class="noteSpot" data-spot="${n.id}" aria-label="Where the note points" tabindex="-1" style="left:${pct(at.spot[0], w)};top:${pct(at.spot[1], h)}"></button>`
              : ''
          }`;
        })
        .join('');
    });
  }
  const openNote = (id, focus = true) => {
    app.show({ kind: 'note', id, from: 'figure' }, focus);
    handles();
  };
  function placeNoteAt(point) {
    const f = current();
    const anchor = anchorAt(point, stage.job, stage.view());
    if (!anchor) return notify('Click on the map or on a picture to place it.');
    const id = newId(app.p, 'n');
    const { upi } = stage.job.layout;
    const right = point[0] < stage.job.layout.w / 2 ? 1 : -1,
      down = point[1] < stage.job.layout.h / 2 ? 1 : -1;
    const callout = placing === 'callout';
    f.notes.push({ id, text: callout ? 'Callout' : 'Label', ...anchor, to: callout ? [right * 95 / upi, (down * 60) / upi] : [0, 0] });
    placing = '';
    showPlacer();
    changed(callout ? 'add callout' : 'add label');
    app.redraw();
    openNote(id, false);
    const text = app.panel.querySelector('[data-note-text]');
    text?.focus({ preventScroll: true });
    text?.select();
  }
  const over = $('#placer');
  function showPlacer() {
    over.hidden = !placing;
    app.stageHint(placing ? 'Click where it should point · Esc to cancel' : '');
    toolbar();
  }
  over.addEventListener('click', (e) => placeNoteAt(stage.toSheet(e)));

  $('#handles').addEventListener('pointerdown', (e) => {
    const target = e.target.closest('[data-note],[data-spot]');
    if (!target || e.button) return;
    e.preventDefault();
    app.leaveField();
    const id = target.dataset.note || target.dataset.spot,
      n = noteOf(id);
    const spot = !!target.dataset.spot,
      from = stage.toSheet(e),
      to = [...n.to],
      was = placeNote(n, stage.job, stage.view());
    let moved = false;
    const { upi } = stage.job.layout;
    const move = (ev) => {
      const now = stage.toSheet(ev);
      const [dx, dy] = [now[0] - from[0], now[1] - from[1]];
      if (!moved && Math.hypot(dx, dy) * stage.scale() < 4) return;
      moved = true;
      if (spot) {
        const anchor = anchorAt([was.spot[0] + dx, was.spot[1] + dy], stage.job, stage.view());
        if (!anchor || anchor.on !== n.on) return;
        n.at = anchor.at;
        // The text stays where it is while the arrow finds a new target.
        n.to = [to[0] - dx / upi, to[1] - dy / upi];
      } else n.to = [to[0] + dx / upi, to[1] + dy / upi];
      stage.redrawOver();
      handles();
    };
    const end = (ev) => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      if (moved) {
        // Dropped back on its spot, a label sits on it again.
        if (Math.hypot(...n.to) < 0.06) n.to = [0, 0];
        changed(spot ? 'move where a note points' : 'move note');
        app.redraw();
      } else if (ev.type === 'pointerup') openNote(id, false);
      handles();
      $(`#handles [data-note="${id}"]`)?.focus({ preventScroll: true });
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  });
  $('#handles').addEventListener('click', (e) => {
    const id = e.target.closest('[data-note]')?.dataset.note;
    // The mouse has opened it already.
    if (id && !e.detail) openNote(id);
  });
  $('#handles').addEventListener('keydown', (e) => {
    const n = noteOf(e.target.dataset.note);
    if (!n) return;
    const step = e.shiftKey ? 0.02 : 0.1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) {
      e.preventDefault();
      n.to = [n.to[0] + by[0], n.to[1] + by[1]];
      changed('move note', 'noteMove:' + n.id);
      app.redraw();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      deleteNote(n.id);
    }
  });
  function deleteNote(id) {
    const f = current();
    f.notes = f.notes.filter((n) => n.id !== id);
    changed('delete note');
    notify('Deleted the note.', true);
    app.closeView();
  }

  // A held view explains itself the first time someone tries to move it.
  $('#stage').addEventListener('pointerdown', (e) => {
    if (e.target !== map.canvas || !current() || adjusting || told) return;
    told = true;
    notify('This view is held still so it does not move by accident.', false, btnIn('adjust', 'Adjust view'));
  });
  const btnIn = (act, label) => `<button type="button" data-act="${act}">${esc(label)}</button>`;

  // Making figures
  async function thumbs(list) {
    for (const [key, t] of list) {
      const spot = modal.querySelector(`[data-thumb="${key}"]`);
      if (!spot) return;
      try {
        spot.replaceChildren((await app.renderer.preview(t, {}, app.mapView(), 128)).canvas);
      } catch {
        // The card still has its name and paper size.
      }
    }
  }
  function choices(chosen) {
    const { p } = app;
    const list = [
      ...p.templates.map((t) => ['p-' + t.id, t, usersOf(p, t.id).length ? `Used by ${namesOf(usersOf(p, t.id)).toLowerCase()}` : 'In this project']),
      ...starters.filter((s) => !p.templates.some((t) => t.starter === s.id)).map((s) => ['s-' + s.id, s, s.note]),
    ];
    const pick = list.some(([k]) => k === chosen) ? chosen : list[0][0];
    return [
      list,
      `<fieldset class="cards"><legend>Template</legend><div>${list
        .map(
          ([key, t, note]) => `<label class="card"><input type="radio" name="template" value="${key}" ${key === pick ? 'checked' : ''}>
          <span class="thumbBox"><span data-thumb="${key}" style="aspect-ratio:${t.sheet[0]}/${t.sheet[1]}"></span></span>
          <b>${esc(t.name)}</b><small>${esc(sheetName(t.sheet))}</small><small>${esc(note)}</small></label>`,
        )
        .join('')}</div></fieldset>`,
    ];
  }
  const chosenTemplate = (value) => (value.startsWith('s-') ? useStarter(app.p, value.slice(2)).id : value.slice(2));
  const suggest = (key) =>
    key.startsWith('s-') ? suggested[key.slice(2)] : suggested[app.p.templates.find((t) => t.id === key.slice(2))?.starter] || '';
  function newFigure() {
    const { p } = app;
    const last = p.figures.at(-1);
    const [list, cards] = choices(last ? 'p-' + last.template : 's-titleBlock');
    const first = /value="([^"]+)" checked/.exec(cards)[1];
    const title = (key) => (p.figures.some((f) => f.title === suggest(key)) ? '' : suggest(key));
    dialog(
      'New figure',
      `<label>Title<input name="title" value="${esc(title(first))}" required maxlength="120"></label>${cards}
      <p class="fine">It opens with Map's current view and layers. Boundary and data changes reach it by themselves.</p>
      ${action('importTemplate', 'Import or write a template with an agent', 'upload')}`,
      (d) => {
        const template = chosenTemplate(d.template);
        const f = addFigure(p, template, { view: app.mapView(), show: mapShow(p), title: d.title.trim() });
        adjusting = true;
        changed('add figure');
        app.openPlace('figure:' + f.id, true);
      },
      'Create figure',
    );
    modal.classList.add('wideDialog');
    const input = modal.querySelector('[name=title]');
    let typed = false;
    input.addEventListener('input', () => (typed = true));
    modal.querySelector('.cards').addEventListener('change', (e) => typed || (input.value = title(e.target.value)));
    input.select();
    thumbs(list);
  }
  function changeTemplate() {
    const f = current();
    const [list, cards] = choices('p-' + f.template);
    dialog(
      'Change template',
      `${cards}<p class="fine">Values with the same field keep their text. Others are kept in case you switch back.</p>
      ${action('importTemplate', 'Import or write a template with an agent', 'upload')}`,
      (d) => {
        const id = chosenTemplate(d.template);
        if (id === f.template) return;
        applyTemplate(app.p, f, id, app.mapView());
        changed('change template');
        app.render();
      },
      'Use template',
    );
    modal.classList.add('wideDialog');
    thumbs(list);
  }
  function manageTemplates() {
    const { p } = app;
    dialog(
      'Figure templates',
      `${
        p.templates.length
          ? `<ul class="templateList">${p.templates
              .map((t) => {
                const users = usersOf(p, t.id);
                return `<li><div><b>${esc(t.name)}</b><small>${esc(sheetName(t.sheet))} · ${users.length ? esc(namesOf(users)) : 'Not used'}</small></div>
                <button type="button" class="outline" data-act="editLayout:${t.id}">Edit layout</button>
                <button type="button" data-act="useFor:${t.id}" ${p.figures.length ? '' : 'disabled'}>Use for…</button>
                <button type="button" data-act="copyTemplate:${t.id}">Copy</button>
                <button type="button" data-act="saveTemplateFile:${t.id}">Save file</button>
                <button type="button" data-act="agentGuide:${t.id}">Copy for an agent</button>
                <button type="button" data-act="deleteTemplate:${t.id}" ${users.length ? 'disabled title="A figure uses this template"' : ''}>Delete</button></li>`;
              })
              .join('')}</ul>`
          : '<p>This project has no templates yet. One is added when you make a figure.</p>'
      }
      <hr>${action('blankTemplate', 'New blank template', 'plus')}
      ${action('importTemplate', 'Import a template', 'upload')}
      ${action('agentGuide', 'Copy guide for an agent', 'doc')}
      <p class="fine">Templates are saved in the project file. Give an agent the guide with an example of the figure you want, and import what it writes.</p>`,
    );
    modal.classList.add('wideDialog');
  }
  function useFor(id) {
    const { p } = app,
      t = p.templates.find((x) => x.id === id);
    dialog(
      `Use ${t.name} for`,
      `<div class="checks">${p.figures
        .map(
          (f) =>
            `<label class="check"><input type="checkbox" name="${f.id}" ${f.template === id ? 'checked disabled' : ''}><span>${esc(figureName(f))}<small>${esc(templateOf(p, f).name)}</small></span></label>`,
        )
        .join('')}</div>`,
      (d) => {
        const list = p.figures.filter((f) => d[f.id]);
        if (!list.length) throw Error('Choose at least one figure.');
        for (const f of list) applyTemplate(p, f, id, app.mapView());
        changed(`use one template for ${plural(list.length, 'figure')}`);
        app.render();
        notify(`${namesOf(list)} now ${list.length === 1 ? 'uses' : 'use'} ${t.name}.`, true);
      },
    );
  }

  // Import, from a file or pasted from an agent
  let incoming = null;
  function importTemplate() {
    incoming = null;
    dialog(
      'Import a template',
      `<p>Choose a template file, or paste what your agent wrote.</p>
      <div class="pairButtons">${btn('data-act="templateFile"', 'Choose file', 'folder')}${btn('data-act="agentGuide"', 'Copy guide for an agent', 'doc')}</div>
      <label>Template JSON<textarea name="json" rows="7" spellcheck="false" class="code"></textarea></label>
      <div id="importResult" role="status"></div>`,
      (d) => {
        if (!incoming?.template) throw Error('Fix the problems above first.');
        finishImport(d.how);
      },
      'Import',
    );
    modal.classList.add('wideDialog');
    let timer;
    modal.querySelector('textarea').addEventListener('input', () => {
      clearTimeout(timer);
      timer = setTimeout(checkImport, 250);
    });
  }
  function twinOf(template) {
    return app.p.templates.find((t) => t.name.toLowerCase() === template.name.toLowerCase());
  }
  // Fixed pictures on this project's templates, which an agent can name but not send.
  const placedImages = () =>
    new Set(app.p.templates.flatMap((t) => t.elements.map((e) => e.image)).filter((id) => id && app.p.images[id]));
  async function checkImport() {
    const spot = modal.querySelector('#importResult');
    const text = modal.querySelector('textarea[name=json]')?.value;
    if (!spot) return;
    incoming = null;
    if (!text.trim()) return spot.replaceChildren();
    try {
      incoming = checkTemplate(parseTemplate(text));
    } catch (e) {
      incoming = { must: [e.message], check: [], template: null };
    }
    const { must, check, template, images } = incoming;
    if (template && !images) {
      const known = placedImages();
      for (const el of template.elements) {
        if (el.type !== 'image' || el.field || !el.image) continue;
        const name = JSON.stringify(el.image);
        if (!known.has(el.image)) check.push(`The picture ${name} is not in this file or project. Choose one in the layout editor.`);
        // Ids repeat between projects, so this may be someone else's picture.
        else if (!twinOf(template)) check.push(`The picture ${name} will be ${app.p.images[el.image].name || 'one'} from this project. Make sure it is the right one.`);
      }
    }
    const list = (title, items, cls) =>
      items.length ? `<div class="${cls}"><b>${title}</b><ul>${items.map((m) => `<li>${esc(m)}</li>`).join('')}</ul></div>` : '';
    const twin = template && twinOf(template);
    const users = twin ? usersOf(app.p, twin.id) : [];
    spot.innerHTML = `${list(must.length === 1 ? 'Must fix' : `Must fix ${must.length} things`, must, 'problems warning')}${list('Check these', check, 'problems')}
      ${must.length ? btn('data-act="copyProblems"', 'Copy the list for the agent', 'doc') : ''}
      ${
        template
          ? `<div class="importPreview"><span data-preview style="aspect-ratio:${template.sheet[0]}/${template.sheet[1]}"></span><div><b>${esc(template.name)}</b><small>${esc(sheetName(template.sheet))} · ${plural(template.fields.length, 'field')}</small>
          ${
            twin
              ? `<label class="check"><input type="radio" name="how" value="update" checked><span>Update ${esc(twin.name)}<small>${users.length ? 'Changes ' + esc(namesOf(users).toLowerCase()) : 'No figure uses it yet'}</small></span></label>
            <label class="check"><input type="radio" name="how" value="add"><span>Add it as a new template</span></label>`
              : ''
          }</div></div>`
          : ''
      }`;
    if (!template) return;
    try {
      if (images) await Promise.all(Object.values(images).map((i) => decode(i.src)));
      const { canvas, unfit } = await app.renderer.preview(template, images, app.mapView());
      if (incoming?.template !== template) return;
      spot.querySelector('[data-preview]')?.replaceChildren(canvas);
      if (unfit.length)
        spot.querySelector('.importPreview > div')?.insertAdjacentHTML('beforeend', `<p class="fine needed">Text may not fit: ${esc(unfit.join(', '))}</p>`);
    } catch (e) {
      incoming = { must: [e.message], check: [], template: null };
      spot.innerHTML = list('Must fix', incoming.must, 'problems warning');
    }
  }
  function finishImport(how) {
    const { p } = app,
      { template, images = {} } = incoming;
    const source = twinOf(template),
      twin = how === 'update' && source;
    freeKeys(p, template);
    const ids = {};
    for (const [id, image] of Object.entries(images)) {
      const known = Object.entries(p.images).find(([, x]) => x.src === image.src)?.[0];
      ids[id] = known || newId(p, 'i');
      p.images[ids[id]] ??= { src: image.src, name: image.name };
    }
    const mine = placedImages();
    for (const el of template.elements) {
      if (el.type !== 'image' || el.field) continue;
      const before = source?.elements.find((x) => x.id === el.id)?.image;
      const next = ids[el.image] || (mine.has(el.image) ? el.image : before);
      if (next) el.image = next;
      else delete el.image;
    }
    // An agent never sees default text, so its answer would drop it.
    for (const field of template.fields) {
      const was = source?.fields.find((x) => x.key === field.key);
      if (was?.default && field.default === undefined && field.type !== 'image') field.default = was.default;
    }
    if (twin) {
      const was = { ...twin };
      Object.assign(twin, template);
      moveScopes(p, was, twin);
      for (const f of usersOf(p, twin.id)) applyTemplate(p, f, twin.id, app.mapView(), was);
    } else p.templates.push({ id: newId(p, 't'), ...template, name: freeName(p, template.name) });
    changed(twin ? 'update template' : 'import template');
    app.render();
    const users = twin ? usersOf(p, twin.id) : [];
    notify(
      twin ? `Updated ${twin.name}.${users.length ? ` ${namesOf(users)} changed with it.` : ''}` : `Added ${p.templates.at(-1).name}. Choose it when you make a figure.`,
      true,
      twin ? '' : btnIn('newFigure', 'New figure'),
    );
  }
  async function copyGuide(id) {
    const t = app.p.templates.find((x) => x.id === id);
    const text = agentGuide(t && { ...t });
    try {
      await navigator.clipboard.writeText(text);
      notify(t ? `Copied the guide with ${t.name}. Paste it to your agent and say what to change.` : 'Copied the guide. Paste it to your agent with an example of the figure you want.');
    } catch {
      app.download(text, 'md', 'text/markdown', 'figure-template-guide.md');
      notify('This browser did not allow copying, so the guide was downloaded instead.');
    }
  }

  // Pictures
  async function addImage(file, inches) {
    const src = inches ? await readPhoto(file, inches) : await readImage(file);
    await decode(src);
    const { p } = app;
    const known = Object.entries(p.images).find(([, x]) => x.src === src)?.[0];
    if (known) return known;
    const id = newId(p, 'i');
    p.images[id] = { src, name: file.name };
    return id;
  }
  const inchesFor = (t, key) => Math.max(1, ...t.elements.filter((e) => e.field === key).map((e) => Math.max(e.w, e.h)));
  async function setFieldImages(f, keys, files) {
    const t = templateOf(app.p, f);
    const failed = [];
    let n = 0;
    for (const [i, file] of files.slice(0, keys.length).entries()) {
      try {
        const id = await addImage(file, inchesFor(t, keys[i]));
        const field = t.fields.find((x) => x.key === keys[i]);
        const values = field.scope === 'project' && !hasOwnValue(f, field.key) ? app.p.values : f.values;
        values[field.key] = id;
        n++;
      } catch (e) {
        failed.push(e.message);
      }
    }
    if (n) changed(n === 1 ? 'choose image' : `add ${n} images`);
    app.render();
    const extra = files.length - keys.length;
    if (extra > 0) failed.push(`${plural(extra, 'picture')} did not fit in this template.`);
    if (failed.length) notify(failed.join(' '));
    sizeNote();
  }
  function sizeNote() {
    const size = Object.values(app.p.images).reduce((sum, i) => sum + i.src.length, 0);
    if (size > 60e6) notify(`The pictures in this project take up ${Math.round(size / 1e6)} MB. Saving and opening may be slow.`);
  }
  const emptyImages = (f) =>
    templateOf(app.p, f).fields.filter((x) => x.type === 'image' && x.scope === 'figure' && !valueOf(app.p, f, x)).map((x) => x.key);
  async function setContent(f, file) {
    const t = templateOf(app.p, f),
      slot = mapSlot(t);
    const id = await addImage(file, Math.max(slot.w, slot.h));
    f.image = { id, source: f.image?.source || 'Source: ' + file.name };
    changed('place finished map');
    app.render();
    sizeNote();
  }

  const handlers = {
    place: (_, id) => app.openPlace(id.slice(6)),
    newFigure,
    adjust() {
      if (!current()) return;
      adjusting = !adjusting;
      // A map that is still gliding would drift away from the view it keeps.
      if (!adjusting) map.stop();
      told = true;
      app.redraw();
      toolbar();
      if (adjusting) map.canvas.focus({ preventScroll: true });
    },
    addNote(kind) {
      placing = placing === kind ? '' : kind;
      // From the keyboard there is no spot to click, so it starts in the middle.
      if (placing && app.byKeyboard) {
        const el = stage.job.live || stage.job.content ? stage.job.layout.slot : stage.job.layout.boxes[stage.job.t.elements.find((e) => e.field && stage.job.imageOf(e)).id];
        placeNoteAt([el[0] + el[2] / 2, el[1] + el[3] / 2]);
      }
      showPlacer();
    },
    deleteNote: () => deleteNote(app.view.id),
    looksRight() {
      delete current().changed;
      changed('mark figure as checked');
      app.render();
    },
    copyView() {
      const f = current();
      f.view = [...app.mapView()];
      changed("copy Map's view");
      app.render();
      notify("This figure now shows Map's view.", true);
    },
    matchMap() {
      const f = current(),
        { base, ...show } = mapShow(app.p);
      Object.assign(f.show, show);
      changed('show what Map shows');
      app.render();
    },
    duplicate() {
      const { figure, changes } = copyFigure(app.p, current().id);
      changed('duplicate figure');
      app.openPlace('figure:' + figure.id);
      tellNumbers(changes, `Made Figure ${figure.number}. `);
    },
    moveFigure(by) {
      const f = current();
      const changes = moveFigure(app.p, f.id, Number(by));
      changed('move figure');
      app.render();
      revealTab();
      tellNumbers(changes);
    },
    deleteFigure() {
      const { p } = app,
        f = current(),
        at = p.figures.indexOf(f),
        used = p.doc.sections.filter((s) => s.figure === f.id);
      const changes = removeFigure(p, f.id);
      changed('delete figure');
      app.openPlace(p.figures.length ? 'figure:' + (p.figures[at] || p.figures[at - 1]).id : 'map');
      tellNumbers(
        changes,
        `Deleted ${figureName(f)}. ${used.length ? `${used.length === 1 ? 'A document section uses' : used.length + ' document sections use'} it. ` : ''}`,
      );
    },
    keepNumbers() {
      for (const { id, from } of oldNumbers || []) {
        const f = figureOf(app.p, id);
        if (f) f.number = from;
      }
      oldNumbers = null;
      changed('keep the old figure numbers');
      app.render();
    },
    changeTemplate,
    manageTemplates,
    useFor,
    editLayout: (id) => {
      modal.close();
      app.openPlace('template:' + id);
    },
    blankTemplate() {
      const { p } = app;
      const t = {
        id: newId(p, 't'),
        name: 'Blank template',
        sheet: [11, 8.5],
        font: 'Arial',
        color: '#212e32',
        fields: [],
        elements: [
          { id: 'e1', type: 'map', x: 0.4, y: 0.4, w: 10.2, h: 6.9 },
          { id: 'e2', type: 'text', x: 0.4, y: 7.4, w: 10.2, h: 0.4, text: 'Figure {{figure}}. {{title}}', size: 16, bold: true },
          { id: 'e3', type: 'sources', x: 0.4, y: 8, w: 10.2, h: 0.24, size: 7 },
        ],
      };
      for (let n = 2; p.templates.some((x) => x.name === t.name); n++) t.name = 'Blank template ' + n;
      p.templates.push(t);
      changed('add template');
      modal.close();
      app.openPlace('template:' + t.id);
    },
    copyTemplate(id) {
      const { p } = app,
        t = p.templates.find((x) => x.id === id);
      const { starter: _, ...rest } = structuredClone(t);
      const copy = { ...rest, id: newId(p, 't') };
      const base = t.name.replace(/ copy( \d+)?$/, '');
      copy.name = freeName(p, base, ' copy');
      p.templates.push(copy);
      changed('copy template');
      manageTemplates();
    },
    deleteTemplate(id) {
      const { p } = app,
        t = p.templates.find((x) => x.id === id);
      p.templates = p.templates.filter((x) => x !== t);
      changed('delete template');
      if (app.place === 'template:' + id) app.openPlace('map');
      manageTemplates();
      notify(`Deleted ${t.name}.`, true);
    },
    saveTemplateFile(id) {
      const t = app.p.templates.find((x) => x.id === id);
      app.download(JSON.stringify(templateFile(t, app.p.images), null, 2), 'json', 'application/json', app.fileName('figure-template.json', t.name));
      notify(`Saved ${t.name} with its default text and artwork.`);
    },
    importTemplate,
    async templateFile() {
      const [file] = await app.pick('.json,.txt,.md');
      if (file) await openTemplateFile(file);
    },
    async copyProblems() {
      await navigator.clipboard.writeText(problemText(incoming.must, incoming.check));
      notify('Copied. Paste it to your agent, then paste its new answer here.');
    },
    agentGuide: copyGuide,
    async pickField(key) {
      const f = current();
      const files = await app.pick('image/png,image/jpeg', key.startsWith('photo'));
      if (!files.length) return;
      // Several photos chosen at once fill the empty spaces after this one.
      const rest = emptyImages(f).filter((k) => k !== key);
      await setFieldImages(f, [key, ...rest], files);
    },
    clearField(key) {
      const f = current(),
        field = templateOf(app.p, f).fields.find((x) => x.key === key);
      if (field.scope === 'project' && !hasOwnValue(f, key)) delete app.p.values[key];
      else f.values[key] = '';
      changed('remove image');
      app.render();
    },
    ownValue(key) {
      const f = current();
      f.values[key] = valueOf(app.p, f, templateOf(app.p, f).fields.find((x) => x.key === key));
      changed('use a different value here');
      app.render();
      app.panel.querySelector(`[data-field="${key}"]`)?.focus();
    },
    shareValue(key) {
      delete current().values[key];
      changed('use the shared value');
      app.render();
    },
    async pickContent() {
      const f = current();
      const [file] = await app.pick('image/png,image/jpeg');
      if (file) await setContent(f, file);
      else app.render();
    },
    showIn: (ids) => showIn(ids.split('-')),
  };
  // Say which numbers moved, and offer the way back.
  function tellNumbers(changes, before = '') {
    oldNumbers = changes.length ? changes : null;
    if (!changes.length) return before && notify(before.trim(), true);
    const shown = changes.slice(0, 4).map((c) => `${c.from} is now ${c.to}`);
    const more = changes.length - shown.length;
    notify(`${before}Figure ${shown.join(', ')}${more ? ` and ${more} more changed` : ''}.`, true, btnIn('keepNumbers', 'Keep the old numbers'));
  }
  async function openTemplateFile(file) {
    if (!modal.querySelector('textarea[name=json]')) importTemplate();
    modal.querySelector('textarea[name=json]').value = await file.text();
    await checkImport();
  }

  // Which figures show a layer. New layers show on Map and on the open figure.
  const showInHtml = (l) => {
    const { p } = app;
    if (!p.figures.length) return '';
    return `<fieldset class="showIn"><legend>Show in</legend><label class="check"><input type="checkbox" name="in-map" ${l.visible ? 'checked' : ''}>Map</label>
      ${p.figures.map((f) => `<label class="check"><input type="checkbox" name="in-${f.id}" ${f.show.layers.includes(l.id) ? 'checked' : ''}><span>${esc(figureName(f))}</span></label>`).join('')}</fieldset>`;
  };
  function putIn(l, data) {
    const { p } = app;
    if (!p.figures.length) return;
    l.visible = !!data['in-map'];
    for (const f of p.figures) {
      const has = f.show.layers.includes(l.id),
        want = !!data['in-' + f.id];
      if (want && !has) f.show.layers.push(l.id);
      if (!want && has) f.show.layers = f.show.layers.filter((id) => id !== l.id);
    }
  }
  function showIn(ids) {
    const { p } = app;
    const layers = p.layers.filter((l) => ids.includes(l.id));
    if (!layers.length) return;
    if (layers.length === 1)
      return dialog(`Show ${layers[0].name} in`, showInHtml(layers[0]), (d) => {
        putIn(layers[0], d);
        changed('choose where a layer shows');
        app.render();
      });
    dialog(
      `Show ${layers.length} new layers in`,
      `<div class="checks">${p.figures.map((f) => `<label class="check"><input type="checkbox" name="${f.id}" ${layers.every((l) => f.show.layers.includes(l.id)) ? 'checked' : ''}><span>${esc(figureName(f))}</span></label>`).join('')}</div>`,
      (d) => {
        for (const f of p.figures) {
          const others = f.show.layers.filter((id) => !ids.includes(id));
          f.show.layers = d[f.id] ? [...others, ...ids] : others;
        }
        changed('choose where layers show');
        app.render();
      },
    );
  }

  let redraw;
  return {
    current,
    tabs,
    toolbar,
    handles,
    overflow,
    revealTab,
    menu,
    showInHtml,
    putIn,
    showIn,
    openTemplateFile,
    layerCount,
    isAdjusting: () => adjusting,
    panel: () => (app.view?.kind === 'note' ? notePanel() : app.tab === 'shown' ? shownPanel() : figurePanel()),
    hasNote: (id) => !!noteOf(id),
    // Leaving a figure holds its view still again.
    leave(keep) {
      if (!keep) adjusting = false;
      placing = '';
      showPlacer();
    },
    // Escape stops placing a note. Says whether there was one.
    cancel() {
      if (!placing) return false;
      placing = '';
      showPlacer();
      return true;
    },
    owns: (key) => Object.hasOwn(handlers, key),
    act: async (key, arg, id) => handlers[key](arg, id),
    // New layers join the figure that is open, so they show where they were added.
    joined(layers) {
      identify(app.p);
      const f = app.shownFigure();
      if (f && !f.image) f.show.layers.push(...layers.map((l) => l.id).filter((id) => !f.show.layers.includes(id)));
    },
    // A figure that holds a finished map or drawing.
    async fromPicture(file) {
      const { p } = app;
      const last = [...p.figures].reverse().find((f) => mapSlot(templateOf(p, f)));
      const id = await addImage(file, 11);
      modal.close();
      const f = addFigure(p, last?.template || useStarter(p, 'reportExhibit').id, { view: app.mapView(), title: file.name.replace(/\.[^.]+$/, '').replaceAll('_', ' ') });
      f.image = { id, source: 'Source: ' + file.name };
      changed('make figure from picture');
      app.openPlace('figure:' + f.id);
      sizeNote();
    },
    // Pictures dropped on a figure. Says whether they were used.
    async drop(files) {
      const f = current();
      if (!f || !files.every((x) => /^image\/(png|jpeg)$/.test(x.type))) return false;
      const keys = emptyImages(f);
      if (keys.length) await setFieldImages(f, keys, files);
      else if (mapSlot(templateOf(app.p, f)) && files.length === 1) await setContent(f, files[0]);
      else notify('This figure has no empty space for a picture. Remove one first, or choose Replace in the sidebar.');
      return true;
    },
    input(t) {
      const f = current();
      if (!f) return;
      const d = t.dataset;
      let key;
      if (d.figure !== undefined) {
        if (d.figure === 'source') f.image.source = t.value;
        else f[d.figure] = t.value;
        key = 'figure:' + d.figure;
      } else if (d.field !== undefined) {
        const field = templateOf(app.p, f).fields.find((x) => x.key === d.field);
        const values = field.scope === 'project' && !hasOwnValue(f, field.key) ? app.p.values : f.values;
        values[field.key] = t.value;
        key = 'field:' + d.field;
      } else if (d.noteText !== undefined) {
        noteOf(d.noteText).text = t.value;
        key = 'note:' + d.noteText;
      } else return;
      changed(d.noteText !== undefined ? 'edit note' : 'edit figure', `${key}:${f.id}`);
      if (d.figure) tabs();
      cancelAnimationFrame(redraw);
      redraw = requestAnimationFrame(app.redraw);
    },
    change(t) {
      const f = current();
      if (!f) return;
      const d = t.dataset;
      if (d.show !== undefined) {
        const [key, layer] = d.show.split(':');
        if (layer) f.show.layers = t.checked ? [...f.show.layers, layer] : f.show.layers.filter((id) => id !== layer);
        else f.show[key] = t.checked;
        changed('change what a figure shows');
        app.redraw();
      } else if (d.content !== undefined) {
        if (t.value === 'image') return handlers.pickContent().catch((e) => (app.render(), notify(e.message)));
        delete f.image;
        changed('return to the live map');
        app.render();
      } else if (d.noteSize !== undefined) {
        noteOf(d.noteSize).size = Number(t.value);
        changed('change note size');
        app.redraw();
      } else if (d.figure !== undefined || d.field !== undefined) app.later();
    },
    missing: (f) => missingFields(app.p, f, templateOf(app.p, f)),
    picture: (id) => picture(app.p.images[id]?.src),
    addImage,
  };
}
