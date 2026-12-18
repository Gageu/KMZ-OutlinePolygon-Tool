import { credit as offlineCredit } from './cells.js';
import { validateFrame, checkImage } from './frames.js';
import { buildStoredZip } from './shapefileWriter.js';
import { formatArea, formatDistance } from './geo.js';
import { formats } from './figure.js';
import { paths, reviewSections } from './workflows.js';
import { summary } from './evidence.js';

export const kinds = {
  text: 'Narrative',
  map: 'Map figure',
  results: 'Screening results',
  sources: 'Layer sources',
  ...paths,
};
const block = (heading, kind = 'text', text = '') => ({ heading, kind, text });
const figures = () => [
  block('Project map', 'map'),
  block('Screening observations', 'results'),
  block('Data sources', 'sources'),
];
export function draft(type = 'memo') {
  const title = {
    memo: 'Environmental review memo',
    sepa: 'SEPA checklist notes',
    nepa: 'NEPA scoping notes',
    blank: 'Untitled document',
  }[type];
  const intro = block(
    'Project overview',
    'text',
    '{{project}} · {{location}}\nReview boundary: {{area}} · {{perimeter}} perimeter',
  );
  const sections = {
    memo: [intro, ...figures(), block('Next steps')],
    sepa: [
      block('A. Proposal and lead agency', 'text', '{{project}} · {{location}}'),
      block('Project map', 'map'),
      ...[
        'Earth',
        'Air',
        'Water',
        'Plants',
        'Animals',
        'Energy and natural resources',
        'Environmental health',
        'Land and shoreline use',
        'Housing',
        'Aesthetics',
        'Light and glare',
        'Recreation',
        'Historic and cultural preservation',
        'Transportation',
        'Public services',
        'Utilities',
      ].map((t, i) => block(`B.${i + 1}  ${t}`)),
      block('Nonproject considerations, if applicable'),
      ...figures().slice(1),
    ],
    nepa: [
      intro,
      block('Federal action and agency procedures'),
      block('Purpose and need'),
      block('Alternatives, including no action'),
      ...figures(),
      block('Affected environment and potential effects'),
      block('Mitigation, consultation and public involvement'),
      block('Open questions for the lead agency'),
    ],
    blank: [block('Introduction')],
  };
  return { title, sections: sections[type] };
}
export function validateTemplate({ doc, figure }) {
  validateFrame(figure?.frame);
  checkImage(figure?.logo);
  checkImage(figure?.background);
  checkImage(figure?.inset);
  if (Array.isArray(doc?.sections))
    for (const s of doc.sections) {
      if (s.frozen !== undefined) {
        checkImage(s.frozen);
        if (
          !s.frozen.startsWith('data:image/png;') ||
          !Number.isFinite(s.ratio) ||
          s.ratio < 0.5 ||
          s.ratio > 2
        )
          throw Error('Invalid saved figure.');
      }
    }
  if (
    !doc ||
    !Array.isArray(doc.sections) ||
    typeof doc.title !== 'string' ||
    doc.sections.some(
      (s) =>
        !s || !Object.hasOwn(kinds, s.kind) || typeof s.heading !== 'string' || typeof s.text !== 'string',
    ) ||
    !figure ||
    !Object.hasOwn(formats, figure.format) ||
    ['title', 'number', 'date', 'credit'].some((k) => typeof figure[k] !== 'string')
  )
    throw Error('Invalid review template.');
}

export function compile(p, result, hits, near = []) {
  const vars = {
    project: p.name,
    location: p.location,
    date: p.figure.date,
    figure: p.figure.number,
    area: result ? formatArea(result.areaSqMeters, p.units).primary : 'Unavailable',
    perimeter: result ? formatDistance(result.perimeterMeters, p.units) : 'Unavailable',
  };
  const expand = (s) => s.replace(/\{\{(\w+)\}\}/g, (raw, k) => (Object.hasOwn(vars, k) ? vars[k] : raw));
  const rows = p.layers.map(
    (l, i) => `${l.name} — ${summary(p, i, result, hits, near)}${l.notes ? '\n' + l.notes : ''}`,
  );
  const method = result
    ? `${p.mode === 'convex' ? 'Convex' : 'Tight'} fit · ${formatDistance(result.effectiveBufferMeters, p.units)} effective buffer. All reference layers screened, including hidden layers. A map match does not establish an impact. No match cannot establish absence.`
    : 'No verified boundary. Screening unavailable.';
  const auto = {
    results: result ? [method, ...(rows.length ? rows : ['No reference layers loaded.'])].join('\n') : method,
    sources: [
      p.file,
      p.plate
        ? p.plateSource
        : p.base === 'raster'
          ? p.raster.source
          : offlineCredit(p) ||
            'Basemap: ' +
              {
                overview: 'US overview · US Census Bureau and Natural Earth · generalized',
                sample: 'USGS Topo',
                grid: 'Coordinate grid',
                topo: 'USGS Topo',
                osm: '© OpenStreetMap contributors · https://openstreetmap.org/copyright',
              }[p.base],
      ...p.layers.map((l) => l.name + ' — ' + l.source),
    ].join('\n'),
  };
  return {
    font: p.figure.frame?.font || 'Calibri',
    accent: p.figure.frame?.accent || '#165647',
    title: expand(p.doc.title),
    notice:
      (p.sample ? 'Sample project · Illustrative overlays only. ' : '') +
      'Working draft for review. Confirm requirements with the lead agency.',
    sections: p.doc.sections.flatMap((s) =>
      Object.hasOwn(paths, s.kind)
        ? [{ heading: expand(s.heading), text: expand(s.text) }, ...reviewSections(p.review, s.kind)]
        : [
            {
              heading: expand(s.heading),
              map: s.kind === 'map',
              frozen: s.frozen,
              ratio: s.ratio,
              text: [auto[s.kind], expand(s.text)].filter(Boolean).join('\n'),
            },
          ],
    ),
  };
}

