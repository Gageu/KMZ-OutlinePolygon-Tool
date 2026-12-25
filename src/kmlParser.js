/**
 * Resilient KML parser supporting folders, inherited visibility, LineString,
 * Polygon, LinearRing, Point, MultiGeometry, gx:Track, gx:MultiTrack,
 * GroundOverlay, undeclared XML namespaces, and unescaped ampersands.
 * Works identically in browser (DOMParser + fallback) and Node.js.
 */

const COMMON_NAMESPACES = {
  gx: 'http://www.google.com/kml/ext/2.2',
  kml: 'http://www.opengis.net/kml/2.2',
  atom: 'http://www.w3.org/2005/Atom',
  xsi: 'http://www.w3.org/2001/XMLSchema-instance',
};

/**
 * Sanitize real-world KML text exported from Google Earth or CAD tools.
 * - Removes UTF-8 BOM and illegal XML control characters
 * - Escapes bare `&` outside CDATA sections and valid entities
 * - Injects missing common namespace declarations on <kml> if referenced
 * @param {string} xmlText
 * @returns {string}
 */
export function sanitizeKmlXml(xmlText) {
  let clean = String(xmlText || '');
  if (clean.charCodeAt(0) === 0xfeff) {
    clean = clean.slice(1);
  }
  // Strip illegal XML 1.0 control characters (keep tab, LF, CR)
  clean = clean.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');

  // Escape bare '&' outside CDATA blocks
  const cdataParts = clean.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g);
  for (let i = 0; i < cdataParts.length; i += 2) {
    cdataParts[i] = cdataParts[i].replace(
      /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g,
      '&amp;'
    );
  }
  clean = cdataParts.join('');

  // Inject missing namespace declarations on <kml ...> if prefixes are used
  clean = clean.replace(/<kml\b([^>]*)>/i, (full, attrs) => {
    let extra = '';
    for (const [prefix, uri] of Object.entries(COMMON_NAMESPACES)) {
      const prefixRe = new RegExp(`</?${prefix}:`, 'i');
      const xmlnsRe = new RegExp(`xmlns:${prefix}\\s*=`, 'i');
      if (prefixRe.test(clean) && !xmlnsRe.test(attrs)) {
        extra += ` xmlns:${prefix}="${uri}"`;
      }
    }
    return `<kml${attrs}${extra}>`;
  });

  return clean;
}

/**
 * Decode standard XML entities inside text nodes.
 * @param {string} str
 * @returns {string}
 */
function decodeXmlEntities(str) {
  return str.replace(
    /&(amp|lt|gt|quot|apos|#(\d+)|#x([0-9a-fA-F]+));/g,
    (match, name, dec, hex) => {
      if (name === 'amp') return '&';
      if (name === 'lt') return '<';
      if (name === 'gt') return '>';
      if (name === 'quot') return '"';
      if (name === 'apos') return "'";
      if (dec) return String.fromCodePoint(Number.parseInt(dec, 10));
      if (hex) return String.fromCodePoint(Number.parseInt(hex, 16));
      return match;
    }
  );
}

/**
 * Lightweight pure-JS XML tree node used in Node.js and as a resilient browser fallback.
 */
function parseXmlFallback(xml, warnings) {
  const root = { localName: '#root', children: [], text: '' };
  const stack = [root];

  const tokenRe =
    /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[\s\S]*?>|<\/([A-Za-z_][\w:.-]*)\s*>|<([A-Za-z_][\w:.-]*)((?:\s+[^<>]*?)?)(\/?)\s*>|([^<]+)/g;

  let m;
  while ((m = tokenRe.exec(xml)) !== null) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      // CDATA
      top.text += m[1];
    } else if (m[2] !== undefined) {
      // Closing tag
      const closeFull = m[2];
      const closeLocal = closeFull.includes(':')
        ? closeFull.split(':').pop()
        : closeFull;
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].localName.toLowerCase() === closeLocal.toLowerCase()) {
          stack.length = i;
          break;
        }
      }
    } else if (m[3] !== undefined) {
      // Opening or self-closing tag
      const tagFull = m[3];
      const localName = tagFull.includes(':')
        ? tagFull.split(':').pop()
        : tagFull;
      const selfClosing = m[5] === '/';
      const node = {
        localName,
        children: [],
        text: '',
      };
      top.children.push(node);
      if (!selfClosing) {
        stack.push(node);
      }
    } else if (m[6] !== undefined) {
      top.text += decodeXmlEntities(m[6]);
    }
  }

  if (stack.length > 1)
    warnings.push('This file ends early or is damaged. Some features may be missing or wrong.');
  return root;
}

