import { credit as offlineCredit } from './cells.js';
import { validateFrame, checkImage } from './frames.js';
import { buildStoredZip } from './shapefileWriter.js';
import { formatArea, formatDistance } from './geo.js';
import { formats } from './figure.js';
import { paths, reviewSections } from './workflows.js';
import { groupTable, screeningTable } from './evidence.js';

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
    '{{project}} · {{location}}\nReview area: {{area}} · {{perimeter}} perimeter',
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
  const groups =
    result?.parts?.length > 1
      ? `The site has ${result.parts.length} separate outlines. Area and perimeter are totals.${result.overlaps.length ? ' Some outlines overlap, so the total area counts shared land more than once.' : ''} `
      : '';
  const [least, most] = result
    ? [result.leastBufferMeters ?? result.effectiveBufferMeters, result.effectiveBufferMeters].map((m) =>
        formatDistance(m, p.units),
      )
    : [];
  const buffer = least === most ? most : `${least} to ${most}`;
  const hollows = result?.hollowSqMeters
    ? `Hollow areas that site features enclose, ${formatArea(result.hollowSqMeters, p.units).primary} in total, are left out of the review area. `
    : '';
  const thinned = result?.slackMeters
    ? `Site lines were simplified by up to ${formatDistance(result.slackMeters, p.units)} to draw the outline, and the buffer was checked against the original lines. `
    : '';
  const method = result
    ? `${p.mode === 'convex' ? 'Convex' : 'Tight'} fit · ${buffer} effective buffer. ${groups}${hollows}${thinned}All reference layers screened, including hidden layers. A map match does not establish an impact. No match cannot establish absence.`
    : 'No verified boundary. Screening unavailable.';
  const auto = {
    results: result && !p.layers.length ? method + '\nNo reference layers loaded.' : method,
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
        ? [
            { heading: expand(s.heading), text: expand(s.text) },
            ...reviewSections(p.review, s.kind, p.tracking !== false),
          ]
        : [
            {
              heading: expand(s.heading),
              map: s.kind === 'map',
              frozen: s.frozen,
              ratio: s.ratio,
              alt:
                s.kind === 'map' && !s.frozen
                  ? `Map figure ${p.figure.number}, ${p.figure.title}, for ${p.name}${p.location ? ', ' + p.location : ''}`
                  : `Saved map figure, ${expand(s.heading)}`,
              tables: s.kind === 'results' ? [...groupTable(p, result), ...screeningTable(p, result, hits, near)] : [],
              text: [auto[s.kind], expand(s.text)].filter(Boolean).join('\n'),
            },
          ],
    ),
  };
}

