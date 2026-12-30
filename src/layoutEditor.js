// Edit the layout of a template on the sheet itself, with a real figure in it.
import { applyTemplate, figureName, keyTaken, mapShow, moveScopes, namesOf, newId, usersOf } from './figures.js';
import {
  builtIns,
  checkTemplate,
  elementTypes,
  fieldScopes,
  fieldTypes,
  fonts,
  freeName,
  resizeSheet,
  sheetName,
  sheets,
  tokens,
  unknownNames,
} from './templates.js';

const round = (v) => Math.round(v * 100) / 100;
const least = (el) => (el.type === 'map' ? 2 : 0.1);
const single = ['map', 'legend', 'sources'];
export const plainText = (t, text) =>
  text.replace(/\{\{(\w+)\}\}/g, (raw, k) => (Object.hasOwn(builtIns, k) && builtIns[k]) || t.fields.find((f) => f.key === k)?.label || raw);
export function elementName(t, el) {
  if (el.type === 'text') return plainText(t, el.text).trim().slice(0, 40) || 'Empty text';
  if (el.type === 'image') return el.field ? t.fields.find((f) => f.key === el.field)?.label || 'Image' : 'Picture';
  return elementTypes[el.type];
}

// What sits on a filled box, which moves along with it.
export function ridersOf(t, box) {
  if (box.type !== 'box' || !box.fill) return [];
  const slack = 0.02;
  return t.elements
    .slice(t.elements.indexOf(box) + 1)
    .filter(
      (e) =>
        e.x >= box.x - slack &&
        e.y >= box.y - slack &&
        e.x + e.w <= box.x + box.w + slack &&
        e.y + e.h <= box.y + box.h + slack,
    );
}
// Move `box` so that one of its edges or its middle meets a line nearby. `sides`
// says which of the three may move, for each axis.
export function snapTo(box, others, [width, height], near, sides = [[0, 0.5, 1], [0, 0.5, 1]]) {
  return [0, 1].map((axis) => {
    const [at, size] = [box[axis], box[axis + 2]];
    const total = axis ? height : width;
    const lines = [0, total / 2, total, ...others.flatMap((o) => [0, 0.5, 1].map((k) => o[axis] + k * o[axis + 2]))];
    let best = null;
    for (const side of sides[axis])
      for (const line of lines) {
        const by = line - (at + side * size);
        if (Math.abs(by) <= near && (!best || Math.abs(by) < Math.abs(best.by) - 1e-9)) best = { by, line };
      }
    return best;
  });
}

