import { point, geoFeatures } from './layers.js';
import { starters } from './templates.js';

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
// Starter templates as a project keeps them, and figures that use them. The view is
// the center and size of the ground shown, in pixels of the tiles above.
const templates = (...ids) =>
  ids.map((id, i) => {
    const { note: _, ...t } = structuredClone(starters.find((s) => s.id === id));
    return { ...t, id: 't' + (i + 1), starter: id };
  });
const world = 2 ** 23;
const ground = (x, y, w, h) => [(5296 * 256 + x) / world, (11454 * 256 + y) / world, w / world, h / world];
const figure = (n, title, view, show = {}, values = {}) => ({
  id: 'f' + n,
  template: 't' + n,
  number: String(n),
  title,
  values: { ...values },
  show: { base: 'sample', sites: true, outline: true, labels: false, names: false, groupNames: false, ghost: false, excluded: false, layers: [], ...show },
  view,
  notes: [],
});
const month = () => new Date().toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const numbered = (layers) => layers.map((l, i) => ({ id: 'l' + (i + 1), ...l }));
// Example worksheet responses. Roles, findings and dates are invented. Target
// dates stay a few weeks ahead so the examples never open with overdue items.
const due = (days) => new Date(Date.now() + days * 864e5).toLocaleDateString('sv-SE');
const item = (status, text, source = '', owner = '', days) => ({
  status,
  text: 'Example only. ' + text,
  source,
  owner,
  due: days ? due(days) : '',
});
const matrix = () => ({
  names: ['No action', 'Proposed action'],
  rows: [
    ['Land and access', '', ''],
    ['Water and wildlife', '', ''],
    ['Community effects', '', ''],
  ],
});
function review() {
  return {
    path: 'sepa',
    nonproject: false,
    records: {
      sepa_lead: item(
        'pending',
        'Proposal: reconnect a former side channel and replant the floodplain within the review area. Expected decisions include a local shoreline permit, a state hydraulic approval and a federal wetland permit. Confirm the lead agency, its current SEPA procedures and whether any exemption applies.',
        'Fictional scoping notes',
        'Project manager',
        14,
      ),
      sepa_description: item(
        'ready',
        'Excavate a side channel about 1,800 feet long, place large wood at the eight site points and replant disturbed areas with native vegetation. The review area adds a 420-foot construction buffer, so it is larger than the work footprint.',
        'Illustrative site plan, sheet 1',
      ),
      sepa_sepa_water: item(
        'ready',
        'Screening shows the review area overlaps one illustrative wetland around Site 2. The hidden flood zone layer shows no mapped overlap, which does not establish absence. In-water work would follow permit work windows. Measures: work-area isolation, erosion control and turbidity monitoring.',
        'Screening · Wetlands and Flood zones layers',
      ),
      sepa_sepa_plants: item(
        'pending',
        'The illustrative wetland and habitat polygons overlap the review area. A wetland delineation and vegetation survey are needed before estimating clearing or replanting areas.',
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
    matrix: matrix(),
  };
}
const doc = () => ({
  title: 'Environmental review memo · example',
  sections: [
    {
      heading: 'Project overview',
      kind: 'text',
      text: '{{project}} · {{location}}\nReview area: {{area}} · {{perimeter}} perimeter\n\nThis fictional example shows how a review comes together. The proposal would reconnect a former side channel and replant the floodplain. All findings, roles and dates are illustrative.',
    },
    { heading: 'Project map', kind: 'map', text: '', figure: 'f1' },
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
    ids: 20,
    templates: templates('titleBlock', 'vicinity'),
    figures: [
      figure(1, 'Environmental constraints', ground(92, -26, 1000, 480), { layers: ['l1', 'l2'] }, { date: month() }),
      figure(2, 'Vicinity map', ground(92, -26, 130000, 130000), { base: 'overview' }),
    ],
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
    layers: numbered([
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
        'Example note: hidden on Map and the figure but still screened. Confirm against the effective flood map for the area.',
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
    ]),
  };
}

// A second, linear example on the same bundled tiles: a fictional trail along
// the southwest side of SR 202 that would use federal funds, so it follows the
// NEPA categorical exclusion worksheet.
export function trailExample() {
  const line = (name, path) =>
    geoFeatures({ type: 'Feature', properties: { name }, geometry: { type: 'LineString', coordinates: path.map(coord) } });
  return {
    name: 'Kimball Creek Trail Connector',
    location: 'King County, Washington',
    sample: true,
    file: 'Trail alignment · sample',
    base: 'sample',
    mode: 'concave',
    buffer: 100,
    vertices: 24,
    searchMeters: 150,
    // Open on the corridor so the figure stays inside the bundled tiles.
    view: [(5296 * 256 + 26) / 2 ** 23, (11454 * 256 + 463) / 2 ** 23, 0.62 * 2 ** 23],
    ids: 20,
    templates: templates('reportExhibit'),
    figures: [figure(1, 'Trail corridor and mapped resources', ground(26, 463, 1120, 700), { layers: ['l1', 'l2', 'l3'], names: true })],
    review: {
      path: 'ce',
      nonproject: false,
      records: {
        ce_decision: item(
          'pending',
          'A federal transportation grant would fund design and construction. Ask the funding agency whether NEPA applies, since that can depend on the size of the grant and how much control the agency keeps. Confirm the responsible official and any cooperating agencies.',
          'Fictional grant application',
          'Project manager',
          14,
        ),
        ce_action: item(
          'ready',
          'Build a paved multi-use path about 1.4 miles long beside the highway, with a new pedestrian bridge over East Fork Kimball Creek. Work stays within existing public right-of-way. The review area adds a 100-foot buffer to the centerline.',
          'Illustrative alignment plan',
        ),
        ce_criteria: item(
          'pending',
          'The candidate category covers bicycle and pedestrian facilities in existing right-of-way. Check the bridge, staging areas and any utility relocation against the category’s limits.',
          '',
          'Environmental planner',
          21,
        ),
        ce_sensitive: item(
          'pending',
          'Screening shows the corridor crosses the illustrative flood zone at the creek and comes close to one wetland near the south end. The habitat layer shows no mapped overlap within 150 m. Field checks are needed before ruling out effects.',
          'Screening · Wetlands, Flood zones and Wildlife habitat layers',
          'Project biologist',
          28,
        ),
      },
      matrix: matrix(),
    },
    doc: {
      title: 'Categorical exclusion notes · example',
      sections: [
        {
          heading: 'Project overview',
          kind: 'text',
          text: '{{project}} · {{location}}\nReview corridor: {{area}} · {{perimeter}} perimeter\n\nThis fictional example shows a linear project reviewed as a NEPA categorical exclusion. All findings, roles and dates are illustrative.',
        },
        { heading: 'Corridor map', kind: 'map', text: '', figure: 'f1' },
        { heading: 'Screening observations', kind: 'results', text: 'Nearby search is set to 150 m to show features just outside the corridor.' },
        { heading: 'Categorical exclusion worksheet', kind: 'ce', text: '' },
        { heading: 'Data sources', kind: 'sources', text: '' },
        {
          heading: 'Open questions for the lead agency',
          kind: 'text',
          text: 'Does the bridge fit the candidate category?\nWhich extraordinary circumstances apply to the creek crossing?\nWhat documentation does the agency expect for this exclusion?',
        },
      ],
    },
    features: [
      ...line('Trail centerline', [
        [-204, 168],
        [-149, 268],
        [-94, 368],
        [-49, 453],
        [11, 513],
        [86, 588],
        [166, 668],
        [256, 758],
      ]),
      point(coord([-204, 168]), 'North trailhead'),
      point(coord([256, 758]), 'South trailhead'),
    ],
    layers: numbered([
      layer('Wetlands', 'wetland', 'Example note: one polygon lies just east of the south end. Mapped edges are illustrative, so a field delineation is needed.', [
        [
          [206, 668],
          [226, 548],
          [316, 528],
          [356, 578],
          [356, 708],
          [276, 718],
        ],
        [
          [-104, 538],
          [-44, 548],
          [-29, 628],
          [-74, 668],
          [-114, 628],
        ],
      ]),
      layer('Flood zones', 'flood', 'Example note: the corridor crosses this zone at the creek. Confirm against the effective flood map for the area.', [
        [
          [-184, 428],
          [-94, 438],
          [-14, 468],
          [56, 358],
          [86, 323],
          [106, 343],
          [46, 438],
          [-4, 518],
          [-94, 478],
          [-174, 458],
        ],
      ]),
      layer('Wildlife habitat', 'habitat', 'Example note: no mapped overlap, which does not establish absence. Check current state habitat data.', [
        [
          [-254, 518],
          [-214, 508],
          [-164, 598],
          [-154, 698],
          [-194, 708],
          [-224, 618],
        ],
      ]),
    ]),
  };
}