/**
 * Wrap a browser DOM Node to share the same lightweight node interface.
 */
function wrapDomNode(domNode) {
  const children = [];
  let text = '';
  for (let i = 0; i < domNode.childNodes.length; i++) {
    const child = domNode.childNodes[i];
    if (child.nodeType === 1) {
      children.push(wrapDomNode(child));
    } else if (child.nodeType === 3 || child.nodeType === 4) {
      text += child.nodeValue || '';
    }
  }
  const rawName = domNode.localName || domNode.nodeName || '';
  const localName = rawName.includes(':') ? rawName.split(':').pop() : rawName;
  return { localName, children, text };
}

/**
 * Parse XML string into unified light node tree.
 */
function parseXmlTree(xmlText, warnings) {
  const clean = sanitizeKmlXml(xmlText);
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(clean, 'application/xml');
      const err = doc.getElementsByTagName('parsererror');
      if (err && err.length === 0 && doc.documentElement) {
        return {
          localName: '#root',
          children: [wrapDomNode(doc.documentElement)],
          text: '',
        };
      }
    } catch {
      // Fall through to pure-JS fallback
    }
  }
  return parseXmlFallback(clean, warnings);
}

function getDirectChild(node, nameLower) {
  for (const child of node.children) {
    if (child.localName.toLowerCase() === nameLower) return child;
  }
  return null;
}

function getDirectChildren(node, nameLower) {
  return node.children.filter(
    (c) => c.localName.toLowerCase() === nameLower
  );
}

function getAllText(node) {
  let out = node.text || '';
  for (const child of node.children) {
    out += getAllText(child);
  }
  return out;
}

function getChildText(node, nameLower) {
  const child = getDirectChild(node, nameLower);
  return child ? getAllText(child).trim() : '';
}

/**
 * Parse KML <coordinates> text ("lon,lat[,alt] lon,lat[,alt] ...") into [lon, lat] pairs.
 */
export function parseCoordinatesText(coordStr, warnings) {
  const coords = [];
  if (!coordStr) return coords;
  let text = coordStr.trim();
  // Repair "lon, lat" with a stray space, which would otherwise read as two places.
  if (/^[-+.\deE]+\s*,/.test(text))
    text = text.replace(/(^|\s)([-+.\deE]+)\s*,\s+(?=[-+.\d])/g, '$1$2,');
  const tokens = text.split(/\s+/);
  let skipped = 0;

  for (const token of tokens) {
    if (!token) continue;
    const parts = token.split(',');
    if (parts.length < 2) {
      skipped++;
      continue;
    }
    const lon = Number.parseFloat(parts[0]);
    const lat = Number.parseFloat(parts[1]);
    if (
      !Number.isFinite(lon) ||
      !Number.isFinite(lat) ||
      lat < -90 ||
      lat > 90 ||
      lon < -180 ||
      lon > 180
    ) {
      skipped++;
      continue;
    }
    coords.push([lon, lat]);
  }

  if (skipped > 0 && warnings) {
    warnings.push(`Skipped ${skipped} invalid or out-of-range coordinate tuple(s).`);
  }
  return coords;
}

/**
 * Parse <gx:Track> ("lon lat [alt]" per <gx:coord> element).
 */