// Minimal WordprocessingML package with editable paragraphs, named styles and
// embedded figures. Never interpret project or template input as markup.
function xml(s) {
  return String(s)
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}
const styles = ({ font, accent }) => {
  const color = accent.slice(1);
  const style = (id, name, paragraph, run, base = 'Normal') =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="${base}"/><w:next w:val="Normal"/><w:qFormat/><w:pPr>${paragraph}</w:pPr><w:rPr>${run}</w:rPr></w:style>`;
  const heading = (level, size) =>
    style(
      'Heading' + level,
      'heading ' + level,
      `<w:keepNext/><w:keepLines/><w:spacing w:before="${level === 1 ? 260 : 180}" w:after="80"/><w:outlineLvl w:val="${level - 1}"/>`,
      `<w:b/><w:color w:val="${color}"/><w:sz w:val="${size}"/>`,
    );
  return `<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${xml(font)}" w:hAnsi="${xml(font)}" w:cs="${xml(font)}"/><w:sz w:val="22"/><w:lang w:val="en-US"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:before="60" w:after="100"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${style('Title', 'Title', '<w:keepNext/><w:spacing w:before="120" w:after="100"/>', `<w:b/><w:color w:val="${color}"/><w:sz w:val="40"/>`)}${heading(1, 28)}${heading(2, 23)}${style('Details', 'Details', '<w:keepNext/><w:spacing w:before="0" w:after="60"/>', '<w:color w:val="56656A"/><w:sz w:val="19"/>')}${style('Notice', 'Notice', '', '<w:color w:val="56656A"/><w:sz w:val="19"/>')}${style('TableText', 'Table Text', '<w:spacing w:before="40" w:after="40"/>', '<w:sz w:val="19"/>')}${style('Footer', 'footer', '<w:tabs><w:tab w:val="right" w:pos="9360"/></w:tabs>', '<w:color w:val="56656A"/><w:sz w:val="18"/>')}</w:styles>`;
};
export function wordFile(doc, png, ratio, logo) {
  const main = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const packageRel = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml';
  const files = [];
  function add(name, data) {
    files.push({ name, data: typeof data === 'string' ? new TextEncoder().encode(data) : data });
  }
  add(
    '[Content_Types].xml',
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="${type}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
  );
  add(
    '_rels/.rels',
    `<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="${packageRel}/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`,
  );
  // Title only. The file never names the author or the computer.
  add(
    'docProps/core.xml',
    `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xml(doc.title)}</dc:title></cp:coreProperties>`,
  );
  add('word/styles.xml', styles(doc));
  const media = [];
  function register(bytes, aspect, width, alt) {
    if (!bytes) throw Error('Missing figure image.');
    const id = media.length + 1;
    add(`word/media/image${id}.png`, bytes);
    media.push(`<Relationship Id="rId${id}" Type="${rel}/image" Target="media/image${id}.png"/>`);
    return drawing(id, aspect, width, alt);
  }
  function illustration(s) {
    const bytes = s.frozen ? Uint8Array.from(atob(s.frozen.split(',')[1]), (c) => c.charCodeAt(0)) : png;
    return register(bytes, s.frozen ? s.ratio : ratio, 5715000, s.alt);
  }
  function paragraph(s, style = '', bold = false) {
    return s
      .split('\n')
      .map(
        (line) =>
          `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ''}<w:r>${bold ? '<w:rPr><w:b/></w:rPr>' : ''}<w:t xml:space="preserve">${xml(line)}</w:t></w:r></w:p>`,
      )
      .join('');
  }
  function drawing(id, aspect, width, alt = 'Figure') {
    const dims = `cx="${width}" cy="${Math.round(width / aspect)}"`;
    const description = xml(alt).replaceAll('"', '&quot;');
    return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent ${dims}/><wp:docPr id="${id}" name="Figure ${id}" descr="${description}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${id}" name="Figure ${id}" descr="${description}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rId${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext ${dims}/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  }
  function table({ rows, widths = rows[0].map(() => 100 / rows[0].length) }) {
    const twips = widths.map((share) => Math.floor((9360 * share) / 100));
    const borders = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="single" w:sz="5" w:space="0" w:color="CBD6D2"/>`)
      .join('');
    const grid = twips.map((w) => `<w:gridCol w:w="${w}"/>`).join('');
    const lines = rows
      .map(
        (row, i) =>
          `<w:tr><w:trPr><w:cantSplit/>${i ? '' : '<w:tblHeader/>'}</w:trPr>` +
          row
            .map(
              (cell, j) =>
                `<w:tc><w:tcPr><w:tcW w:w="${twips[j]}" w:type="dxa"/>${i && j ? '' : '<w:shd w:val="clear" w:color="auto" w:fill="EDF3F1"/>'}</w:tcPr>${paragraph(cell, 'TableText', !i || !j)}</w:tc>`,
            )
            .join('') +
          '</w:tr>',
      )
      .join('');
    return `<w:tbl><w:tblPr><w:tblW w:w="9360" w:type="dxa"/><w:tblBorders>${borders}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${lines}</w:tbl><w:p/>`;
  }
  const item = ({ title, status, text, source }) =>
    paragraph(title, 'Heading2') +
    (status ? paragraph(status, 'Details') : '') +
    paragraph(text) +
    (source ? paragraph(source, 'Notice') : '');
  const body =
    (logo
      ? register(logo.bytes, logo.aspect, Math.round(Math.min(1470000, 640000 * logo.aspect)), 'Logo')
      : '') +
    paragraph(doc.title, 'Title') +
    paragraph(doc.notice, 'Notice') +
    doc.sections
      .map(
        (s) =>
          paragraph(s.heading, 'Heading1') +
          (s.map ? illustration(s) : '') +
          (s.text ? paragraph(s.text) : '') +
          (s.items || []).map(item).join('') +
          (s.tables || []).map(table).join(''),
      )
      .join('');
  const pageField = (name) =>
    `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${name} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
  const words = (s) => `<w:r><w:t xml:space="preserve">${xml(s)}</w:t></w:r>`;
  add(
    'word/footer1.xml',
    `<w:ftr xmlns:w="${main}"><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr>${words(doc.title)}<w:r><w:tab/></w:r>${words('Page ')}${pageField('PAGE')}${words(' of ')}${pageField('NUMPAGES')}</w:p></w:ftr>`,
  );
  add(
    'word/_rels/document.xml.rels',
    `<Relationships xmlns="${packageRel}"><Relationship Id="rStyles" Type="${rel}/styles" Target="styles.xml"/><Relationship Id="rFooter" Type="${rel}/footer" Target="footer1.xml"/>${media.join('')}</Relationships>`,
  );
  add(
    'word/document.xml',
    `<w:document xmlns:w="${main}" xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:footerReference w:type="default" r:id="rFooter"/><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1440" w:bottom="1080" w:left="1440" w:header="720" w:footer="500" w:gutter="0"/></w:sectPr></w:body></w:document>`,
  );
  return buildStoredZip(files);
}
