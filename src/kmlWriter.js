/**
 * Standards-compliant KML 2.2 and GeoJSON polygon serializers.
 * Guarantees CCW exterior ring winding, explicit ring closure,
 * 7-decimal coordinate precision (~1 cm), and proper XML escaping.
 */

function escapeXml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Signed area in (lon, lat) space for verifying CCW winding.
 */
function signedRingArea(coords) {
  const n = coords.length;
  if (n < 3) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const [x1, y1] = coords[i];
    const [x2, y2] = coords[(i + 1) % n];
    sum += x1 * y2 - x2 * y1;
  }
  return 0.5 * sum;
}

/**
 * Normalize an open or closed [lon, lat] ring into a clean CCW closed ring.
 */
export function normalizeClosedCcwRing(ringWgs84) {
  if (!ringWgs84 || ringWgs84.length < 3) {
    throw new Error('Cannot serialize a polygon with fewer than 3 vertices.');
  }

  // Strip consecutive duplicate vertices (and trailing closing point if already closed)
  const clean = [];
  for (const [lon, lat] of ringWgs84) {
    const rLon = Number(lon.toFixed(7));
    const rLat = Number(lat.toFixed(7));
    const prev = clean[clean.length - 1];
    if (!prev || prev[0] !== rLon || prev[1] !== rLat) {
      clean.push([rLon, rLat]);
    }
  }
  if (
    clean.length > 1 &&
    clean[0][0] === clean[clean.length - 1][0] &&
    clean[0][1] === clean[clean.length - 1][1]
  ) {
    clean.pop();
  }

  if (clean.length < 3) {
    throw new Error('Polygon collapsed below 3 distinct vertices after rounding.');
  }

  if (signedRingArea(clean) < 0) {
    clean.reverse();
  }

  // Explicitly close the ring with the exact first vertex
  clean.push([clean[0][0], clean[0][1]]);
  return clean;
}

/**
 * Generate a KML 2.2 document containing the bounding polygon.
 * Compatible with Google Earth, USGS, EPA, FEMA, BLM, and state GIS portals.
 */
export function generateKml({
  name = 'Project Site Bounding Polygon',
  description = '',
  ringWgs84,
  stats = null,
  parts = [{ name, ringWgs84, stats }],
}) {
  const marks = parts.map((part) => placemark(part, description));
  const fullDesc = parts.length > 1 ? description : marks[0].desc;

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(name)}</name>
    <description>${escapeXml(fullDesc)}</description>
    <Style id="boundingPolygonStyle">
      <LineStyle>
        <color>ffeb6325</color>
        <width>2.5</width>
      </LineStyle>
      <PolyStyle>
        <color>4deb6325</color>
        <fill>1</fill>
        <outline>1</outline>
      </PolyStyle>
    </Style>
${marks.map((m) => m.xml).join('\n')}
  </Document>
</kml>
`;
}

// Closed rings repeat their first vertex.
export const vertexCount = (rings) => rings.reduce((n, ring) => n + ring.length - 1, 0);

// One polygon. A site with groups has one for each.
function placemark({ name, ringWgs84, holesWgs84 = [], stats }, description) {
  const closedRing = normalizeClosedCcwRing(ringWgs84);
  const holes = holesWgs84.map((ring) => normalizeClosedCcwRing(ring).reverse());
  const boundary = (tag, ring) => `        <${tag}>
          <LinearRing>
            <coordinates>
${ring.map(([lon, lat]) => `              ${lon.toFixed(7)},${lat.toFixed(7)},0`).join('\n')}
            </coordinates>
          </LinearRing>
        </${tag}>`;

  const descParts = [];
  if (description) descParts.push(description);
  if (stats) {
    const acres = (stats.areaSqMeters / 4046.8564224).toFixed(2);
    const hectares = (stats.areaSqMeters / 10000).toFixed(2);
    descParts.push(
      `Vertices: ${vertexCount([closedRing, ...holes])} | Area: ${acres} ac (${hectares} ha) | Buffer: ${stats.bufferDisplay || '0 m'}`
    );
  }
  const fullDesc = descParts.join('\n');

  const xml = `    <Placemark>
      <name>${escapeXml(name)}</name>
      <description>${escapeXml(fullDesc)}</description>
      <styleUrl>#boundingPolygonStyle</styleUrl>
      <Polygon>
        <tessellate>1</tessellate>
        <altitudeMode>clampToGround</altitudeMode>
${[boundary('outerBoundaryIs', closedRing), ...holes.map((ring) => boundary('innerBoundaryIs', ring))].join('\n')}
      </Polygon>
    </Placemark>`;
  return { desc: fullDesc, xml };
}

/**
 * Generate an RFC 7946 GeoJSON FeatureCollection for GIS / government portals
 * that accept GeoJSON alongside KML.
 */
export function generateGeoJson({
  name = 'Project Site Bounding Polygon',
  ringWgs84,
  stats = null,
  parts = [{ name, ringWgs84, stats }],
}) {
  const featureCollection = {
    type: 'FeatureCollection',
    features: parts.map(({ name, ringWgs84, holesWgs84 = [], stats }) => {
      const rings = [
        normalizeClosedCcwRing(ringWgs84),
        ...holesWgs84.map((ring) => normalizeClosedCcwRing(ring).reverse()),
      ];
      return {
        type: 'Feature',
        properties: {
          name,
          vertexCount: vertexCount(rings),
          areaSqMeters: stats ? Math.round(stats.areaSqMeters * 100) / 100 : undefined,
          perimeterMeters: stats
            ? Math.round(stats.perimeterMeters * 100) / 100
            : undefined,
        },
        geometry: {
          type: 'Polygon',
          coordinates: rings,
        },
      };
    }),
  };
  return JSON.stringify(featureCollection, null, 2);
}