function parseGxTrack(trackNode, warnings) {
  const coords = [];
  for (const child of trackNode.children) {
    if (child.localName.toLowerCase() === 'coord') {
      const parts = getAllText(child).trim().split(/\s+/);
      if (parts.length >= 2) {
        const lon = Number.parseFloat(parts[0]);
        const lat = Number.parseFloat(parts[1]);
        if (
          Number.isFinite(lon) &&
          Number.isFinite(lat) &&
          lat >= -90 &&
          lat <= 90 &&
          lon >= -180 &&
          lon <= 180
        ) {
          coords.push([lon, lat]);
        } else if (warnings) {
          warnings.push('Skipped invalid gx:coord entry.');
        }
      }
    }
  }
  return coords;
}

/**
 * Extract geometry buckets { lines, polygons, points } recursively from a geometry element.
 */
function extractGeometries(node, out, warnings) {
  const name = node.localName.toLowerCase();

  if (name === 'linestring') {
    const coordNode = getDirectChild(node, 'coordinates');
    if (coordNode) {
      const pts = parseCoordinatesText(getAllText(coordNode), warnings);
      if (pts.length >= 2) {
        out.lines.push(pts);
      } else if (pts.length === 1) {
        out.points.push(pts[0]);
      }
    }
    return;
  }

  if (name === 'linearring') {
    const coordNode = getDirectChild(node, 'coordinates');
    if (coordNode) {
      const pts = parseCoordinatesText(getAllText(coordNode), warnings);
      if (pts.length >= 2) {
          out.polygons.push(pts);
      }
    }
    return;
  }

  if (name === 'polygon') {
    const outer = getDirectChild(node, 'outerboundaryis');
    if (outer) {
      const ring = getDirectChild(outer, 'linearring');
      if (ring) {
        const coordNode = getDirectChild(ring, 'coordinates');
        if (coordNode) {
          const pts = parseCoordinatesText(getAllText(coordNode), warnings);
          if (pts.length >= 3) {
              out.holes[out.polygons.length] = node.children
                .filter(c => c.localName.toLowerCase() === 'innerboundaryis')
                .map(c => getDirectChild(c,'linearring'))
                .filter(Boolean)
                .map(c => getDirectChild(c,'coordinates'))
                .filter(Boolean)
                .map(c => parseCoordinatesText(getAllText(c), warnings))
                .filter(h => h.length >= 3);
            out.polygons.push(pts);
          }
        }
      }
    }
    // Note: innerBoundaryIs holes are enclosed within outerBoundaryIs, so outerBoundaryIs
    // alone governs the bounding polygon containment.
    return;
  }

  if (name === 'point') {
    const coordNode = getDirectChild(node, 'coordinates');
    if (coordNode) {
      const pts = parseCoordinatesText(getAllText(coordNode), warnings);
      for (const p of pts) out.points.push(p);
    }
    return;
  }

  if (name === 'track') {
    const pts = parseGxTrack(node, warnings);
    if (pts.length >= 2) {
      out.lines.push(pts);
    } else if (pts.length === 1) {
      out.points.push(pts[0]);
    }
    return;
  }

  if (name === 'multitrack') {
    for (const child of node.children) {
      if (child.localName.toLowerCase() === 'track') {
        const pts = parseGxTrack(child, warnings);
        if (pts.length >= 2) {
          out.lines.push(pts);
        } else if (pts.length === 1) {
          out.points.push(pts[0]);
        }
      }
    }
    return;
  }

  if (name === 'multigeometry') {
    for (const child of node.children) {
      extractGeometries(child, out, warnings);
    }
  }
}

/**
 * Parse a <GroundOverlay> bounding box or <gx:LatLonQuad> into a closed 4-corner ring.
 */
