import { point, geoFeatures } from './layers.js';

// Pixel offsets relative to the NW corner of the 15/5296/11454 XYZ tile.
// These are fictional site and resource features, never agency records.
function coord([x, y]) {
  return [
    ((5296 + x / 256) / 32768) * 360 - 180,
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (11454 + y / 256)) / 32768))) * 180) / Math.PI,
  ];
}
function layer(name, kind, shapes, visible = true) {
  const features = shapes.flatMap((path, i) =>
    geoFeatures({
      type: 'Feature',
      properties: { name: `${name} ${i + 1}` },
      geometry: { type: 'Polygon', coordinates: [[...path, path[0]].map(coord)] },
    }),
  );
  return { name, kind, visible, features, source: 'Illustrative geometry only' };
}
export function example() {
  return {
    name: 'Snoqualmie River Restoration',
    location: 'King County, Washington',
    sample: true,
    file: 'Snoqualmie survey · sample',
    base: 'sample',
    buffer: 420,
    vertices: 12,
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
      layer('Wetlands', 'wetland', [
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
      layer('Wildlife habitat', 'habitat', [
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
