// Optional offline data preparation. Run with node maps/prepare.cjs <input directory>.
// Input sources and attribution in maps/README.md.
const fs = require('node:fs'),
  dir = process.argv[2];
const read = (name) => require(dir + '/' + name + '.json');
const topo = read('node_modules/us-atlas/states-10m');
const world = read('node_modules/world-atlas/countries-50m');
const { feature, mesh } = require(dir + '/node_modules/topojson-client');
const round = (n) => Math.round(n * 1000) / 1000;
const path = (points) => points.flatMap(([x, y]) => [round(x), round(y)]);
const nearby = ([x, y]) => x >= -180 && x <= -60 && y >= 16 && y <= 73;
const polygons = ({ geometry: g }) =>
  (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).map((p) => p.map(path));
const states = feature(topo, topo.objects.states).features.map((f) => [f.properties.name, polygons(f)]);
const neighbors = feature(world, world.objects.countries)
  .features.filter((f) => f.id !== '840')
  .flatMap((f) => polygons(f).filter((p) => p[0].some((_, i, a) => i % 2 === 0 && nearby([a[i], a[i + 1]]))));
const lakes = read('lakes')
  .features.filter((f) => nearby(f.geometry.coordinates[0][0]))
  .flatMap(polygons);
function lines(name, filter) {
  return read(name)
    .features.filter((f) => filter(f.properties))
    .flatMap(({ geometry: g }) => (g.type === 'LineString' ? [g.coordinates] : g.coordinates))
    .filter((line) => line.some(nearby))
    .map(path);
}
const rivers = lines('rivers_lake_centerlines', (p) => p.scalerank <= 9);
const roads = lines('roads', (p) => p.sov_a3 === 'USA' && /Highway/.test(p.type));
const places = fs
  .readFileSync(dir + '/2024_Gaz_place_national.txt', 'latin1')
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .map((s) => {
    const [abbr, , , raw, , , area, , , , lat, lon] = s.split('\t');
    const name = raw.replace(
      / (?:CDP|city|town|village|borough|municipality|zona urbana|comunidad|township)$/,
      '',
    );
    return [name + ', ' + abbr, round(+lon), round(+lat), Math.round(+area / 1000000)];
  })
  .sort((a, b) => b[3] - a[3]);
const cities = read('populated_places_simple')
  .features.map((f) => f.properties)
  .filter((p) => p.adm0_a3 === 'USA')
  .sort((a, b) => b.pop_max - a.pop_max)
  .map((p) => [p.name, round(p.longitude), round(p.latitude), p.pop_max]);
fs.writeFileSync(
  __dirname + '/overview.json',
  JSON.stringify({ states, neighbors, lakes, rivers, roads, cities, places }),
);