function parseGroundOverlay(node, warnings) {
  const latLonQuad = getDirectChild(node, 'latlonquad');
  if (latLonQuad) {
    const coordNode = getDirectChild(latLonQuad, 'coordinates');
    if (coordNode) {
      const pts = parseCoordinatesText(getAllText(coordNode), warnings);
      if (pts.length >= 3) {
        return [...pts, pts[0]];
      }
    }
  }

  const box = getDirectChild(node, 'latlonbox');
  if (!box) return null;
  const n = Number.parseFloat(getChildText(box, 'north'));
  const s = Number.parseFloat(getChildText(box, 'south'));
  const e = Number.parseFloat(getChildText(box, 'east'));
  const w = Number.parseFloat(getChildText(box, 'west'));
  const rotDeg = Number.parseFloat(getChildText(box, 'rotation') || '0');

  if (![n, s, e, w].every(Number.isFinite)) return null;

  let corners = [
    [w, s],
    [e, s],
    [e, n],
    [w, n],
  ];

  if (Number.isFinite(rotDeg) && Math.abs(rotDeg) > 1e-6) {
    const cx = (w + e) / 2;
    const cy = (s + n) / 2;
    // KML rotation is counterclockwise. Turn in units of equal length both ways.
    const rad = (rotDeg * Math.PI) / 180;
    const k = Math.cos((cy * Math.PI) / 180);
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    corners = corners.map(([x, y]) => {
      const dx = (x - cx) * k;
      const dy = y - cy;
      return [cx + (dx * cos - dy * sin) / k, cy + dx * sin + dy * cos];
    });
  }

  return [...corners, corners[0]];
}

/**
 * Resolve visibility of a KML element given parent visibility.
 */
function resolveVisibility(node, parentVisible) {
  // Everything inside a hidden folder is hidden.
  if (!parentVisible) return false;
  const visStr = getChildText(node, 'visibility');
  if (visStr === '0' || visStr.toLowerCase() === 'false') return false;
  if (visStr === '1' || visStr.toLowerCase() === 'true') return true;
  return parentVisible;
}

/**
 * Parse a single KML text document into structured features, folders, and stats.
 * @param {string} xmlText
 * @param {string} [sourceName='doc.kml']
 */
