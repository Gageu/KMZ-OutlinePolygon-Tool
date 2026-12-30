import { coverageWarning } from './catalog.js';
import { formatArea, formatDistance } from './geo.js';
import { leftOut } from './layers.js';
import { screened } from './layerKinds.js';
import { groupName } from './groups.js';

const ringsOf = (result) => result.rings || result.ringWgs84;
// Names of the site groups behind a match, or nothing for a single outline.
export const groupsAt = (p, result, i, feature) =>
  (result?.where?.[i]?.get(feature) || []).map((at) => groupName(p, result.parts[at].id)).join(', ');
function byGroup(p, i, result, inside) {
  const where = result.where?.[i];
  if (!where || !inside.length) return '';
  const counts = result.parts.map(
    ({ id }, at) => `${groupName(p, id)} (${inside.filter((f) => where.get(f).includes(at)).length})`,
  );
  return `By group: ${counts.join(', ')}.`;
}
// Distance in meters from the nearest project feature, when only the outline
// reaches a match.
export const outlineGap = (result, i, feature) => result?.outlineOnly?.[i]?.get(feature);
function reachNote(p, i, result, inside) {
  const only = inside.filter((f) => outlineGap(result, i, f) !== undefined);
  if (!only.length) return '';
  const nearest = formatDistance(Math.min(...only.map((f) => outlineGap(result, i, f))), p.units);
  return `${only.length === inside.length ? (only.length > 1 ? 'All of these are' : 'It is') : `${only.length} of these ${only.length > 1 ? 'are' : 'is'}`} touched only by the drawn outline, beyond every project feature and its buffer. The nearest project feature is ${nearest} away.`;
}
// Features inside hollows that the nearby search did not already list.
function hollowNote(i, result, around) {
  const listed = new Set(around.map(({ feature }) => feature));
  const n = result.inner?.[i]?.filter((f) => !listed.has(f)).length;
  return n ? `${n} more ${n > 1 ? 'lie' : 'lies'} inside hollow areas left out of the review area.` : '';
}
function nearHollow(i, result, around) {
  const n = around.filter(({ feature }) => result.inner?.[i]?.includes(feature)).length;
  return n ? `, ${n === around.length && n > 1 ? 'all' : n} inside hollow areas left out of the review area` : '';
}
// One row per outline, for documents about a site with several groups.
export function groupTable(p, result) {
  if (!(result?.parts?.length > 1)) return [];
  const rows = result.parts.map((r) => [
    groupName(p, r.id),
    String(r.inputCounts.features),
    formatArea(r.areaSqMeters, p.units).primary,
    formatDistance(r.perimeterMeters, p.units),
    formatDistance(r.effectiveBufferMeters, p.units),
  ]);
  return [
    { rows: [['Site group', 'Features', 'Area', 'Perimeter', 'Buffer'], ...rows], widths: [32, 16, 19, 19, 14] },
  ];
}

const nothingChecked = (l) =>
  l.features.length ? 'No features of this layer were screened.' : 'No features returned. Check source coverage.';
export function summary(p, i, result, hits, near) {
  const layer = p.layers[i];
  if (!result) return 'Screening unavailable until a boundary is verified.';
  const inside = hits[i] || [],
    around = near?.[i] || [],
    checked = screened(layer).features.length;
  return [
    checked
      ? `${inside.length} of ${checked} features touch or overlap the review area.`
      : nothingChecked(layer),
    byGroup(p, i, result, inside),
    reachNote(p, i, result, inside),
    hollowNote(i, result, around),
    p.searchMeters
      ? `${around.length} additional within ${formatDistance(p.searchMeters, p.units)}${nearHollow(i, result, around)}.`
      : '',
    leftOut(layer),
    coverageWarning(layer, ringsOf(result), p.searchMeters),
  ]
    .filter(Boolean)
    .join(' ');
}

// One row per reference layer, for the results section of a document.
export function screeningTable(p, result, hits, near) {
  if (!result || !p.layers.length) return [];
  const shown = 6;
  const rows = p.layers.map((l, i) => {
    const inside = hits[i] || [],
      around = near?.[i] || [];
    const match = (f, how) => `${f.name} (${[how, groupsAt(p, result, i, f)].filter(Boolean).join(', ')})`;
    const matches = [
      ...inside.map((f) => match(f, outlineGap(result, i, f) === undefined ? 'overlap' : 'outline only')),
      ...around.map(({ feature, meters }) => match(feature, formatDistance(meters, p.units))),
    ];
    return [
      l.name,
      `${inside.length} of ${screened(l).features.length}`,
      ...(p.searchMeters ? [String(around.length)] : []),
      [...matches.slice(0, shown), matches.length > shown ? `and ${matches.length - shown} more` : '']
        .filter(Boolean)
        .join('\n') ||
        (screened(l).features.length ? 'No mapped match' : nothingChecked(l)),
      [hollowNote(i, result, around), leftOut(l), coverageWarning(l, ringsOf(result), p.searchMeters), l.notes].filter(Boolean).join('\n'),
    ];
  });
  // Keep the number and its unit on one line in a narrow column.
  const distance = formatDistance(p.searchMeters, p.units).replace(' ', '\u00a0');
  const nearby = p.searchMeters ? ['Additional within ' + distance] : [];
  return [
    {
      rows: [['Reference layer', 'Overlapping', ...nearby, 'Matches', 'Notes and limits'], ...rows],
      widths: p.searchMeters ? [20, 13, 13, 27, 27] : [22, 14, 32, 32],
    },
  ];
}

