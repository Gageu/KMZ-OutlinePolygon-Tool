// The kinds of features inside one reference layer, such as each wetland type in a
// wetlands download, and which of them the user has turned off.
//
// A layer's `filter` holds: `by`, the attribute that tells kinds apart. `off`, the
// kinds that are hidden. `skip`, set when hidden kinds are not screened either.
// `within`, how far from the site the layer is drawn, in meters (see layerTrim.js).
// Nothing is removed from the layer, so every choice can be taken back.

// An attribute with more values than this names features and does not sort them.
const mostKinds = 40;
// Longer text describes a feature.
const longest = 200;
export const byName = '@name',
  byFolder = '@folder';
// Record numbers, sizes, places and dates.
const notKinds =
  /^(object_?id|fid|gid|oid|global_?id|index|count|x|y|z)(_\d+)?$|(^|[_.])(id|guid|uuid|area|areas|acres|acreage|hectares|length|len|perimeter|lat|latitude|lon|long|longitude|url|link|date|edited|created|updated)([_.]|$)|^shape|(Id|ID|Date|Url|URL|Acres|Area|Length)$/i;
// The order in which attributes are suggested.
const likely = [/^(wetland_type|comname)$/i, /type|class|categor|kind/i, /^@folder$/, /status|zone|agency|owner|manager/i, /name/i];

export function kindOf(f, by) {
  const value = by === byName ? f.name : by === byFolder ? f.folderId : f.attributes?.[by];
  return value === null || value === undefined || typeof value === 'object' ? '' : String(value).trim();
}

const found = new WeakMap();
// Ways to tell the features of a layer apart, best first.
export function kindFields(features) {
  if (found.has(features)) return found.get(features);
  const keys = new Set([byFolder, byName]);
  for (const f of features) for (const k of Object.keys(f.attributes || {})) if (k.length <= longest && !notKinds.test(k)) keys.add(k);
  const fields = [];
  for (const by of keys) {
    const values = new Set();
    let blank = 0;
    for (const f of features) {
      const value = kindOf(f, by);
      if (value) values.add(value);
      else blank++;
      // Measurements have decimals.
      if (values.size > mostKinds || value.length > longest || /^-?\d*\.\d+$/.test(value)) {
        values.clear();
        break;
      }
    }
    if (values.size + (blank ? 1 : 0) < 2 || !values.size || blank > features.length / 2) continue;
    // A value of its own for every record is a label, unless there are only a few.
    if (by !== byName && values.size === features.length && values.size > 12) continue;
    const rank = likely.findIndex((r) => r.test(by));
    fields.push({ by, size: values.size, rank: rank < 0 ? likely.length : rank });
  }
  // The name often repeats an attribute, which says better what it is.
  const repeated = fields.some(({ by }) => by[0] !== '@' && features.every((f) => kindOf(f, by) === kindOf(f, byName)));
  const list = fields
    .filter(({ by }) => !(by === byName && repeated))
    .sort((a, b) => a.rank - b.rank || a.size - b.size)
    .slice(0, 12)
    .map(({ by }) => by);
  found.set(features, list);
  return list;
}
export function fieldLabel(by) {
  if (by === byName) return 'Name';
  if (by === byFolder) return 'Folder';
  if (/^comname$/i.test(by)) return 'Species';
  // Services can put the name of the table first.
  const words = by.split('.').at(-1).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : by;
}

export const fieldOf = (l) => l.filter?.by ?? kindFields(l.features)[0];
// Set or clear parts of a layer's filter. An empty filter is not kept.
export function setFilter(l, changes) {
  const next = { ...l.filter, ...changes };
  for (const [k, v] of Object.entries(next)) if (v === undefined || v === false || (Array.isArray(v) && !v.length)) delete next[k];
  // The choice not to screen goes with the kinds it was made for.
  if (!next.off) delete next.skip;
  if (Object.keys(next).length) l.filter = next;
  else delete l.filter;
}

const sorted = new WeakMap();
// The features of the kinds that are on, and of those that are off. The lists stay
// the same until the layer or its kinds change, so that others can compare them.
export function byKind(l) {
  const off = l.filter?.off;
  if (!off?.length) return { on: l.features, off: [] };
  const key = JSON.stringify([l.filter.by, off]);
  const old = sorted.get(l.features);
  if (old?.key === key) return old;
  const hidden = new Set(off);
  const made = { key, on: [], off: [] };
  for (const f of l.features) made[hidden.has(kindOf(f, l.filter.by)) ? 'off' : 'on'].push(f);
  sorted.set(l.features, made);
  return made;
}
// Each kind with how many features it has. `near` limits the count to some of them.
export function kindsOf(l, near = null) {
  const by = fieldOf(l);
  if (by === undefined) return [];
  const kinds = new Map();
  for (const f of l.features) {
    const value = kindOf(f, by);
    if (!kinds.has(value)) kinds.set(value, { value, all: 0, count: 0, on: !l.filter?.off?.includes(value) });
    const kind = kinds.get(value);
    kind.all++;
    if (!near || near.has(f)) kind.count++;
  }
  return [...kinds.values()].sort((a, b) => !a.value - !b.value || b.count - a.count || a.value.localeCompare(b.value));
}

// The layer as screening uses it. Hiding a kind does not change this by itself.
export const screened = (l) => (l.filter?.skip && l.filter.off?.length ? { ...l, features: byKind(l).on } : l);
// What someone chose to leave out of screening, in words for reports.
export function skipped(l) {
  if (!l.filter?.skip) return '';
  const { off } = byKind(l);
  if (!off.length) return '';
  const names = [...new Set(off.map((f) => kindOf(f, l.filter.by)))].map((k) => k || 'no value').sort();
  const listed = names.length > 6 ? [...names.slice(0, 5), `${names.length - 5} more kinds`] : names;
  return `${off.length.toLocaleString('en-US')} ${off.length === 1 ? 'feature was' : 'features were'} left out of screening by choice (${fieldLabel(l.filter.by)}: ${listed.join(', ')}).`;
}

export function validateFilter(filter) {
  if (filter === undefined) return;
  const { by, off, skip, within } = filter || {};
  const text = (v) => typeof v === 'string' && v.length <= 1000;
  if (
    !filter ||
    typeof filter !== 'object' ||
    Array.isArray(filter) ||
    !(by === undefined || text(by)) ||
    !(off === undefined || (by !== undefined && Array.isArray(off) && off.length && off.every(text))) ||
    ![undefined, true].includes(skip) ||
    !(within === undefined || (Number.isFinite(within) && within > 0 && within <= farthest))
  )
    throw Error('Invalid layer filter.');
}
// The largest distance to trim to, 100 miles.
export const farthest = 160934.4;
