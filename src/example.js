import { point, geoFeatures } from './layers.js';

// Pixel offsets relative to the NW corner of the 15/5296/11454 XYZ tile.
// These are fictional site and resource features, never agency records.
function coord([x, y]) {
  return [
    ((5296 + x / 256) / 32768) * 360 - 180,
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (11454 + y / 256)) / 32768))) * 180) / Math.PI,
  ];
}
function layer(name, kind, notes, shapes, visible = true) {
  const features = shapes.flatMap((path, i) =>
    geoFeatures({
      type: 'Feature',
      properties: { name: `${name} ${i + 1}` },
      geometry: { type: 'Polygon', coordinates: [[...path, path[0]].map(coord)] },
    }),
  );
  return { name, kind, visible, features, notes, source: 'Illustrative geometry only' };
}
// Example worksheet responses. Roles, findings and dates are invented. Target
// dates stay a few weeks ahead so the example never opens with overdue items.
function review() {
  const due = (days) => new Date(Date.now() + days * 864e5).toLocaleDateString('sv-SE');
  const item = (status, text, source = '', owner = '', days) => ({
    status,
    text: 'Example only. ' + text,
    source,
    owner,
    due: days ? due(days) : '',
  });
  return {
    path: 'sepa',
    nonproject: false,
    records: {
      sepa_lead: item(
        'pending',
        'Proposal: reconnect a former side channel and replant the floodplain within the review boundary. Expected decisions include a local shoreline permit, a state hydraulic approval and a federal wetland permit. Confirm the lead agency, its current SEPA procedures and whether any exemption applies.',
        'Fictional scoping notes',
        'Project manager',
        14,
      ),
      sepa_description: item(
        'ready',
        'Excavate a side channel about 1,800 feet long, place large wood at the eight site points and replant disturbed areas with native vegetation. The review boundary adds a 420-foot construction buffer, so it is larger than the work footprint.',
        'Illustrative site plan, sheet 1',
      ),
      sepa_sepa_water: item(
        'ready',
        'Screening shows the review boundary overlaps one illustrative wetland around Site 2. The hidden flood zone layer shows no mapped overlap, which does not establish absence. In-water work would follow permit work windows. Measures: work-area isolation, erosion control and turbidity monitoring.',
        'Screening · Wetlands and Flood zones layers',
      ),
      sepa_sepa_plants: item(
        'pending',
        'The illustrative wetland and habitat polygons overlap the review boundary. A wetland delineation and vegetation survey are needed before estimating clearing or replanting areas.',
        'Screening · Wetlands and Wildlife habitat layers',
        'Project biologist',
        21,
      ),
      sepa_sepa_animals: item(
        'pending',
        'The illustrative habitat layer overlaps the southeast corner near Sites 6 and 7. Export the PHS shapefile, review the state habitat report and check current species information.',
        'Screening · Wildlife habitat layer',
        'Project biologist',
        21,
      ),
      sepa_sepa_cultural: item(
        'pending',
        'No survey exists for this fictional project. Plan a records search, Tribal coordination through the lead agency and an inadvertent discovery plan.',
        '',
        'Cultural resources lead',
        30,
      ),
      sepa_sepa_recreation: item('ready', 'No change to public access is proposed. Temporary closures would be posted during construction.'),
    },
    matrix: {
      names: ['No action', 'Proposed action'],
      rows: [
        ['Land and access', '', ''],
        ['Water and wildlife', '', ''],
        ['Community effects', '', ''],
      ],
    },
  };
}
const doc = () => ({
  title: 'Environmental review memo · example',
  sections: [
    {
      heading: 'Project overview',
      kind: 'text',
      text: '{{project}} · {{location}}\nReview boundary: {{area}} · {{perimeter}} perimeter\n\nThis fictional example shows how a review comes together. The proposal would reconnect a former side channel and replant the floodplain. All findings, roles and dates are illustrative.',
    },
    { heading: 'Project map', kind: 'map', text: '' },
    {
      heading: 'Screening observations',
      kind: 'results',
      text: 'Overlaps call for field verification. Hidden layers are screened too.',
    },
    { heading: 'SEPA checklist progress', kind: 'sepa', text: '' },
    { heading: 'Data sources', kind: 'sources', text: '' },
    {
      heading: 'Next steps',
      kind: 'text',
      text: 'Confirm the lead agency and permit list.\nSchedule the wetland delineation and habitat check.\nExport the PHS shapefile and review the report.\nUpdate the checklist responses, then export this memo again.',
    },
  ],
});
export function example() {
  return {
    name: 'Snoqualmie River Restoration',
    location: 'King County, Washington',
    sample: true,
    file: 'Snoqualmie survey · sample',
    base: 'sample',
    buffer: 420,
    vertices: 12,
    review: review(),
    doc: doc(),
    features: [
      [-126, -16],
      [-76, -101],
      [62, -141],
      [166, -79],
      [272, -45],
      [309, 37],
      [228, 89],
      [34, 53],
    ].map((p, i) => point(coord(p), `Site ${i + 1}`)),
    layers: [
      layer('Wetlands', 'wetland', 'Example note: one polygon overlaps the boundary around Site 2. The mapped edges are illustrative, so a field delineation is needed.', [
        [
          [-149, -90],
          [-135, -108],
          [-97, -109],
          [-78, -127],
          [-48, -134],
          [-8, -138],
          [10, -146],
          [42, -136],
          [57, -120],
          [87, -111],
          [102, -84],
          [108, -60],
          [104, -34],
          [75, -18],
          [54, -3],
          [18, 2],
          [-3, -18],
          [-50, -19],
          [-69, -37],
          [-86, -54],
          [-131, -61],
        ],
        [
          [-291, 164],
          [-276, 122],
          [-231, 104],
          [-216, 111],
          [-201, 149],
          [-177, 175],
          [-185, 201],
          [-240, 198],
        ],
        [
          [331, 145],
          [354, 130],
          [368, 90],
          [382, 62],
          [416, 58],
          [448, 67],
          [454, 88],
          [426, 100],
          [385, 143],
          [374, 187],
          [352, 178],
        ],
      ]),
      layer('Wildlife habitat', 'habitat', 'Example note: overlap at the southeast corner. Compare with current state habitat data before relying on this result.', [
        [
          [170, 170],
          [184, 128],
          [222, 95],
          [254, 84],
          [270, 59],
          [309, 29],
          [324, -14],
          [369, -34],
          [409, -9],
          [469, -31],
          [522, 19],
          [510, 60],
          [475, 74],
          [446, 55],
          [395, 49],
          [354, 73],
          [336, 121],
          [306, 154],
          [240, 177],
          [212, 201],
        ],
        [
          [-427, -304],
          [-370, -295],
          [-315, -244],
          [-309, -203],
          [-249, -137],
          [-265, -111],
          [-327, -99],
          [-409, -148],
          [-458, -229],
        ],
      ]),
      layer(
        'Flood zones',
        'flood',
        'Example note: hidden on the figure but still screened. Confirm against the effective flood map for the area.',
        [
          [
            [-278, -180],
            [-235, -160],
            [-218, -75],
            [-209, 2],
            [-190, 109],
            [-149, 175],
            [-45, 222],
            [18, 240],
            [49, 300],
            [-173, 276],
            [-306, 103],
            [-315, -110],
          ],
        ],
        false,
      ),
    ],
  };
}