export function parseKmlText(xmlText, sourceName = 'doc.kml') {
  const features = [];
  const folderMap = new Map();
  const warnings = [];
  const tree = parseXmlTree(xmlText, warnings);
  let featureSeq = 0;
  let networkLinkCount = 0;

  function ensureFolder(folderPath) {
    const id = folderPath.join(' / ') || 'Root';
    if (!folderMap.has(id)) {
      folderMap.set(id, {
        id,
        name: folderPath[folderPath.length - 1] || 'Root',
        path: [...folderPath],
        featureCount: 0,
        visibleCount: 0,
      });
    }
    return folderMap.get(id);
  }

  function addFeature(feature) {
    features.push(feature);
    const folder = ensureFolder(feature.folderPath);
    folder.featureCount += 1;
    if (feature.visible) folder.visibleCount += 1;
  }

  function walk(node, folderPath, parentVisible) {
    const tag = node.localName.toLowerCase();

    if (tag === '#root' || tag === 'kml') {
      for (const child of node.children) {
        walk(child, folderPath, parentVisible);
      }
      return;
    }

    if (tag === 'document' || tag === 'folder') {
      const nextVisible = resolveVisibility(node, parentVisible);
      const label = getChildText(node, 'name');
      const nextPath =
        label && !(tag === 'document' && folderPath.length === 0 && label === sourceName)
          ? [...folderPath, label]
          : label && tag === 'folder'
          ? [...folderPath, label]
          : label && tag === 'document'
          ? [...folderPath, label]
          : [...folderPath];
      for (const child of node.children) {
        walk(child, nextPath, nextVisible);
      }
      return;
    }

    if (tag === 'networklink') {
      networkLinkCount++;
      return;
    }

    if (tag === 'groundoverlay') {
      const vis = resolveVisibility(node, parentVisible);
      const name = getChildText(node, 'name') || `Ground Overlay ${featureSeq + 1}`;
      const ring = parseGroundOverlay(node, warnings);
      if (ring) {
        const folderId = folderPath.join(' / ') || 'Root';
        addFeature({
          id: `${sourceName}#${++featureSeq}`,
          name,
          folderPath: [...folderPath],
          folderId,
          type: 'overlay',
          visible: vis,
          polylines: [ring],
          points: [],
          vertexCount: ring.length,
          sourceFile: sourceName,
        });
      }
      return;
    }

    if (tag === 'placemark') {
      const vis = resolveVisibility(node, parentVisible);
      const name = getChildText(node, 'name') || `Placemark ${featureSeq + 1}`;
      const folderId = folderPath.join(' / ') || 'Root';
      const buckets = { lines: [], polygons: [], points: [], holes: [] };

      for (const child of node.children) {
        extractGeometries(child, buckets, warnings);
      }

      if (buckets.lines.length > 0) {
        let vertexCount = 0;
        for (const pl of buckets.lines) vertexCount += pl.length;
        addFeature({
          id: `${sourceName}#${++featureSeq}`,
          name,
          folderPath: [...folderPath],
          folderId,
          type: 'line',
          visible: vis,
          polylines: buckets.lines,
          points: [],
          vertexCount,
          sourceFile: sourceName,
        });
      }

      if (buckets.polygons.length > 0) {
        let vertexCount = 0;
        for (const poly of buckets.polygons) vertexCount += poly.length;
        addFeature({
          id: `${sourceName}#${++featureSeq}`,
          name,
          folderPath: [...folderPath],
          folderId,
          type: 'polygon',
          visible: vis,
          polylines: buckets.polygons,
          holes: buckets.holes,
          points: [],
          vertexCount,
          sourceFile: sourceName,
        });
      }

      if (buckets.points.length > 0) {
        addFeature({
          id: `${sourceName}#${++featureSeq}`,
          name,
          folderPath: [...folderPath],
          folderId,
          type: 'point',
          visible: vis,
          polylines: [],
          points: buckets.points,
          vertexCount: buckets.points.length,
          sourceFile: sourceName,
        });
      }
      return;
    }

    // Recurse into unexpected container tags
    for (const child of node.children) {
      walk(child, folderPath, parentVisible);
    }
  }

  walk(tree, [], true);

  if (networkLinkCount > 0) {
    warnings.push(
      `Skipped ${networkLinkCount} external <NetworkLink> reference(s) (external URLs are never fetched to keep your data local).`
    );
  }

  // Deduplicate identical warnings
  const uniqueWarnings = [...new Set(warnings)];
  const stats = computeFeatureStats(features);

  return {
    features,
    folders: [...folderMap.values()],
    stats,
    warnings: uniqueWarnings,
  };
}

/**
 * Combine multiple KML documents extracted from a KMZ archive.
 * @param {Array<{ name: string, text: string }>} kmlFiles
 */
export function parseKmlDocuments(kmlFiles) {
  const allFeatures = [];
  const folderMap = new Map();
  const warnings = [];

  for (const file of kmlFiles) {
    const parsed = parseKmlText(file.text, file.name);
    for (const f of parsed.features) {
      allFeatures.push(f);
    }
    for (const folder of parsed.folders) {
      const existing = folderMap.get(folder.id);
      if (existing) {
        existing.featureCount += folder.featureCount;
        existing.visibleCount += folder.visibleCount;
      } else {
        folderMap.set(folder.id, { ...folder });
      }
    }
    for (const w of parsed.warnings) {
      warnings.push(w);
    }
  }

  return {
    features: allFeatures,
    folders: [...folderMap.values()],
    stats: computeFeatureStats(allFeatures),
    warnings: [...new Set(warnings)],
  };
}

function computeFeatureStats(features) {
  const counts = {
    total: features.length,
    line: 0,
    polygon: 0,
    point: 0,
    overlay: 0,
    hidden: 0,
    totalVertices: 0,
  };
  for (const f of features) {
    counts[f.type] = (counts[f.type] || 0) + 1;
    if (!f.visible) counts.hidden += 1;
    counts.totalVertices += f.vertexCount;
  }
  return counts;
}
