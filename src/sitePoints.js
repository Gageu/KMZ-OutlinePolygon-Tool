// Selecting a site point on the map, its settings, and the handle that moves it.
// The handle appears beside a selected point. Dragging the point itself moves the
// map, so a point is never moved by accident.
import { formatDistance, LocalProjection } from './geo.js';
import { movePoint, pointAt } from './groups.js';
import { markerReach, siteLook } from './symbols.js';

// Room kept between a moved point and the edge of the map, in pixels.
const margin = 12;
const limits = { lon: 180, lat: 85 };
const labels = { lon: 'longitude', lat: 'latitude' };
// Centimeters, which is finer than anyone can place a point by hand.
const round = (v) => Number(v.toFixed(7));

export function sitePoints(app) {
  const { $, esc, map, changed, notify } = app;
  const handle = $('#pointHandle');
  // The move under way. `now` is the copy of the feature that the map shows.
  let move = null;
  // Which side of its point the handle is on, kept while it is held.
  let side = 1;

  const at = (key) => key.split(':').map(Number);
  // The selected point, or null once undo, a filter or a new project took it away.
  function chosen() {
    const { view } = app;
    if (view?.kind !== 'point') return null;
    const { features } = app.p;
    let [index, i] = at(view.id);
    if (features[index] !== view.f) {
      const next = features.indexOf(view.f);
      if (next >= 0) index = next;
      else if (features.length !== view.count || features[index]?.type !== 'point') return null;
      Object.assign(view, { id: index + ':' + i, f: features[index] });
    }
    // Features may have been added since, which leaves this one where it was.
    view.count = features.length;
    return view.f.points[i] ? { f: view.f, index, i, key: view.id, coords: view.f.points[i] } : null;
  }
  const nameOf = (f) => f.name || 'Unnamed point';
  const reach = () => markerReach(siteLook(app.p));

  function select(key, focus = false, back = null) {
    const f = app.p.features[at(key)[0]];
    if (f?.type !== 'point') return;
    app.show({ kind: 'point', id: key, f, count: app.p.features.length, back }, focus);
    map.scheduleRender();
  }

  // Put a new version of the selected point in the project.
  function apply(point, features, label) {
    app.p.features = features;
    app.view.f = features[point.index];
    changed(label);
  }

  function begin() {
    const point = chosen();
    if (!point || !app.included(point.f)) return false;
    map.stop();
    move = { point, now: point.f, to: point.coords };
    return true;
  }
  function moveTo({ x, y }) {
    const { point, now } = move;
    // The distance shows in its place.
    $('#toast').hidden = true;
    const within = (v, size) => Math.max(margin, Math.min(size - margin, v));
    const [lon, lat] = map.toWgs84(within(x, map.cssWidth), within(y, map.cssHeight));
    move.to = [
      [lon, limits.lon],
      [lat, limits.lat],
    ].map(([v, most]) => round(Math.max(-most, Math.min(most, v))));
    const next = movePoint([point.f], '0:' + point.i, move.to)[0];
    // A result that arrived meanwhile has put the original back on the map.
    if (map.swapFeature(now, next) || map.swapFeature(point.f, next)) move.now = next;
  }
  const distance = () => {
    const from = move.point.coords;
    const plane = new LocalProjection([from]);
    const { x, y } = plane.toLocal(...move.to);
    return formatDistance(Math.hypot(x, y), app.p.units);
  };
  function finish(say) {
    if (!move) return;
    const { point, to } = move;
    // The project changed under the move, such as by undo.
    if (chosen()?.f !== point.f || (to[0] === point.coords[0] && to[1] === point.coords[1])) return cancel();
    const message = say ? `Moved ${nameOf(point.f)} ${distance()}.` : `Moved ${nameOf(point.f)}.`;
    move = null;
    handle.classList.remove('moving');
    apply(point, movePoint(app.p.features, point.key, to), 'move site point');
    notify(message, true);
    app.compute();
  }
  // Put the point back. Says whether it was being moved.
  function cancel() {
    if (!move) return false;
    map.swapFeature(move.now, move.point.f);
    move = null;
    handle.classList.remove('moving');
    map.scheduleRender();
    return true;
  }

  let press = null;
  handle.addEventListener('pointerdown', (e) => {
    if (e.button || press) return;
    e.preventDefault();
    app.leaveField();
    handle.focus({ preventScroll: true });
    // The arrow keys may still be holding the point.
    finish();
    if (!begin()) return;
    handle.setPointerCapture(e.pointerId);
    press = { id: e.pointerId, client: [e.clientX, e.clientY], from: map.toScreen(...move.point.coords), moved: false };
    handle.classList.add('moving');
  });
  handle.addEventListener('pointermove', (e) => {
    if (press?.id !== e.pointerId || !move) return;
    const [dx, dy] = [e.clientX - press.client[0], e.clientY - press.client[1]];
    if (!press.moved && Math.hypot(dx, dy) < (e.pointerType === 'mouse' ? 3 : 9)) return;
    press.moved = true;
    moveTo({ x: press.from.x + dx, y: press.from.y + dy });
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    handle.addEventListener(type, (e) => {
      if (press?.id !== e.pointerId) return;
      press = null;
      if (type === 'pointerup') finish(true);
      else cancel();
    });
  handle.addEventListener('contextmenu', (e) => press && e.preventDefault());
  // Zooming works over the handle as it does beside it.
  handle.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      map.canvas.dispatchEvent(new WheelEvent('wheel', e));
    },
    { passive: false },
  );
  // It is not one of the page's command buttons.
  handle.addEventListener('click', (e) => e.stopPropagation());

  // The arrow keys move the point while they are held, and letting go keeps it there.
  const arrows = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  handle.addEventListener('keydown', (e) => {
    const by = arrows[e.key];
    if (!by || press || e.ctrlKey || e.metaKey || e.altKey) return;
    e.preventDefault();
    if (!move && !begin()) return;
    const step = e.shiftKey ? 1 : 8;
    const { x, y } = map.toScreen(...move.to);
    moveTo({ x: x + by[0] * step, y: y + by[1] * step });
  });
  handle.addEventListener('keyup', (e) => arrows[e.key] && !press && finish());
  handle.addEventListener('blur', () => !press && finish());

  // Marks for the selected point and the one under the mouse, drawn over the map.
  function mark() {
    const point = app.p.sites && app.tool === 'pan' && chosen();
    const shown = point && app.included(point.f);
    const r = reach() + 5;
    const ring = (c, name = '') => {
      const { x, y } = map.toScreen(...c);
      return `<circle class="${name}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}"/>`;
    };
    let out = '';
    if (map.hoverPoint && map.hoverPoint !== point?.key) {
      const [index, i] = at(map.hoverPoint);
      const c = app.p.features[index]?.points[i];
      if (c) out += ring(c, 'halo') + ring(c, 'hover');
    }
    if (!shown) {
      handle.hidden = true;
      return out;
    }
    const spot = map.toScreen(...(move ? move.to : point.coords));
    const { cssWidth: w, cssHeight: h } = map;
    const inside = spot.x > 0 && spot.y > 0 && spot.x < w && spot.y < h;
    // It has a size only while it shows.
    handle.hidden = !inside;
    if (!inside) return out;
    const away = r + handle.offsetWidth / 2 + 8;
    // Below the point, or above it near the bottom of the map and its buttons.
    if (!move) side = spot.y + away + 24 > h - (spot.x > w - 80 ? 130 : 40) ? -1 : 1;
    handle.style.left = map.canvas.offsetLeft + spot.x + 'px';
    handle.style.top = map.canvas.offsetTop + spot.y + side * away + 'px';
    const label = 'Move ' + nameOf(point.f);
    if (handle.getAttribute('aria-label') !== label) {
      handle.setAttribute('aria-label', label);
      handle.title = 'Drag to move, or use the arrow keys';
    }
    const line = (x1, y1, x2, y2, name = '') =>
      `<line class="${name}" x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}"/>`;
    if (move) {
      const from = map.toScreen(...point.coords);
      const [dx, dy] = [spot.x - from.x, spot.y - from.y];
      const long = Math.hypot(dx, dy);
      if (long > r) {
        // From the edge of one ring to the edge of the other.
        const [ex, ey] = [dx, dy].map((d) => (d / long) * Math.min(r, long / 2));
        const path = [from.x + ex, from.y + ey, spot.x - ex, spot.y - ey];
        out += line(...path, 'halo') + line(...path, 'was') + ring(point.coords, 'halo') + ring(point.coords, 'was');
      }
    }
    const c = move ? move.to : point.coords;
    const stem = [spot.x, spot.y + side * r, spot.x, spot.y + side * away];
    return out + line(...stem, 'halo') + ring(c, 'halo') + line(...stem) + ring(c);
  }

  // The settings of the selected point, in the sidebar.
  function panel() {
    const { f, index, i, coords } = chosen();
    const by = 'aria-describedby="pointError"';
    const number = (key, name, value) =>
      `<label>${name}<input type="number" data-point="${key}" min="${-limits[key]}" max="${limits[key]}" step="any" required value="${round(value)}" ${by}></label>`;
    const group = app.groupOf(f);
    const facts = [f.points.length > 1 ? `Point ${i + 1} of ${f.points.length} in this feature` : 'Site point', group].filter(Boolean);
    const hint = !app.included(f)
      ? 'Left out of the review area. Include it under Filter features to move it on the map.'
      : !app.p.sites
        ? 'Site features are hidden on the map. <button type="button" class="inline" data-act="toggle:sites">Show them</button>'
        : 'Drag the round handle beside the point to move it.';
    const imported = f.id || f.attributes;
    // A point from a KMZ or KML file is left out and never deleted.
    const own = !f.id && f.points.length === 1;
    return `${app.backTo(app.view.back ? 'Filter features' : '')}${app.title(nameOf(f))}
      <p class="groupFacts">${esc(facts.join(' · '))}</p>
      <label>Name<input data-point="name" value="${esc(f.name || '')}" required ${by}></label>
      ${number('lon', 'Longitude', coords[0])}${number('lat', 'Latitude', coords[1])}
      <div class="fieldError" id="pointError" role="alert"></div>
      <p class="fine">${hint}${!imported ? '' : ' Changes stay in this project. The imported file is not changed.'}</p>
      <div class="panelActions">${
        own
          ? app.action('removePoint:' + index, 'Delete point', 'x')
          : app.included(f)
            ? app.action('leavePoint', 'Leave out of review area', 'off')
            : ''
      }</div>`;
  }
  function problem(t) {
    const key = t.dataset.point;
    if (key === 'name') return t.value.trim() ? '' : 'Enter a name.';
    return t.validity.valid ? '' : `Enter a ${labels[key]} from ${-limits[key]} to ${limits[key]}.`;
  }
  function check(t) {
    const wrong = problem(t);
    t.setAttribute('aria-invalid', String(!!wrong));
    // The fields share one message, so another field's problem stays on screen.
    const other = app.panel.querySelector('[data-point][aria-invalid=true]');
    $('#pointError').textContent = wrong || (other ? problem(other) : '');
    return !wrong;
  }
  // A field applies as soon as it is left, like the settings of a group.
  function change(t) {
    const key = t.dataset.point;
    const point = key && chosen();
    if (!point || !check(t)) return;
    const { features } = app.p;
    const value = key === 'name' ? t.value.trim() : Number(t.value);
    if (value === (key === 'name' ? point.f.name : point.coords[key === 'lon' ? 0 : 1])) return;
    t.defaultValue = t.value;
    if (key === 'name') apply(point, features.map((f) => (f === point.f ? { ...f, name: value } : f)), 'rename site point');
    else {
      const [lon, lat] = point.coords;
      apply(point, movePoint(features, point.key, key === 'lon' ? [value, lat] : [lon, value]), 'move site point');
      reveal();
    }
    // Wait for the change event to end, so Tab still reaches the next field.
    setTimeout(app.compute);
  }

  // Bring the selected point into view when it is off the map or at its edge.
  function reveal() {
    const point = chosen();
    if (!point) return;
    const { x, y } = map.toScreen(...point.coords);
    const { cssWidth: w, cssHeight: h, centerX, centerY, worldPx } = map;
    if (x > 60 && y > 60 && x < w - 60 && y < h - 60) return;
    map.setView({ centerX: centerX + (x - w / 2) / worldPx, centerY: centerY + (y - h / 2) / worldPx, worldPx });
  }

  return {
    select,
    chosen,
    reveal,
    cancel,
    mark,
    panel,
    check,
    change,
    hit: (spot, touch) => (app.p.sites ? pointAt(app.p.features, app.included, (lon, lat) => map.toScreen(lon, lat), spot, reach() + (touch ? 12 : 4)) : ''),
    // What the note at the bottom of the map says about a point.
    hint() {
      if (move) return `${distance()} from where it was · Esc to put it back`;
      const f = map.hoverPoint && app.p.features[at(map.hoverPoint)[0]];
      if (!f || !$('#toast').hidden) return '';
      return `${nameOf(f)} · ${map.hoverPoint === chosen()?.key ? 'Drag the round handle to move it' : 'Click to select'}`;
    },
  };
}
