import { coverageWarning } from './catalog.js';
import { formatDistance } from './geo.js';
import { leftOut } from './layers.js';
export function summary(p, i, result, hits, near) {
  const layer = p.layers[i];
  if (!result) return 'Screening unavailable until a boundary is verified.';
  const inside = hits[i] || [],
    around = near?.[i] || [];
  return [
    layer.features.length
      ? `${inside.length} of ${layer.features.length} features touch or overlap the review area.`
      : 'No features returned. Check source coverage.',
    p.searchMeters ? `${around.length} additional within ${formatDistance(p.searchMeters, p.units)}.` : '',
    leftOut(layer),
    coverageWarning(layer, result.ringWgs84, p.searchMeters),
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
    const matches = [
      ...inside.map((f) => `${f.name} (overlap)`),
      ...around.map(({ feature, meters }) => `${feature.name} (${formatDistance(meters, p.units)})`),
    ];
    return [
      l.name,
      `${inside.length} of ${l.features.length}`,
      ...(p.searchMeters ? [String(around.length)] : []),
      [...matches.slice(0, shown), matches.length > shown ? `and ${matches.length - shown} more` : '']
        .filter(Boolean)
        .join('\n') ||
        (l.features.length ? 'No mapped match' : 'No features returned. Check source coverage.'),
      [leftOut(l), coverageWarning(l, result.ringWgs84, p.searchMeters), l.notes].filter(Boolean).join('\n'),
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

export function citeLayer(p, i, result, hits, near) {
  const l = p.layers[i];
  return [l.name + ' · ' + l.source, summary(p, i, result, hits, near), l.notes].filter(Boolean).join('\n');
}

// Citations are snapshots. An item keeps a copy of each one it was given, so a
// changed result can be found, and replaced without touching anyone's own words.
const heading = (text) => text.split('\n')[0];
export function staleCitations(item, p, result, hits, near) {
  if (!result || !item.cited?.length) return [];
  const current = p.layers.map((_, i) => citeLayer(p, i, result, hits, near));
  return item.cited.flatMap((text) => {
    const name = heading(text);
    if (current.includes(text) || !item.source.includes(name)) return [];
    const now = current.filter((c) => heading(c) === name);
    if (!now.length) return [{ state: 'gone', name, text }];
    if (item.source.includes(text)) return [{ state: 'old', name, text, now: now[0] }];
    // Someone edited the text. Leave it alone once the new result is there too.
    return now.some((c) => item.source.includes(c)) ? [] : [{ state: 'edited', name, text, now: now[0] }];
  });
}
// Replace an exact earlier snapshot of the same layer, or add a new line.
export function cite(item, citation) {
  const old = (item.cited || []).find(
    (t) => t !== citation && heading(t) === heading(citation) && item.source.includes(t),
  );
  const rest = old ? item.source.replace(old, () => '') : item.source;
  if (rest.includes(citation)) item.source = old ? rest.replace(/^\n+|\n+$/g, '') : rest;
  else if (old) item.source = item.source.replace(old, () => citation);
  else item.source = [item.source, citation].filter(Boolean).join('\n');
  item.cited = [
    ...(item.cited || []).filter((t) => heading(t) !== heading(citation) && item.source.includes(heading(t))),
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
    ],
  ];
  p.layers.forEach((l, i) => {
    const prefix = [p.name, l.name, l.source, summary(p, i, result, hits, near)];
    if (!hits[i]?.length && !near[i]?.length)
      rows.push([...prefix, '', result ? 'No mapped match' : 'Not screened', '', l.notes, '']);
    for (const f of hits[i] || [])
      rows.push([...prefix, f.name, 'Touches or overlaps', 0, l.notes, JSON.stringify(f.attributes || {})]);
    for (const { feature, meters } of near[i] || [])
      rows.push([
        ...prefix,
        feature.name,
        'Nearby',
        meters.toFixed(2),
        l.notes,
        JSON.stringify(feature.attributes || {}),
      ]);
  });
  return csv(rows);
}
