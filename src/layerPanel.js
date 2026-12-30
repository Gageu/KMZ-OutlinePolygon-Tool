// The sidebar panel of one reference layer: how far from the site it is drawn, which
// kinds of features it shows, and whether hidden kinds are still screened.
import { formatDistance } from './geo.js';
import { byKind, clearKindStyles, farthest, fieldLabel, fieldOf, kindFields, kindsOf, kindStyles, screened, setFilter } from './layerKinds.js';
import { layerLook, leftOut, symbolOf } from './layers.js';
import { drawnLayer, extentBeyond, inZone, trimZone } from './layerTrim.js';
import { sample } from './symbols.js';

const count = (n) => n.toLocaleString('en-US');
// The unit that distances are typed in, and what a new trim starts with, in meters.
const unitOf = (p) => (p.units === 'metric' ? { size: 1000, name: 'km', first: 2000 } : { size: 1609.344, name: 'mi', first: 1609.344 });

// Names one kind of a layer for the style panel. A value can hold any character, and
// two attributes can share one. JSON also takes the broken characters that a URL cannot.
export const styleId = (l, value) => `kind:${l.id}:${encodeURIComponent(JSON.stringify([fieldOf(l), value]))}`;

export function layerPanel(app) {
  const { esc, icon, options, action, map, changed, notify } = app;
  const chosen = () => (app.view?.kind === 'layer' && app.p.layers.find((l) => l.id === app.view.id)) || null;
  const drawn = (l) => drawnLayer(l, app.p, map.includedFeatures, app.data().result);
  const zoneOf = (l) => trimZone(app.p, map.includedFeatures, app.data().result, l.filter?.within);
  const typed = (meters) => {
    const { size, name } = unitOf(app.p);
    return `${+(meters / size).toFixed(2)} ${name}`;
  };

  // How far a layer goes is only worth a rough number.
  const roughly = (meters) => {
    const { size, name } = unitOf(app.p);
    return `about ${Math.max(1, Math.round(meters / size))} ${name}`;
  };

  // What a filter leaves on the map, for the layer list. Empty for a whole layer.
  function note(l) {
    if (!l.filter) return '';
    const { features, clip } = drawn(l);
    if (features.length < l.features.length) return `${count(features.length)} of ${count(l.features.length)} shown`;
    return clip ? `Within ${typed(l.filter.within)} of the site` : '';
  }

  // The distance is always there to type in, and typing one turns it on.
  function areaHtml(l) {
    const { within } = l.filter || {},
      { size, name, first } = unitOf(app.p);
    return `<div class="around"><label class="check"><input type="checkbox" data-layer="near" ${within ? 'checked' : ''}><span>Only within</span></label>
      <label><input type="number" data-layer="distance" min="0" max="${Math.floor(farthest / size)}" step="any" required value="${+((within || first) / size).toFixed(4)}" aria-label="Distance from the site (${name})" aria-describedby="trimError"><span aria-hidden="true">${name} of site</span></label></div>
      <div class="fieldError" id="trimError" role="alert"></div>
      ${within && !map.includedFeatures.length ? '<p class="fine">The whole layer shows until the project has site features to measure from.</p>' : ''}`;
  }

  // The name of what tells the kinds apart heads the list, and its checkbox sets them all.
  function kindsHtml(l) {
    const by = fieldOf(l);
    if (by === undefined) return '';
    const zone = zoneOf(l);
    const kinds = kindsOf(l, zone.length ? inZone(l, zone) : null);
    const on = kinds.filter((k) => k.on).length;
    const look = layerLook(l),
      styles = kindStyles(l),
      symbols = new Map(kinds.map((k) => [k.value, symbolOf(k.features)]));
    const names = Object.fromEntries([...new Set([by, ...kindFields(l.features)])].map((k) => [k, fieldLabel(k)]));
    const heading =
      Object.keys(names).length > 1
        ? `<select data-layer="by" aria-label="List kinds by">${options(names, by)}</select>`
        : `<span aria-hidden="true">${esc(names[by])}</span>`;
    return `<div class="kinds" role="group" aria-label="${esc(names[by])}">
      <div class="kindsHead"><input type="checkbox" data-layer="all" aria-label="All kinds" ${on === kinds.length ? 'checked' : on ? 'class="mixed"' : ''}>${heading}${styles.size ? `<button type="button" class="inline" data-act="plainKinds:${l.id}" title="Make every kind look like the layer">Match layer</button>` : ''}</div>
      ${kinds
        .map(
          (k) =>
            `<div class="kind ${k.on ? '' : 'muted'}"><label class="check"><input type="checkbox" data-kind="${esc(k.value).replace(/\r/g, '&#13;')}" ${k.on ? 'checked' : ''}><span>${esc(k.value || 'No value')}</span><span class="count">${count(k.count)}<span class="sr"> ${k.count === 1 ? 'feature' : 'features'}</span></span></label>
              <button type="button" class="mark" data-act="style:${styleId(l, k.value)}" title="Change color and style" aria-label="Color and style of ${esc(k.value || 'No value')}">${sample(symbols.get(k.value), { ...look, ...styles.get(k.value) })}</button></div>`,
        )
        .join('')}</div>`;
  }

  // Only what differs from the rule that everything is screened needs words.
  function screeningHtml(l) {
    const { p } = app,
      { filter = {} } = l;
    const hidden = byKind(l).off.length;
    const far = filter.within && p.searchMeters > filter.within;
    // What the source file kept from screening, whatever is chosen here.
    const missing = leftOut({ ...l, filter: undefined });
    if (!hidden && !far && !missing) return '';
    return `<div class="screenHidden">
      ${hidden ? `<label class="check"><input type="checkbox" data-layer="screen" ${filter.skip ? '' : 'checked'}><span>Screen hidden kinds too</span></label>` : ''}
      ${hidden && filter.skip ? `<p class="fine tied">${count(hidden)} ${hidden === 1 ? 'feature is' : 'features are'} not screened. Reports say so.</p>` : ''}
      ${far ? `<p class="fine">Screening looks ${formatDistance(p.searchMeters, p.units)} out, past what is shown here.</p>` : ''}
      ${missing ? `<p class="warning">${esc(missing)} <button type="button" class="inline" data-act="layer:${p.layers.indexOf(l)}">Layer details</button></p>` : ''}</div>`;
  }

  // The heading is the layer's own row from the list, so its controls stay where
  // they were: look, visibility and everything else in the menu.
  function panel() {
    const l = chosen(),
      i = app.p.layers.indexOf(l),
      total = l.features.length,
      shown = drawn(l).features.length;
    const name = esc(l.name);
    return `${app.backTo('Layers')}
      <div class="layer layerHead ${l.visible ? '' : 'muted'}"><button type="button" class="mark" data-act="style:layer:${i}" title="Change color and style" aria-label="Color and style of ${name}">${app.layerSwatch(l)}${icon('down')}</button>
        ${app.title(l.name)}
        <button type="button" aria-label="${l.visible ? 'Hide' : 'Show'} ${name}" data-act="toggle:${i}">${icon(l.visible ? 'eye' : 'off')}</button>
        <button type="button" aria-label="Actions for ${name}" aria-haspopup="menu" data-menu="layer:${i}">${icon('more')}</button></div>
      <div class="groupFacts"><span role="status">${shown < total ? `${count(shown)} of ${count(total)} shown` : `${count(total)} ${total === 1 ? 'feature' : 'features'}`}</span>${l.filter?.within || l.filter?.off ? ` · <button type="button" class="inline" data-act="wholeLayer:${l.id}" aria-label="Reset the filter of ${name}">Reset</button>` : ''}</div>
      ${total ? areaHtml(l) + kindsHtml(l) + screeningHtml(l) : '<p class="fine">This source returned no features here. Check its coverage.</p>'}`;
  }

  // Redraw once the change event has ended, so Tab still reaches the next field.
  // Results only change when what is screened does.
  function apply(l, changes, label) {
    const before = screened(l).features;
    setFilter(l, changes);
    changed(label);
    setTimeout(screened(l).features === before ? app.render : app.refresh);
  }
  function check(t) {
    const { size, name } = unitOf(app.p);
    const meters = t.valueAsNumber * size;
    const wrong = !(meters > 0 && t.valueAsNumber <= Number(t.max));
    t.setAttribute('aria-invalid', String(wrong));
    app.$('#trimError').textContent = wrong ? `Enter a distance above 0, up to ${t.max} ${name}.` : '';
    return !wrong;
  }
  function change(t) {
    const l = chosen();
    if (!l) return;
    if (t.dataset.kind !== undefined) {
      const off = new Set(l.filter?.off);
      off[t.checked ? 'delete' : 'add'](t.dataset.kind);
      return apply(l, { by: fieldOf(l), off: [...off] }, t.checked ? 'show part of layer' : 'hide part of layer');
    }
    switch (t.dataset.layer) {
      case 'near':
        return apply(l, { within: t.checked ? unitOf(app.p).first : undefined }, t.checked ? 'trim layer' : 'show whole layer area');
      case 'distance':
        if (!check(t)) return;
        t.defaultValue = t.value;
        return apply(l, { within: Math.min(farthest, t.valueAsNumber * unitOf(app.p).size) }, 'change layer trim');
      case 'all':
        return apply(l, { by: fieldOf(l), off: t.checked ? undefined : kindsOf(l).map((k) => k.value) }, t.checked ? 'show all kinds' : 'hide all kinds');
      case 'by':
        // Kinds from another attribute have other names.
        return apply(l, { by: t.value, off: undefined }, 'list layer by another attribute');
      case 'screen':
        return apply(l, { skip: !t.checked }, t.checked ? 'screen hidden kinds' : 'leave hidden kinds out of screening');
    }
  }

  const find = (id) => app.p.layers.find((l) => l.id === id);
  const actions = {
    wholeLayer(l) {
      apply(l, { within: undefined, off: undefined, skip: undefined }, 'show whole layer');
      // The button goes away with the filter.
      setTimeout(() => document.activeElement === document.body && document.querySelector('#inspector .panelTitle')?.focus({ preventScroll: true }));
    },
    plainKinds(l) {
      const n = kindStyles(l).size;
      clearKindStyles(l);
      changed('match kinds to the layer');
      app.render();
      // The button goes away with the styles.
      if (document.activeElement === document.body) document.querySelector('#inspector .panelTitle')?.focus({ preventScroll: true });
      notify(`${count(n)} ${n === 1 ? 'kind now matches' : 'kinds now match'} ${l.name}.`, true);
    },
    trimAll(l) {
      const { within } = l.filter;
      for (const other of app.p.layers) setFilter(other, { within });
      changed('trim all layers');
      app.render();
      notify(`All ${app.p.layers.length} reference layers now stop ${typed(within)} from the site.`, true);
    },
    trimLayer(l) {
      setFilter(l, { within: unitOf(app.p).first });
      changed('trim layer');
      app.openLayer(l.id);
      app.render();
    },
  };

  return {
    chosen,
    note,
    panel,
    check,
    change,
    drawn,
    // The edge of the area a layer is trimmed to, while its panel is open.
    edge: () => (chosen() ? zoneOf(chosen()) : []),
    // For the layer's menu, while other layers do not end at the same distance.
    menu(l) {
      const { within } = l.filter || {};
      return within && app.p.layers.some((other) => other.filter?.within !== within) ? [{ id: 'trimAll:' + l.id, label: `Trim all layers to ${typed(within)}` }] : [];
    },
    owns: (key) => Object.hasOwn(actions, key),
    act(key, id) {
      const l = find(id);
      if (l) actions[key](l);
    },
    // A button for a message about a new layer that reaches far past the site.
    offer(l) {
      const beyond = l.filter?.within ? 0 : extentBeyond(l, map.includedFeatures);
      return beyond > 3 * unitOf(app.p).first
        ? { text: `${l.name} reaches ${roughly(beyond)} from the site.`, button: `<button type="button" data-act="trimLayer:${l.id}">Show only nearby</button>` }
        : null;
    },
  };
}
