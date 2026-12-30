import { credit as offlineCredit } from './cells.js';
import { buildStoredZip } from './shapefileWriter.js';
import { formatArea, formatDistance } from './geo.js';
import { figureOf, templateOf } from './figures.js';
import { fonts } from './templates.js';
import { paths, reviewSections } from './workflows.js';
import { leftOut } from './layers.js';
import { groupTable, screeningTable } from './evidence.js';

export const kinds = {
  text: 'Narrative',
  map: 'Figure',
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
  return {
    title,
    font: 'Calibri',
    accent: '#165647',
    date: new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' }),
    sections: sections[type],
  };
}
export function validateDoc(doc) {
  const text = (v) => typeof v === 'string';
  if (
    !doc ||
    !Array.isArray(doc.sections) ||
    !text(doc.title) ||
    (doc.font !== undefined && !fonts.includes(doc.font)) ||
    (doc.accent !== undefined && !/^#[0-9a-f]{6}$/i.test(doc.accent)) ||
    ['date', 'logo'].some((k) => doc[k] !== undefined && !text(doc[k])) ||
    doc.sections.some(
      (s) =>
        !s ||
        !Object.hasOwn(kinds, s.kind) ||
        !text(s.heading) ||
        !text(s.text) ||
        (s.figure !== undefined && !text(s.figure)),
    )
  )
    throw Error('Invalid document.');
}
// A document to reuse in another project. Its figures stay behind, and ids mean
// something else there, so a figure named in the text has to be chosen again.
const reference = /\{\{figure:(\w+)\}\}/g;
const forgetFigures = (sections) =>
  sections.map(({ heading, kind, text }) => ({
    heading: heading.replace(reference, '{{figure:none}}'),
    kind,
    text: text.replace(reference, '{{figure:none}}'),
  }));
export function documentTemplate({ title, font, accent, sections }) {
  return {
    format: 'review-document-template',
    version: 1,
    doc: { title, font, accent, sections: forgetFigures(sections) },
  };
}
export function readDocumentTemplate(data) {
  if (data?.format !== 'review-document-template')
    throw Error(
      data?.format === 'review-figure-template'
        ? 'This is a figure template. Import it from Figure templates on the Figures page.'
        : 'This is not a document template from this version of the app.',
    );
  validateDoc(data.doc);
  return { ...draft('blank'), ...data.doc, sections: forgetFigures(data.doc.sections) };
}

// Text can name a figure as {{figure:f3}}, which always shows its current number.
export const lostFigures = (p) =>
  p.doc.sections.filter(
    (s) =>
      (s.kind === 'map' && !figureOf(p, s.figure)) ||
      [...(s.heading + s.text).matchAll(reference)].some(([, id]) => !figureOf(p, id)),
  );
// The figures a document places, in the order they appear.
export const placedFigures = (p) => [
  ...new Set(p.doc.sections.filter((s) => s.kind === 'map' && figureOf(p, s.figure)).map((s) => s.figure)),
];
function mapSources(p) {
  const placed = placedFigures(p).map((id) => figureOf(p, id));
  const live = placed.filter((f) => !f.image && f.view && templateOf(p, f)?.elements.some((e) => e.type === 'map'));
  const pictures = placed.filter((f) => f.image).map((f) => f.image.source);
  const bases = new Set(placed.length ? live.map((f) => f.show.base) : [p.base]);
  const line = (base) =>
    base === 'raster'
      ? p.raster.source
      : offlineCredit(p, base) ||
        'Basemap: ' +
          {
            overview: 'US overview · US Census Bureau and Natural Earth · generalized',
            sample: 'USGS Topo',
            grid: 'Coordinate grid',
          }[base];
  return [...[...bases].map(line), ...new Set(pictures)].filter(Boolean);
}

export function compile(p, result, hits, near = []) {
  const vars = {
    project: p.name,
    location: p.location,
    date: p.doc.date || '',
    area: result ? formatArea(result.areaSqMeters, p.units).primary : 'Unavailable',
    perimeter: result ? formatDistance(result.perimeterMeters, p.units) : 'Unavailable',
  };
  const expand = (s, own = {}) => {
    const all = { ...vars, ...own };
    return s
      .replace(reference, (_, id) => figureOf(p, id)?.number ?? '[figure removed]')
      .replace(/\{\{(\w+)\}\}/g, (raw, k) => (Object.hasOwn(all, k) ? all[k] : raw));
  };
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
    ? `${p.mode === 'convex' ? 'Convex' : 'Tight'} fit · ${buffer} effective buffer. ${groups}${hollows}${thinned}All reference layers screened, including hidden layers${p.layers.some(leftOut) ? ', except the features that the results name as left out' : ''}. A map match does not establish an impact. No match cannot establish absence.`
    : 'No verified boundary. Screening unavailable.';
  const auto = {
    results: result && !p.layers.length ? method + '\nNo reference layers loaded.' : method,
    sources: [
      p.file,
      ...mapSources(p),
      ...p.layers.map((l) => l.name + ' — ' + l.source),
    ].join('\n'),
  };
  return {
    font: p.doc.font || 'Calibri',
    accent: p.doc.accent || '#165647',
    title: expand(p.doc.title),
    notice:
      (p.sample ? 'Sample project · Illustrative overlays only. ' : '') +
      'Working draft for review. Confirm requirements with the lead agency.',
    sections: p.doc.sections.flatMap((s) => {
      if (Object.hasOwn(paths, s.kind))
        return [
          { heading: expand(s.heading), text: expand(s.text) },
          ...reviewSections(p.review, s.kind, p.tracking !== false),
        ];
      const f = s.kind === 'map' && figureOf(p, s.figure);
      const own = f ? { figure: f.number, title: f.title } : {};
      return [
        {
          heading: expand(s.heading, own),
          map: s.kind === 'map',
          ...(f && {
            figure: f.id,
            alt: `Figure ${f.number}, ${f.title}, for ${p.name}${p.location ? ', ' + p.location : ''}`,
          }),
          tables: s.kind === 'results' ? [...groupTable(p, result), ...screeningTable(p, result, hits, near)] : [],
          text: [auto[s.kind], expand(s.text, own)].filter(Boolean).join('\n'),
        },
      ];
    }),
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
// Letter pages in twips, with an inch at each side and less above and below.
const page = { short: 12240, long: 15840, side: 1440, top: 1080 };
const emu = (twips) => twips * 635;
// `pictures` holds, for each figure, { bytes, ratio } or { error }. A wide figure
// gets a landscape page of its own, so its text stays readable.
export function wordFile(doc, pictures = {}, logo) {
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
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="${type}.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="${type}.styles+xml"/><Override PartName="/word/footer1.xml" ContentType="${type}.footer+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`,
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
    const file = `media/image${id}.${bytes[0] === 0xff && bytes[1] === 0xd8 ? 'jpg' : 'png'}`;
    add('word/' + file, bytes);
    media.push(`<Relationship Id="rId${id}" Type="${rel}/image" Target="${file}"/>`);
    return drawing(id, aspect, width, alt);
  }
  const isWide = (s) => s.map && pictures[s.figure]?.ratio > 1.1;
  function illustration(s) {
    const made = pictures[s.figure];
    if (!made?.bytes)
      return paragraph(`[${s.figure ? `This figure could not be drawn. ${made?.error || ''}`.trim() : 'No figure chosen for this section.'}]`, 'Notice');
    const [across, down] = isWide(s)
      ? [page.long - 2 * page.top, page.short - 2 * page.top - 900]
      : [page.short - 2 * page.side, page.long - 2 * page.top - 1400];
    return register(made.bytes, made.ratio, Math.round(Math.min(emu(across), emu(down) * made.ratio)), s.alt);
  }
  const layout = (wide) => {
    const [w, h, side] = wide ? [page.long, page.short, page.top] : [page.short, page.long, page.side];
    return `<w:sectPr><w:footerReference w:type="default" r:id="rFooter"/><w:pgSz w:w="${w}" w:h="${h}"${wide ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="1080" w:right="${side}" w:bottom="1080" w:left="${side}" w:header="720" w:footer="500" w:gutter="0"/></w:sectPr>`;
  };
  // Word puts the page setup of a part in the paragraph that ends it.
  const endPart = (wide) => `<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>${layout(wide)}</w:pPr></w:p>`;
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
      .map((s, i) => {
        const wide = isWide(s),
          before = i > 0 && isWide(doc.sections[i - 1]),
          last = i === doc.sections.length - 1;
        return (
          (wide && !before ? endPart(false) : '') +
          paragraph(s.heading, 'Heading1') +
          (s.map ? illustration(s) : '') +
          (s.text ? paragraph(s.text) : '') +
          (s.items || []).map(item).join('') +
          (s.tables || []).map(table).join('') +
          (wide && !last ? endPart(true) : '')
        );
      })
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
    `<w:document xmlns:w="${main}" xmlns:r="${rel}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}${layout(doc.sections.length > 0 && isWide(doc.sections.at(-1)))}</w:body></w:document>`,
  );
  return buildStoredZip(files);
}