// Minimal WordprocessingML package with editable paragraphs and an optional
// embedded figure. Never interpret project or template input as markup.
function xml(s) {
  return String(s)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
export function wordFile(doc, png, ratio, logo) {
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const related = (type, target) =>
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/${type}" Target="${target}"/></Relationships>`;
  const files = [];
  function add(name, data) {
    files.push({ name, data: typeof data === 'string' ? new TextEncoder().encode(data) : data });
  }
  add(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
  );
  add('_rels/.rels', related('officeDocument', 'word/document.xml'));
  const media = [];
  function register(bytes, aspect, width) {
    if (!bytes) throw Error('Missing figure image.');
    const id = media.length + 1;
    add(`word/media/image${id}.png`, bytes);
    media.push(`<Relationship Id="rId${id}" Type="${rel}/image" Target="media/image${id}.png"/>`);
    return drawing(id, aspect, width);
  }
  function illustration(s) {
    const bytes = s.frozen ? Uint8Array.from(atob(s.frozen.split(',')[1]), (c) => c.charCodeAt(0)) : png;
    return register(bytes, s.frozen ? s.ratio : ratio, 5715000);
  }
  function paragraph(s, size = 22) {
    return s
      .split('\n')
      .map(
        (line) =>
          `<w:p><w:pPr>${size > 22 ? '<w:keepNext/>' : ''}<w:spacing w:before="${size > 22 ? 220 : 60}" w:after="100"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="${xml(doc.font)}" w:hAnsi="${xml(doc.font)}"/>${size > 22 ? '<w:b/><w:color w:val="' + xml(doc.accent.slice(1)) + '"/>' : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(line)}</w:t></w:r></w:p>`,
      )
      .join('');
  }
  function drawing(id, aspect, width) {
    const dims = `cx="${width}" cy="${Math.round(width / aspect)}"`;
    return `<w:p><w:r><w:drawing><wp:inline><wp:extent ${dims}/><wp:docPr id="${id}" name="Figure ${id}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Map"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${dims}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  }
  function table(rows) {
    const width = Math.floor(9360 / rows[0].length);
    const borders = ['top', 'bottom', 'left', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="single" w:sz="5" w:color="CBD6D2"/>`)
      .join('');
    const grid = rows[0].map(() => `<w:gridCol w:w="${width}"/>`).join('');
    const lines = rows
      .map(
        (row, i) =>
          '<w:tr>' +
          (i ? '' : '<w:trPr><w:tblHeader/></w:trPr>') +
          row
            .map(
              (cell, j) =>
                `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${i && j ? '' : '<w:shd w:fill="EDF3F1"/>'}</w:tcPr>${paragraph(cell, 20)}</w:tc>`,
            )
            .join('') +
          '</w:tr>',
      )
      .join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${lines}</w:tbl><w:p/>`;
  }
  const body =
    (logo ? register(logo.bytes, logo.aspect, Math.round(Math.min(1470000, 640000 * logo.aspect))) : '') +
    paragraph(doc.title, 40) +
    paragraph(doc.notice, 19) +
    doc.sections
      .map(
        (s) =>
          paragraph(s.heading, 28) +
          (s.map ? illustration(s) : '') +
          paragraph(s.text) +
          (s.tables || []).map(table).join(''),
      )
      .join('');
  if (media.length)
    add(
      'word/_rels/document.xml.rels',
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${media.join('')}</Relationships>`,
    );
  add(
    'word/document.xml',
    `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1440" w:bottom="1080" w:left="1440"/></w:sectPr></w:body></w:document>`,
  );
  return buildStoredZip(files);
}
