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
export function coverageWarning(layer, ring, meters = 0) {
  if (!layer.bounds || !ring) return '';
  const [w, s, e, n] = layer.bounds;
  return ring.some(
    ([x, y]) =>
      Math.min(x - w, e - x) * Math.cos((y * Math.PI) / 180) * 110000 < meters ||
      Math.min(y - s, n - y) * 110000 < meters,
  )
    ? 'The selected search extends outside this download. Coverage is incomplete.'
    : '';
}
// Fixed geographic cells extend the named presets to statewide coverage.
export function gridBounds(west, south) {
  const w = Number(west),
    s = Number(south);
  if (!Number.isInteger(w) || !Number.isInteger(s) || w < -1250 || w > -1170 || s < 455 || s > 490)
    throw Error('Choose a Washington grid cell.');
  return [w / 10, s / 10, (w + 1) / 10, (s + 1) / 10];
}

// A single bounded public download supplies a georeferenced local raster.
// Tile addresses depend only on the explicitly selected public cell.
export async function regionalMap(kind, [west, south, east, north], signal, progress) {
  const source = kind === 'aerial' ? 'USGSImageryOnly' : 'USGSTopo';
  const z = 14,
    total = 2 ** z;
  const x = (lon) => Math.floor(((lon + 180) / 360) * total);
  const y = (lat) => Math.floor(((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) * total) / 2);
  const lon = (i) => (i / total) * 360 - 180;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * j) / total))) * 180) / Math.PI;
  const left = x(west),
    right = x(east) + 1,
    top = y(north),
    bottom = y(south) + 1;
  const canvas = document.createElement('canvas');
  canvas.width = (right - left) * 256;
  canvas.height = (bottom - top) * 256;
  const ctx = canvas.getContext('2d');
  const tasks = [];
  for (let col = left; col < right; col++) for (let row = top; row < bottom; row++) tasks.push([col, row]);
  let completed = 0;
  const count = tasks.length;
  async function next() {
    while (tasks.length) {
      const [col, row] = tasks.pop();
      const url = `https://basemap.nationalmap.gov/arcgis/rest/services/${source}/MapServer/tile/${z}/${row}/${col}`;
      const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal });
      if (!response.ok) throw Error('Missing USGS tile. No partial image saved.');
      const image = await createImageBitmap(await response.blob());
      ctx.drawImage(image, (col - left) * 256, (row - top) * 256);
      image.close();
      progress(++completed, count);
    }
  }
  await Promise.all(Array.from({ length: 4 }, next));
  return {
    bounds: [lon(left), lat(bottom), lon(right), lat(top)],
    src: canvas.toDataURL('image/jpeg', 0.96),
    source:
      source +
      ' · U.S. Geological Survey, National Geospatial Program · ' +
      new Date().toISOString().slice(0, 10),
  };
}
