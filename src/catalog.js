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
export function coverageWarning(layer, ring, meters = 0) {
  if ((!layer.bounds && !layer.cells?.length) || !ring?.length) return '';
  const x = ring.map((p) => p[0]),
    y = ring.map((p) => p[1]);
  const dy = meters / 110000,
    dx = dy / Math.cos((Math.max(...y.map(Math.abs)) * Math.PI) / 180);
  return covers(layer.cells || [layer.bounds], [
    Math.min(...x) - dx,
    Math.min(...y) - dy,
    Math.max(...x) + dx,
    Math.max(...y) + dy,
  ])
    ? ''
    : 'The selected search extends outside this download. Coverage is incomplete.';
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
