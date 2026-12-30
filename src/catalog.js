import { ringList } from './geo.js';

// Public source metadata. No endpoints or external URLs come from project files.
export const portals = {
  federal: [
    'USA Federal Lands',
    'https://www.arcgis.com/apps/mapviewer/index.html?layers=5e92f2e0930848faa40480bcb4fdc44e',
    'Esri inventory with BLM and other federal sources. Confirm the administering agency and land status with current records.',
  ],
  cleanup: [
    'Ecology · What’s in My Neighborhood',
    'https://apps.ecology.wa.gov/neighborhood/?lat=48.744666&lon=-122.535111&zoom=11&radius=false',
    'Cleanup site points are approximate. Look up the site ID, status, cleanup documents, controls and potential exposure pathways.',
  ],
  historic: [
    'NPS · National Register of Historic Places',
    'https://www.nps.gov/maps/full.html?mapId=7ad17cc9-b808-4ff8-a2f9-a99909164466',
    'Check both points and districts. Public listings omit restricted records and do not resolve eligibility or consultation.',
  ],
  wilderness: [
    'Wilderness Connect · Designated areas',
    'https://umontana.maps.arcgis.com/apps/webappviewer/index.html?id=a415bca07f0a4bee9f0e894b0db5c3b6',
    'Confirm administering agency, inholdings, access and official boundaries with the land manager.',
  ],
  river: [
    'National Wild and Scenic Rivers',
    'https://www.fws.gov/rivers/map',
    'Check designation, study status, reach and administering agency. A centerline does not define the protected corridor.',
  ],
  habitat: [
    'USFWS · Critical habitat',
    'https://fws.maps.arcgis.com/apps/mapviewer/index.html?webmap=9d8de5e265ad4fe09893cf75b8dbfb77',
    'Separate proposed from final units. Check rules, effective dates, species lists and consultation needs. Verify marine species separately.',
  ],
  wetland: [
    'USFWS · National Wetlands Inventory',
    'https://www.fws.gov/program/national-wetlands-inventory/wetlands-mapper',
    'Review wetland types, imagery dates and gaps. Confirm site conditions and jurisdiction separately.',
  ],
};
// Every official map to link to. The app has no flood download, so FEMA is only a link.
export const mapSites = {
  ...portals,
  flood: [
    'FEMA · Flood Map Service Center',
    'https://msc.fema.gov/portal/home',
    'Verify effective panels, dates, flood hazard areas and revisions against local floodplain rules.',
  ],
};
export const services = {
  federal: [
    'USA Federal Lands',
    'https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/USA_Federal_Lands/FeatureServer/0',
    'federal',
    'Esri, BLM, DoD, NPS, USFWS, USFS',
  ],
  cleanup: [
    'Washington cleanup sites',
    'https://gis.ecology.wa.gov/serverext/rest/services/TCP/Neighborhood/MapServer/0',
    'cleanup',
    'WA Ecology',
  ],
  historic: [
    'National Register · points',
    'https://mapservices.nps.gov/arcgis/rest/services/cultural_resources/nrhp_locations/MapServer/0',
    'historic',
    'NPS',
  ],
  districts: [
    'National Register · polygons',
    'https://mapservices.nps.gov/arcgis/rest/services/cultural_resources/nrhp_locations/MapServer/1',
    'historic',
    'NPS',
  ],
  wilderness: [
    'Designated wilderness',
    'https://services1.arcgis.com/ERdCHt0sNM6dENSD/arcgis/rest/services/Wilderness_Areas_in_the_United_States/FeatureServer/0',
    'wilderness',
    'Wilderness Connect',
  ],
  river: [
    'Wild and Scenic Rivers',
    'https://apps.fs.usda.gov/arcx/rest/services/EDW/EDW_WildScenicRiverSegments_01/MapServer/0',
    'river',
    'USFS · interagency river lines',
  ],
  habitat: [
    'Final critical habitat · areas',
    'https://services.arcgis.com/QVENGdaPbd4LUkLV/arcgis/rest/services/USFWS_Critical_Habitat/FeatureServer/0',
    'habitat',
    'USFWS',
  ],
  streams: [
    'Final critical habitat · lines',
    'https://maps.ecosphere.fws.gov/server/rest/services/ecos_crithab/usfwsCriticalHabitat/MapServer/0',
    'habitat',
    'USFWS',
  ],
  proposed: [
    'Proposed critical habitat · areas',
    'https://services.arcgis.com/QVENGdaPbd4LUkLV/arcgis/rest/services/USFWS_Critical_Habitat/FeatureServer/2',
    'habitat',
    'USFWS',
  ],
  wetland: [
    'NWI wetlands',
    'https://fwspublicservices.wim.usgs.gov/wetlandsmapservice/rest/services/Wetlands/MapServer/0',
    'wetland',
    'USFWS',
  ],
};
// The field with a number for each record. The other services call it OBJECTID.
const recordFields = { wilderness: 'OBJECTID_1', river: 'objectid', streams: 'objectid' };
export const recordField = (service) => recordFields[service] || 'OBJECTID';
// Who publishes each download and what it holds, following the provider's own
// service page where it says. Read those again before changing this text.
export const originsChecked = 'December 29, 2026';
const nationalMap = 'https://basemap.nationalmap.gov/arcgis/rest/services/';
const origins = {
  topo: [
    'USGS',
    'U.S. Geological Survey, The National Map',
    'Topographic base map that USGS compiles from The National Map and other public-domain data.',
  ],
  aerial: [
    'USGS',
    'U.S. Geological Survey, The National Map',
    'Aerial orthoimagery from USDA and USGS. Image dates vary by place.',
  ],
  federal: [
    'Esri',
    'Esri, from BLM, DoD, NPS, USFWS and USFS data',
    'Federal land areas compiled by Esri, a mapping company. It is not an agency’s own service.',
  ],
  cleanup: [
    'WA Ecology',
    'Washington Department of Ecology, Toxics Cleanup Program',
    'Contaminated sites that Ecology tracks, shown as approximate points.',
  ],
  historic: [
    'NPS',
    'National Park Service, Cultural Resources GIS',
    'Listed National Register properties as points. Sensitive and restricted properties are left out.',
  ],
  districts: [
    'NPS',
    'National Park Service, Cultural Resources GIS',
    'Listed National Register properties and districts as areas. Sensitive and restricted properties are left out.',
  ],
  wilderness: [
    'Wilderness Connect',
    'Wilderness Institute, University of Montana (Wilderness Connect)',
    'Designated wilderness managed by BLM, USFWS, USFS and NPS.',
  ],
  river: [
    'USFS',
    'U.S. Forest Service, with NPS, BLM and USFWS',
    'Designated Wild and Scenic River segments as lines, not corridor boundaries.',
  ],
  habitat: ['USFWS', 'U.S. Fish and Wildlife Service', 'Final critical habitat mapped as areas.'],
  streams: ['USFWS', 'U.S. Fish and Wildlife Service, ECOS', 'Final critical habitat mapped as lines.'],
  proposed: [
    'USFWS',
    'U.S. Fish and Wildlife Service',
    'Proposed critical habitat mapped as areas. These are not final designations.',
  ],
  wetland: [
    'USFWS',
    'U.S. Fish and Wildlife Service, National Wetlands Inventory',
    'Mapped wetlands and deepwater habitat. The service runs on a usgs.gov address.',
  ],
};
export function originOf(key) {
  const [short, publisher, about] = origins[key];
  const url =
    services[key]?.[1] || nationalMap + (key === 'aerial' ? 'USGSImageryOnly' : 'USGSTopo') + '/MapServer';
  const host = new URL(url).hostname;
  return {
    short,
    publisher,
    about,
    url,
    host,
    cloud: host.endsWith('.arcgis.com'),
    portal: services[key] && portals[services[key][2]],
  };
}
export const categories = {
  wetland: 'Wetlands',
  habitat: 'Habitat',
  flood: 'Flood hazard',
  land: 'Land use',
  federal: 'Federal land',
  cleanup: 'Cleanup site',
  historic: 'Historic property',
  wilderness: 'Wilderness',
  river: 'River',
  other: 'Other',
};