const title = (layer) => layer.name + ' · ' + layer.source;
export function citeLayer(p, i, result, hits, near) {
  const l = p.layers[i];
  return [title(l), summary(p, i, result, hits, near), l.notes].filter(Boolean).join('\n');
}

// Citations are snapshots. An item keeps a copy of each one it was given, so a
// changed result can be found, and replaced without touching anyone's own words.
const heading = (text) => text.split('\n')[0];
// Where a citation starts in the evidence text, or -1. One layer's name can end
// another's, so skip lines that hold the citation with the longer name.
function place(item, text, source = item.source) {
  const name = heading(text);
  const longer = (item.cited || []).map(heading).filter((other) => other !== name && other.includes(name));
  for (let at = source.indexOf(text); at >= 0; at = source.indexOf(text, at + 1)) {
    const line = source.slice(source.lastIndexOf('\n', at) + 1).split('\n')[0];
    if (!longer.some((other) => line.includes(other))) return at;
  }
  return -1;
}
// Layers with the same name and source cannot be told apart in a citation.
const sharing = (layers, name) => layers.filter((l) => heading(title(l)) === name).length > 1;

export function staleCitations(item, p, result, hits, near) {
  if (!result || !item.cited?.length) return [];
  const current = p.layers.map((_, i) => citeLayer(p, i, result, hits, near));
  const has = (text) => place(item, text) >= 0;
  return item.cited.flatMap((text) => {
    const name = heading(text);
    if (current.includes(text) || !has(name)) return [];
    const i = current.findIndex((c) => heading(c) === name);
    if (i < 0) return [{ state: 'gone', name, text }];
    // Someone may have typed the same note that was added to the layer later.
    if (current[i].startsWith(text) && has(current[i])) return [];
    const exact = has(text);
    // Someone edited the text. Leave it alone once the new result is there too.
    if (!exact && current.some((c) => heading(c) === name && has(c))) return [];
    if (sharing(p.layers, name)) return [{ state: 'shared', name, text }];
    const shown = [summary(p, i, result, hits, near), p.layers[i].notes].filter(Boolean).join(' ');
    return [{ state: exact ? 'old' : 'edited', name, text, now: current[i], shown }];
  });
}
// Replace an exact earlier snapshot of the same layer, or add a new line.
export function cite(item, citation, layers = []) {
  const name = heading(citation);
  const shared = sharing(layers, name);
  const has = (text) => place(item, text) >= 0;
  const old = (item.cited || []).find(
    (t) =>
      !shared &&
      t !== citation &&
      heading(t) === name &&
      has(t) &&
      !(citation.startsWith(t) && has(citation)),
  );
  if (old) {
    const at = place(item, old);
    const before = item.source.slice(0, at),
      after = item.source.slice(at + old.length);
    // The new citation can already be there from an earlier update.
    item.source =
      place(item, citation, before + after) >= 0
        ? (before + after).replace(/^\n+|\n+$/g, '')
        : before + citation + after;
  } else if (!has(citation)) item.source = [item.source, citation].filter(Boolean).join('\n');
  item.cited = [
    ...(item.cited || []).filter((t) => t !== citation && (shared || heading(t) !== name) && has(heading(t))),
    citation,
  ];
  return !!old;
}

export function csvCell(v) {
  const input = String(v ?? '');
  const safe = /^[\s]*[=+@-]/.test(input) ? "'" + input : input;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export const csv = (rows) => '\ufeff' + rows.map((row) => row.map(csvCell).join(',')).join('\r\n');

export function screeningLog(p, result, hits, near) {
  const grouped = result?.parts?.length > 1;
  const at = (i, f) => (grouped ? [groupsAt(p, result, i, f)] : []);
  const rows = [
    [
      'Project',
      'Layer',
      'Source',
      'Search summary',
      'Feature',
      'Relationship',
      'Distance from review area (m)',
      'Notes',
      'Attributes (JSON)',
      ...(grouped ? ['Site groups'] : []),
    ],
  ];
  p.layers.forEach((l, i) => {
    const prefix = [p.name, l.name, l.source, summary(p, i, result, hits, near)];
    if (!hits[i]?.length && !near[i]?.length)
      rows.push([...prefix, '', result && (screened(l).features.length || !l.features.length) ? 'No mapped match' : 'Not screened', '', l.notes, '']);
    for (const f of hits[i] || [])
      rows.push([
        ...prefix,
        f.name,
        outlineGap(result, i, f) === undefined ? 'Touches or overlaps' : 'Touches the outline only',
        0,
        l.notes,
        JSON.stringify(f.attributes || {}),
        ...at(i, f),
      ]);
    for (const { feature, meters } of near[i] || [])
      rows.push([
        ...prefix,
        feature.name,
        'Nearby',
        meters.toFixed(2),
        l.notes,
        JSON.stringify(feature.attributes || {}),
        ...at(i, feature),
      ]);
  });
  return csv(rows);
}