export function layoutEditor(app) {
  const { $, esc, icon, btn, action, options, dialog, modal, notify, changed, stage } = app;
  const handles = $('#handles');
  // Wording that names a field which does not exist yet. It is kept until it does.
  const waiting = new Map();
  const waitKey = (el) => T().id + ':' + el.id;
  const waitText = (t, text) => {
    const names = unknownNames(t, text);
    return names.length
      ? `There is no text field with the key ${names.map((k) => `{{${k}}}`).join(' or ')} yet. Add it on the Template tab and this wording goes on the sheet.`
      : '';
  };
  let guides = [],
    // The figure that the editor was opened from.
    from = null;

  const T = () => app.p.templates.find((t) => 'template:' + t.id === app.place);
  const chosen = () => (app.view?.kind === 'element' ? T()?.elements.find((e) => e.id === app.view.id) : null);
  const narrow = () => innerWidth < 900;
  const boxOf = (e) => [e.x, e.y, e.w, e.h];

  function sample(t) {
    const users = usersOf(app.p, t.id);
    const f = users.find((x) => x.id === from) || users[0];
    const plain = { id: 'sample', number: '1', title: 'Figure title', values: {}, show: mapShow(app.p) };
    return { ...plain, ...f, view: f?.view || app.mapView(), image: undefined, notes: [] };
  }
  function draw() {
    const t = T();
    // A legend that grows would move the boxes away from where they are kept.
    const fixed = { ...t, elements: t.elements.map((e) => (e.grow ? { ...e, grow: false } : e)) };
    stage.drawFigure(app.p, sample(t), fixed, app.data(), true);
    drawBoxes();
  }
  const pct = (v, of) => (v / of) * 100 + '%';
  function drawBoxes() {
    const t = T(),
      on = chosen();
    const [W, H] = t.sheet;
    const place = ([x, y, w, h]) => `left:${pct(x, W)};top:${pct(y, H)};width:${pct(w, W)};height:${pct(h, H)}`;
    const grips = !on
      ? []
      : on.type === 'line'
        ? on.w >= on.h
          ? ['w', 'e']
          : ['n', 's']
        : ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    app.keepFocus(handles, () => {
      handles.innerHTML =
        t.elements
          .map(
            (e) =>
              `<button type="button" class="elBox ${e === on ? 'on' : ''}" data-el="${e.id}" tabindex="${e === on ? 0 : -1}" aria-pressed="${e === on}" aria-label="${esc(elementTypes[e.type] + ': ' + elementName(t, e))}" style="${place(boxOf(e))}"></button>`,
          )
          .join('') +
        grips
          .map((g) => {
            const x = on.x + (g.includes('w') ? 0 : g.includes('e') ? on.w : on.w / 2),
              y = on.y + (g.includes('n') ? 0 : g.includes('s') ? on.h : on.h / 2);
            return `<span class="grip ${g}" data-grip="${g}" style="left:${pct(x, W)};top:${pct(y, H)}"></span>`;
          })
          .join('') +
        guides
          .map(([axis, at]) => `<i class="guide" style="${axis ? `top:${pct(at, H)};left:0;right:0` : `left:${pct(at, W)};top:0;bottom:0`}"></i>`)
          .join('');
    });
  }

  // Keep a change only if the template still works with it.
  function commit(label, key) {
    const t = T();
    const { must } = checkTemplate({ ...t, sheet: { width: t.sheet[0], height: t.sheet[1] } });
    if (must.length) {
      app.revert();
      notify(must[0]);
      return false;
    }
    for (const f of usersOf(app.p, t.id)) applyTemplate(app.p, f, t.id, app.mapView());
    changed(label, key);
    return true;
  }
  const inches = (e) => stage.toSheet(e).map((v) => v / stage.job.layout.upi);
  const tolerance = (px) => px / (stage.scale() * stage.job.layout.upi);
  // The front element under the pointer. An open box is picked by its edge, so what
  // it surrounds can still be reached.
  function hit([px, py]) {
    const near = tolerance(6);
    return [...T().elements].reverse().find((e) => {
      const slack = e.type === 'line' || e.type === 'box' ? near : 0;
      const inside = (by) => px >= e.x - by && px <= e.x + e.w + by && py >= e.y - by && py <= e.y + e.h + by;
      return inside(slack) && !(e.type === 'box' && !e.fill && inside(-near));
    });
  }
  function select(id, focus = false) {
    if (id) app.show({ kind: 'element', id, from: 'template' }, focus);
    else if (app.view) app.show(null, false);
    drawBoxes();
    if (id && !focus) handles.querySelector(`[data-el="${id}"]`)?.focus({ preventScroll: true });
  }
  handles.addEventListener('pointerdown', (e) => {
    if (!T() || e.button) return;
    e.preventDefault();
    app.leaveField();
    const start = inches(e);
    const grip = e.target.closest('[data-grip]')?.dataset.grip;
    const el = grip ? chosen() : hit(start);
    if (!grip && el?.id !== chosen()?.id) select(el?.id);
    if (!el) return;
    const t = T(),
      was = boxOf(el),
      riders = grip ? [] : ridersOf(t, el).map((e) => [e, e.x, e.y]),
      others = t.elements.filter((x) => x !== el && !riders.some(([e]) => e === x)).map(boxOf);
    let moved = false,
      frame;
    const move = (ev) => {
      const now = inches(ev);
      let [dx, dy] = [now[0] - start[0], now[1] - start[1]];
      if (!moved && Math.hypot(dx, dy) < tolerance(3)) return;
      moved = true;
      const near = ev.altKey ? 0 : tolerance(6);
      const [W, H] = t.sheet;
      let next;
      if (!grip) {
        next = [was[0] + dx, was[1] + dy, was[2], was[3]];
        // Shift keeps the move straight.
        if (ev.shiftKey) next[Math.abs(dx) > Math.abs(dy) ? 1 : 0] = was[Math.abs(dx) > Math.abs(dy) ? 1 : 0];
        const found = near ? snapTo(next, others, t.sheet, near) : [];
        found.forEach((s, axis) => s && (next[axis] += s.by));
        guides = found.map((s, axis) => s && [axis, s.line]).filter(Boolean);
        next[0] = Math.max(0, Math.min(W - was[2], next[0]));
        next[1] = Math.max(0, Math.min(H - was[3], next[1]));
      } else {
        const [left, top] = [grip.includes('w'), grip.includes('n')];
        const sideways = left || grip.includes('e'),
          upright = top || grip.includes('s');
        const raw = [
          left ? was[0] + dx : was[0],
          top ? was[1] + dy : was[1],
          sideways ? was[2] + (left ? -dx : dx) : was[2],
          upright ? was[3] + (top ? -dy : dy) : was[3],
        ];
        const sides = [sideways ? [left ? 0 : 1] : [], upright ? [top ? 0 : 1] : []];
        const found = near ? snapTo(raw, others, t.sheet, near, sides) : [];
        guides = found.map((s, axis) => s && [axis, s.line]).filter(Boolean);
        next = [...was];
        [sideways && left, upright && top].forEach((first, axis) => {
          if (!(axis ? upright : sideways)) return;
          const end = was[axis] + was[axis + 2],
            by = found[axis]?.by || 0;
          const edge = Math.max(0, Math.min(t.sheet[axis], (first ? raw[axis] : raw[axis] + raw[axis + 2]) + by));
          if (first) {
            next[axis] = Math.min(edge, end - least(el));
            next[axis + 2] = end - next[axis];
          } else next[axis + 2] = Math.max(least(el), edge - was[axis]);
        });
      }
      [el.x, el.y, el.w, el.h] = next.map(round);
      for (const [e, x, y] of riders) {
        e.x = round(x + el.x - was[0]);
        e.y = round(y + el.y - was[1]);
      }
      frame ??= requestAnimationFrame(() => {
        frame = null;
        draw();
      });
    };
    const end = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', end);
      removeEventListener('pointercancel', end);
      cancelAnimationFrame(frame);
      guides = [];
      if (moved) {
        commit(grip ? 'resize element' : 'move element');
        app.render();
      }
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  });
  handles.addEventListener('keydown', (e) => {
    if (!T()) return;
    const el = chosen();
    if (!el) return;
    const step = e.shiftKey ? 0.01 : 0.05;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) {
      e.preventDefault();
      const [W, H] = T().sheet;
      const riders = ridersOf(T(), el),
        { x, y } = el;
      el.x = round(Math.max(0, Math.min(W - el.w, x + by[0])));
      el.y = round(Math.max(0, Math.min(H - el.h, y + by[1])));
      for (const e of riders) {
        e.x = round(e.x + el.x - x);
        e.y = round(e.y + el.y - y);
      }
      commit('move element', 'elMove:' + el.id);
      app.render();
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      acts.elDelete();
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      select(null);
    }
  });

  // Toolbar
  function toolbar() {
    const t = T();
    $('#editorTools').hidden = !t;
    if (!t) return;
    const users = usersOf(app.p, t.id);
    const one = users.length > 1 && users.find((f) => f.id === from);
    app.keepFocus($('#editorTools'), () => {
      $('#editorTools').innerHTML = `<button type="button" class="outline" data-menu="addElement" aria-haspopup="menu" ${narrow() ? 'disabled' : ''}>${icon('plus')}Add${icon('down')}</button>
        <p>${users.length ? `Changes ${esc(namesOf(users).toLowerCase())}` : 'No figure uses this template yet'}</p>
        ${one ? `<button type="button" class="outline" data-act="onlyThis">Change only Figure ${esc(one.number)}</button>` : ''}
        <button type="button" class="primary end" data-act="editorDone">Done</button>`;
    });
  }
  const menu = () => {
    const t = T();
    return Object.entries(elementTypes).map(([type, label]) => ({
      id: 'elAdd:' + type,
      label,
      off: single.includes(type) && t.elements.some((e) => e.type === type),
    }));
  };

  // Sidebar
  const select_ = (attr, label, choices, value) => `<label>${label}<select ${attr}>${options(choices, String(value))}</select></label>`;
  const number = (key, label, value, min, max) =>
    `<label>${label}<input type="number" data-prop="${key}" value="${value}" min="${min}" max="${max}" step="0.01" required></label>`;
  const check = (key, label, on) => `<label class="check"><input type="checkbox" data-prop="${key}" ${on ? 'checked' : ''}>${label}</label>`;
  const color = (key, label, value) => `<label class="custom">${label}<input type="color" data-prop="${key}" value="${value}"></label>`;
  const sizeOf = (el) => el.size || (el.type === 'sources' ? 8 : 11);
  function props(t, el) {
    const align = select_('data-prop="align"', 'Align', { left: 'Left', center: 'Center', right: 'Right' }, el.align || 'left');
    const size = `<label>Size (pt)<input type="number" data-prop="size" value="${sizeOf(el)}" min="4" max="144" step="0.5" required></label>`;
    const ink = color('color', 'Color', el.color || t.color);
    const weight = `<label>Line width (pt)<input type="number" data-prop="weight" value="${el.weight ?? 1}" min="0" max="12" step="0.25" required></label>`;
    const images = t.fields.filter((f) => f.type === 'image');
    switch (el.type) {
      case 'text':
        return `<label>Text<textarea data-prop="text" rows="3" spellcheck="true" aria-describedby="textError">${esc(waiting.get(waitKey(el)) ?? el.text)}</textarea></label>
          <div class="fieldError" id="textError" role="alert">${esc(waitText(t, waiting.get(waitKey(el)) ?? ''))}</div>
          <label class="sr" for="insertField">Insert a field</label><select id="insertField" data-insert-field><option value="">Insert a field…</option>${options(
            { ...builtIns, ...Object.fromEntries(t.fields.filter((f) => f.type !== 'image').map((f) => [f.key, f.label])) },
            '',
          )}</select>
          <div class="pair">${size}${align}</div>
          ${select_('data-prop="valign"', 'Position in box', { top: 'Top', middle: 'Middle', bottom: 'Bottom' }, el.valign || 'middle')}
          ${check('bold', 'Bold', el.bold)}${ink}`;
      case 'legend':
        return `<div class="pair">${size}<label>Columns<input type="number" data-prop="columns" value="${el.columns || 1}" min="1" max="6" step="1" required></label></div>
          ${check('grow', 'Take room from the map when it is full', el.grow)}`;
      case 'sources':
        return `<div class="pair">${size}${align}</div>${ink}<p class="fine">Credits the data on the map. It is filled in for you.</p>`;
      case 'map':
        return `${check('scaleBar', 'Scale bar', el.scaleBar !== false)}${check('northArrow', 'North arrow', el.northArrow !== false)}
          ${select_('data-prop="basemap"', 'New figures start with', { '': "Map's basemap", overview: 'US overview', grid: 'Coordinate grid' }, el.basemap || '')}
          <label>Starting width (miles)<input type="number" data-prop="startMiles" value="${el.startMiles ?? ''}" min="0.1" max="3000" step="any" placeholder="Map's current view"></label>
          <p class="fine">For a locator map, set a width such as 260.</p>`;
      case 'image': {
        const image = app.p.images[el.image];
        return `<label>Picture<select data-prop="field">${options(
          { '': 'The same on every sheet', ...Object.fromEntries(images.map((f) => [f.key, 'Field: ' + f.label])) },
          el.field || '',
        )}</select></label>
          ${
            el.field
              ? '<p class="fine">Each figure chooses its own picture in the Figure panel.</p>'
              : image
                ? `<div class="photo"><img src="${esc(image.src)}" alt=""><div><span>${esc(image.name)}</span><button type="button" class="inline" data-act="elPicture">Replace</button></div></div>`
                : `<button type="button" class="outline wide add" data-act="elPicture">${icon('upload')}Choose image</button>`
          }
          ${select_('data-prop="fit"', 'Fit', { contain: 'Show the whole picture', cover: 'Fill the box' }, el.fit || 'contain')}`;
      }
      case 'box':
        return `${weight}${ink}${check('filled', 'Fill the box', !!el.fill)}${el.fill ? color('fill', 'Fill color', el.fill) : ''}`;
      default:
        return `${weight}${ink}`;
    }
  }
  function elementPanel(t, el) {
    const at = t.elements.indexOf(el);
    const [W, H] = t.sheet;
    const flat = el.type === 'line';
    return `${app.backTo('Template')}<h2 class="panelTitle" tabindex="-1">${elementTypes[el.type]}</h2>
      <div class="props">${props(t, el)}
      <h3>Position in inches</h3>
      <div class="pair">${number('x', 'Left', el.x, 0, W)}${number('y', 'Top', el.y, 0, H)}</div>
      <div class="pair">${number('w', 'Width', el.w, flat ? 0 : least(el), W)}${number('h', 'Height', el.h, flat ? 0 : least(el), H)}</div></div>
      <div class="pairButtons"><button type="button" class="outline" data-act="elOrder:1" ${at === t.elements.length - 1 ? 'disabled' : ''}>Bring forward</button>
      <button type="button" class="outline" data-act="elOrder:-1" ${at === 0 ? 'disabled' : ''}>Send back</button></div>
      <div class="panelActions">${single.includes(el.type) ? '' : action('elCopy', 'Duplicate', 'plus')}${action('elDelete', 'Delete', 'x')}</div>`;
  }
  function panel() {
    const t = T();
    if (narrow())
      return `<div class="empty"><p>The layout editor needs a wider window. Make this one at least 900 pixels wide, or work on a computer.</p>${btn('data-act="editorDone"', 'Go back')}</div>`;
    const el = chosen();
    if (el) return elementPanel(t, el);
    const paper = Object.entries(sheets).find(([, s]) => s[0] === t.sheet[0] && s[1] === t.sheet[1])?.[0] || 'custom';
    return `<div class="props"><label>Template name<input data-tprop="name" value="${esc(t.name)}" maxlength="60" required></label>
      ${select_('data-tprop="paper"', 'Paper', { ...Object.fromEntries(Object.keys(sheets).map((k) => [k, k])), custom: 'Other size' }, paper)}
      <div class="pair"><label>Width (in)<input type="number" data-tprop="width" value="${t.sheet[0]}" min="4" max="36" step="0.01" required></label>
      <label>Height (in)<input type="number" data-tprop="height" value="${t.sheet[1]}" min="4" max="36" step="0.01" required></label></div>
      <div class="pair">${select_('data-tprop="font"', 'Font', Object.fromEntries(fonts.map((f) => [f, f])), t.font)}<label>Text color<input type="color" data-tprop="color" value="${t.color}"></label></div></div>
      <hr><h3>Fields to fill in</h3>
      ${t.fields.length ? `<ul class="groups">${t.fields.map((f) => `<li><button type="button" data-act="fieldEdit:${f.key}"><span>${esc(f.label)}<small>${fieldTypes[f.type]} · ${fieldScopes[f.scope]}${f.required ? ' · Required' : ''}</small></span>${icon('right')}</button></li>`).join('')}</ul>` : ''}
      <button type="button" class="outline wide add" data-act="fieldEdit">${icon('plus')}Add field</button>
      <hr><h3>On the sheet, front to back</h3>
      <ul class="groups">${t.elements
        .map(
          (e) =>
            `<li><button type="button" data-act="elSelect:${e.id}"><span>${esc(elementName(t, e))}${['text', 'image'].includes(e.type) ? `<small>${elementTypes[e.type]}</small>` : ''}</span>${icon('right')}</button></li>`,
        )
        .reverse()
        .join('')}</ul>
      <div class="panelActions">${action('saveTemplateFile:' + t.id, 'Save template file', 'save')}${action('agentGuide:' + t.id, 'Copy for an agent', 'doc')}</div>`;
  }

  // Fields
  const keyFrom = (label, t, type) => {
    const words = label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
    let base = (words[0] + words.slice(1).map((w) => w[0].toUpperCase() + w.slice(1)).join('')).slice(0, 30);
    if (!/^[a-z]/.test(base)) base = 'field' + base;
    let key = base;
    for (let n = 2; Object.hasOwn(builtIns, key) || key === 'today' || t.fields.some((f) => f.key === key) || keyTaken(app.p, key, type); n++) key = base + n;
    return key;
  };
  function fieldEdit(key) {
    const t = T(),
      f = t.fields.find((x) => x.key === key);
    const used = f && t.elements.some((e) => e.field === key || (e.type === 'text' && tokens(e.text).includes(key)));
    dialog(
      f ? 'Edit field' : 'Add field',
      `<label>Name<input name="label" value="${esc(f?.label || '')}" required maxlength="60"></label>
      <div class="pair">${f ? `<label>Type<select disabled>${options(fieldTypes, f.type)}</select></label>` : `<label>Type<select name="type">${options(fieldTypes, 'line')}</select></label>`}
      <label>Value<select name="scope">${options(fieldScopes, f?.scope || 'figure')}</select></label></div>
      <label>Help text<input name="help" value="${esc(f?.help || '')}" maxlength="160"></label>
      ${f?.type === 'image' ? '' : `<label>Default text${f?.type === 'line' ? `<input name="default" value="${esc(f.default || '')}" aria-describedby="todayHelp">` : `<textarea name="default" rows="2" aria-describedby="todayHelp">${esc(f?.default || '')}</textarea>`}</label><p class="fine" id="todayHelp">Type {{today}} for the date a figure is made.</p>`}
      <label class="check"><input type="checkbox" name="required" ${f?.required ? 'checked' : ''}>Required before export</label>
      ${f ? '' : '<label class="check"><input type="checkbox" name="place" checked>Place it on the sheet</label>'}
      ${f ? action('fieldDelete:' + key, used ? 'Delete field and take it off the sheet' : 'Delete field', 'x') : ''}`,
      (d) => {
        const label = d.label.trim();
        if (!label) throw Error('Enter a name.');
        const type = f?.type || d.type,
          was = { ...t };
        const text = (d.default || '').replace(/\r\n?/g, '\n');
        const starting = type === 'line' ? text.replace(/\s*\n\s*/g, ' ').trim() : text;
        const next = {
          key: key || keyFrom(label, t, type),
          label,
          type,
          scope: d.scope,
          ...(d.help.trim() && { help: d.help.trim() }),
          ...(type !== 'image' && starting && { default: starting }),
          ...(d.required && { required: true }),
        };
        if (f) t.fields = t.fields.map((x) => (x === f ? next : x));
        else t.fields = [...t.fields, next];
        if (d.place) {
          const [W, H] = t.sheet;
          const size = type === 'image' ? [2, 1.5] : [3, type === 'paragraph' ? 0.8 : 0.35];
          add(
            type === 'image'
              ? { type, field: next.key }
              : { type: 'text', text: `{{${next.key}}}`, ...(type === 'paragraph' && { valign: 'top' }) },
            [round((W - size[0]) / 2), round((H - size[1]) / 2), ...size],
          );
        }
        moveScopes(app.p, was, t);
        for (const e of t.elements) {
          const text = waiting.get(waitKey(e));
          if (text === undefined || unknownNames(t, text).length) continue;
          e.text = text;
          waiting.delete(waitKey(e));
        }
        if (commit(f ? 'edit field' : 'add field')) app.render();
      },
      f ? 'Apply' : 'Add field',
    );
  }
  function add(el, [x, y, w, h]) {
    const t = T();
    let n = t.elements.length + 1;
    while (t.elements.some((e) => e.id === 'e' + n)) n++;
    const made = { id: 'e' + n, ...el, x, y, w, h };
    t.elements.push(made);
    // A deleted element may have had this id.
    waiting.delete(waitKey(made));
    app.show({ kind: 'element', id: made.id, from: 'template' }, false);
    return made;
  }

  const acts = {
    elSelect: (id) => select(id, true),
    elAdd(type) {
      const t = T(),
        [W, H] = t.sheet;
      const size = {
        map: [W * 0.7, H * 0.6],
        text: [3, 0.4],
        legend: [2.6, 1.4],
        sources: [Math.min(6, W - 1), 0.25],
        image: [2, 1.5],
        box: [3, 1.5],
        line: [3, 0],
      }[type].map(round);
      const rest = { text: { text: 'New text', size: 12 }, box: { weight: 1 }, line: { weight: 1 }, sources: { size: 7.5 } }[type];
      if (type === 'map' && !t.elements.some((e) => e.type === 'sources'))
        add({ type: 'sources', size: 7.5 }, [round(W * 0.15), round(H * 0.82), round(W * 0.7), 0.25]);
      const el = add({ type, ...rest }, [round((W - size[0]) / 2), round((H - size[1]) / 2), ...size]);
      if (!commit('add ' + elementTypes[type].toLowerCase())) return;
      app.render();
      handles.querySelector(`[data-el="${el.id}"]`)?.focus({ preventScroll: true });
    },
    elCopy() {
      const t = T(),
        { id: _, x, y, w, h, ...rest } = structuredClone(chosen());
      add(rest, [round(Math.min(t.sheet[0] - w, x + 0.2)), round(Math.min(t.sheet[1] - h, y + 0.2)), w, h]);
      commit('duplicate element');
      app.render();
    },
    elDelete() {
      const t = T(),
        el = chosen();
      t.elements = t.elements.filter((e) => e !== el);
      if (!commit('delete element')) return app.render();
      app.show(null, false);
      app.render();
      notify(`Deleted ${elementTypes[el.type].toLowerCase()}.`, true);
    },
    elOrder(by) {
      const t = T(),
        i = t.elements.indexOf(chosen()),
        j = i + Number(by);
      [t.elements[i], t.elements[j]] = [t.elements[j], t.elements[i]];
      commit('change order');
      app.render();
    },
    async elPicture() {
      const t = T(),
        { id } = chosen();
      const [file] = await app.pick('image/png,image/jpeg');
      const el = t.elements.find((e) => e.id === id);
      if (!file || !el) return;
      el.image = await app.addImage(file, Math.max(el.w, el.h));
      delete el.field;
      commit('choose template picture');
      app.render();
    },
    fieldEdit,
    fieldDelete(key) {
      const t = T();
      const f = t.fields.find((x) => x.key === key);
      t.fields = t.fields.filter((x) => x !== f);
      t.elements = t.elements
        .filter((e) => e.field !== key)
        .map((e) => (e.type === 'text' && tokens(e.text).includes(key) ? { ...e, text: e.text.replaceAll(`{{${key}}}`, '').replace(/ {2,}/g, ' ').trim() } : e))
        .filter((e, i, list) => e.type !== 'text' || e.text || !tokens(t.elements.find((x) => x.id === e.id)?.text || '').includes(key));
      modal.close();
      if (commit('delete field')) notify(`Deleted ${f.label}.`, true);
      app.render();
    },
    onlyThis() {
      const { p } = app,
        t = T(),
        f = p.figures.find((x) => x.id === from);
      const { starter: _, ...rest } = structuredClone(t);
      const copy = { ...rest, id: newId(p, 't') };
      copy.name = freeName(p, `${t.name.slice(0, 40)} · Figure ${f.number}`);
      p.templates.push(copy);
      for (const e of t.elements) if (waiting.has(waitKey(e))) waiting.set(copy.id + ':' + e.id, waiting.get(waitKey(e)));
      f.template = copy.id;
      changed('copy template for one figure');
      app.openPlace('template:' + copy.id);
      notify(`Changes now affect only ${figureName(f)}.`, true);
    },
    editorDone() {
      const t = T();
      const back = app.p.figures.find((f) => f.id === from && f.template === t?.id) || (t && usersOf(app.p, t.id)[0]);
      app.openPlace(back ? 'figure:' + back.id : 'map');
    },
  };

  // Properties
  function setProp(target, final) {
    const { prop, tprop } = target.dataset;
    const t = T();
    if (target.type === 'number' && !(target.validity.valid && (target.value || prop === 'startMiles'))) {
      if (final) {
        target.value = target.defaultValue;
        notify(target.validationMessage || 'Enter a number.');
      }
      return;
    }
    const value = target.type === 'checkbox' ? target.checked : target.type === 'number' ? target.valueAsNumber : target.value;
    if (tprop) {
      if (['paper', 'width', 'height'].includes(tprop)) {
        if (value === 'custom') return;
        const size = tprop === 'paper' ? sheets[value] : tprop === 'width' ? [value, t.sheet[1]] : [t.sheet[0], value];
        Object.assign(t, resizeSheet(t, size));
      } else if (tprop === 'name') {
        if (!value.trim()) return;
        t.name = final ? value.trim() : value;
      } else t[tprop] = value;
      return commit('edit template', `t:${tprop}:${t.id}`);
    }
    const el = chosen();
    if (!el) return;
    if (prop === 'filled') value ? (el.fill = '#ffffff') : delete el.fill;
    else if (prop === 'field') {
      if (value) {
        el.field = value;
        delete el.image;
      } else delete el.field;
    } else if ((prop === 'basemap' && !value) || (prop === 'startMiles' && !(value > 0)) || (['bold', 'grow'].includes(prop) && !value)) delete el[prop];
    else el[prop] = value;
    if (prop === 'text') waiting.delete(waitKey(el));
    const [W, H] = t.sheet;
    if (prop === 'x') el.x = round(Math.min(value, W - el.w));
    if (prop === 'y') el.y = round(Math.min(value, H - el.h));
    if (prop === 'w') el.w = round(Math.min(value, W - el.x));
    if (prop === 'h') el.h = round(Math.min(value, H - el.y));
    return commit('edit element', `el:${prop}:${el.id}`);
  }
  // Text that names a missing field waits. The rest of the sheet needs it to exist.
  function hold(area) {
    const el = chosen();
    if (!el || !unknownNames(T(), area.value).length) return false;
    waiting.set(waitKey(el), area.value);
    // The sheet goes back to the last whole wording, not one cut off mid-name.
    if (el.text !== area.defaultValue && !unknownNames(T(), area.defaultValue).length) {
      el.text = area.defaultValue;
      commit('edit element', 'el:text:' + el.id);
      app.redraw();
    }
    return true;
  }
  let redraw;
  return {
    current: T,
    draw,
    boxes: drawBoxes,
    toolbar,
    menu,
    panel,
    valid: () => app.view?.kind !== 'element' || !!chosen(),
    // Another project uses the same ids for other things.
    forget: () => waiting.clear(),
    leave() {
      const t = T();
      const names = new Set((t?.elements || []).flatMap((e) => unknownNames(t, waiting.get(waitKey(e)) ?? '')));
      if (names.size)
        notify(`Some wording on ${t.name} is not on the sheet yet, because it uses ${[...names].map((k) => `{{${k}}}`).join(' and ')}. Choose Edit layout and add that field to finish it.`);
    },
    // Remember which figure to return to.
    enter(place) {
      from = place.startsWith('figure:') ? place.slice(7) : null;
    },
    owns: (key) => Object.hasOwn(acts, key),
    act: async (key, arg) => acts[key](arg),
    // Text and colors follow along while they are edited.
    input(target) {
      if (!T() || !(target.dataset.prop || target.dataset.tprop)) return;
      const live = target.type === 'color' || target.matches('textarea') || target.dataset.tprop === 'name';
      if (!live) return;
      // A half-typed {{field}} is not a mistake yet.
      if (target.dataset.prop === 'text') {
        const spot = app.panel.querySelector('#textError');
        if (hold(target)) return;
        spot?.replaceChildren();
      }
      setProp(target, false);
      cancelAnimationFrame(redraw);
      redraw = requestAnimationFrame(app.redraw);
    },
    change(target) {
      if (!T()) return;
      if (target.dataset.insertField !== undefined) {
        const area = app.panel.querySelector('[data-prop=text]');
        if (!target.value) return;
        area.setRangeText(`{{${target.value}}}`, area.selectionStart, area.selectionEnd, 'end');
        if (!hold(area)) setProp(area, true);
        app.render();
        return app.panel.querySelector('[data-prop=text]')?.focus();
      }
      if (!(target.dataset.prop || target.dataset.tprop)) return;
      if (target.dataset.prop === 'text' && hold(target)) {
        app.panel.querySelector('#textError').textContent = waitText(T(), target.value);
        return;
      }
      setProp(target, true);
      if (target.type === 'number') target.defaultValue = target.value;
      app.redraw();
      app.later();
    },
    sheetName: () => sheetName(T().sheet),
  };
}