// Suggest a category from a file name. Review prompts find layers by category,
// and the user confirms it in Layer details.
const hints = {
  wetland: /wetland|\bnwi\b/,
  flood: /flood|fema|nfhl|sfha/,
  habitat: /habitat|\bphs\b|species/,
  cleanup: /clean.?up|contamin|brownfield|superfund/,
  historic: /historic|nrhp|landmark/,
  wilderness: /wilderness/,
  federal: /federal|\bblm\b|usfs|national.?forest/,
  river: /river|stream|creek|\bnhd\b/,
  land: /zoning|land.?use|parcel/,
};
export function guessCategory(name) {
  const text = name.toLowerCase().replaceAll('_', ' ');
  return Object.keys(hints).find((k) => hints[k].test(text)) || 'other';
}

// Independent, fixed geographic windows. The project, viewport and cursor
// are deliberately not inputs to either provider selection or extent.
export const regions = {
  Bellingham: [-122.59, 48.69],
  Everett: [-122.26, 47.93],
  'Moses Lake': [-119.35, 47.08],
  Olympia: [-122.98, 46.99],
  'Seattle · central': [-122.4, 47.55],
  'Seattle · north': [-122.4, 47.65],
  'Seattle · south': [-122.4, 47.45],
  Snoqualmie: [-121.86, 47.48],
  Spokane: [-117.47, 47.61],
  Tacoma: [-122.49, 47.21],
  'Vancouver, WA': [-122.73, 45.58],
  Yakima: [-120.56, 46.55],
};
export function publicBounds(region) {
  if (!Object.hasOwn(regions, region)) throw Error('Choose a public area first.');
  const [w, s] = regions[region];
  return [w, s, +(w + 0.1).toFixed(2), +(s + 0.1).toFixed(2)];
}
// Cover every strip of a rectangle. Adjacent cells can jointly cover a
// request, but an L-shaped group must never conceal an uncovered corner.
export function covers(boxes, [west, south, east, north]) {
  const xs = [
    west,
    ...new Set(boxes.flatMap((b) => [b[0], b[2]]).filter((x) => x > west && x < east)),
    east,
  ].sort((a, b) => a - b);
  const sorted = [...boxes].sort((a, b) => a[1] - b[1]);
  return xs.slice(1).every((right, i) => {
    let y = south;
    for (const [w, s, e, n] of sorted) {
      if (w > xs[i] || e < right || s > y || n < y) continue;
      y = n;
      if (y >= north) return true;
    }
    return false;
  });
}
// The outline of the ground that boxes cover together, as closed rings. Outer rings run
// clockwise and holes the other way. No ring meets itself, because services refuse that.
export function outlineOf(boxes) {
  const lines = (a, b) => [...new Set(boxes.flatMap((box) => [box[a], box[b]]))].sort((p, q) => p - q);
  const xs = lines(0, 2),
    ys = lines(1, 3);
  const full = (i, j) => boxes.some(([w, s, e, n]) => w <= xs[i] && e >= xs[i + 1] && s <= ys[j] && n >= ys[j + 1]);
  // Each side of a full square that has nothing on its other side.
  const sides = [];
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < ys.length; j++) {
      if (!full(i, j)) continue;
      if (!full(i - 1, j)) sides.push([i, j, i, j + 1]);
      if (!full(i, j + 1)) sides.push([i, j + 1, i + 1, j + 1]);
      if (!full(i + 1, j)) sides.push([i + 1, j + 1, i + 1, j]);
      if (!full(i, j - 1)) sides.push([i + 1, j, i, j]);
    }
  const rings = [];
  while (sides.length) {
    const path = [sides[0].slice(0, 2)];
    do {
      const [x, y] = path.at(-1);
      const [[, , a, b]] = sides.splice(sides.findIndex((s) => s[0] === x && s[1] === y), 1);
      // Coming back to a corner closes a ring there.
      const at = path.findIndex((c) => c[0] === a && c[1] === b);
      if (at < 0) path.push([a, b]);
      else rings.push([...path.splice(at + 1), [a, b]]);
    } while (path.length > 1);
  }
  return rings.map((ring) => {
    const turns = ring.filter(([x, y], i) => {
      const [a, b] = ring.at(i - 1),
        [c, d] = ring[(i + 1) % ring.length];
      return (x - a) * (d - y) !== (y - b) * (c - x);
    });
    return [...turns, turns[0]].map(([i, j]) => [xs[i], ys[j]]);
  });
}
const rectangular = (boxes) => {
  const rings = outlineOf(boxes);
  return rings.length === 1 && rings[0].length === 5;
};
// The boxes in groups that each cover one rectangle, as few as joining neighbors gives.
export function rectanglesOf(boxes) {
  const groups = boxes.map((box) => [box]);
  for (let i = 0; i < groups.length; i++) {
    const j = groups.findIndex((g, k) => k > i && rectangular([...groups[i], ...g]));
    if (j < 0) continue;
    groups[i].push(...groups.splice(j, 1)[0]);
    // The larger group may fit one that was passed over.
    i = -1;
  }
  return groups;
}
export function coverageWarning(layer, rings, meters = 0) {
  if (!layer.bounds && !layer.cells?.length) return '';
  return ringList(rings).every((ring) => reaches(layer, ring, meters))
    ? ''
    : 'The selected search extends outside this download. Coverage is incomplete.';
}
function reaches(layer, ring, meters) {
  const x = ring.map((p) => p[0]),
    y = ring.map((p) => p[1]);
  const dy = meters / 110000,
    dx = dy / Math.cos((Math.max(...y.map(Math.abs)) * Math.PI) / 180);
  return covers(layer.cells || [layer.bounds], [
    Math.min(...x) - dx,
    Math.min(...y) - dy,
    Math.max(...x) + dx,
    Math.max(...y) + dy,
  ]);
}
export function gridBounds(west, south) {
  const w = Number(west),
    s = Number(south);
  if (
    !Number.isInteger(w) ||
    !Number.isInteger(s) ||
    !(
      (w >= -1800 && w < -600 && s >= 170 && s < 730) ||
      (w >= 1700 && w < 1800 && s >= 500 && s < 550) ||
      (w >= 1440 && w < 1470 && s >= 130 && s < 210) ||
      (w >= -1720 && w < -1680 && s >= -150 && s < -100)
    )
  )
    throw Error('Choose a grid cell in the US map area.');
  return [w / 10, s / 10, (w + 1) / 10, (s + 1) / 10];
}
