// Figure templates: the sheet, the layout and the fields to fill in. Positions are
// in inches from the top left of the sheet, and text and lines are in points. The
// list of elements is also the drawing order, so later ones sit on top.
import { validateImages } from './images.js';

export const templateFormat = 'review-figure-template';
export const fonts = ['Arial', 'Calibri', 'Georgia', 'Times New Roman', 'Verdana', 'Segoe UI'];
export const sheets = {
  'Letter landscape': [11, 8.5],
  'Letter portrait': [8.5, 11],
  'Tabloid landscape': [17, 11],
  'Tabloid portrait': [11, 17],
  'Legal landscape': [14, 8.5],
};
export const elementTypes = {
  map: 'Map',
  text: 'Text',
  legend: 'Legend',
  sources: 'Map sources',
  image: 'Image',
  box: 'Box',
  line: 'Line',
};
export const fieldTypes = { line: 'One line', paragraph: 'Paragraph', image: 'Image' };
export const fieldScopes = { figure: 'Each figure', project: 'Same on all figures' };
// Always available in text, without a field in the template.
export const builtIns = {
  title: 'Figure title',
  figure: 'Figure number',
  project: 'Project name',
  location: 'Project location',
};
const today = 'today';
export const tokens = (text) => [...String(text).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]);
export const sheetName = ([w, h]) =>
  Object.entries(sheets).find(([, s]) => s[0] === w && s[1] === h)?.[0] || `${w} × ${h} in`;

const isNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isColor = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);
const isFlag = (v) => typeof v === 'boolean';
const oneOf = (...values) => (v) => values.includes(v);
const round = (v) => Math.round(v * 1000) / 1000;
const show = (v) => (typeof v === 'string' ? `"${v.length > 30 ? v.slice(0, 29) + '…' : v}"` : JSON.stringify(v));

// What each kind of element can hold, besides its position. Each has a test and
// the words for what is expected.
const size = [(v) => isNumber(v) && v >= 5 && v <= 96, 'a text size from 5 to 96 points'];
const color = [isColor, 'a hex color such as "#163b57"'];
const align = [oneOf('left', 'center', 'right'), '"left", "center" or "right"'];
const weight = [(v) => isNumber(v) && v >= 0 && v <= 20, 'a line width from 0 to 20 points'];
const yesNo = [isFlag, 'true or false'];
const own = {
  map: {
    scaleBar: yesNo,
    northArrow: yesNo,
    basemap: [oneOf('overview', 'grid'), '"overview" or "grid"'],
    startMiles: [(v) => isNumber(v) && v > 0 && v <= 3000, 'a distance in miles, up to 3000'],
  },
  text: {
    text: [(v) => typeof v === 'string', 'text'],
    size,
    bold: yesNo,
    align,
    valign: [oneOf('top', 'middle', 'bottom'), '"top", "middle" or "bottom"'],
    color,
  },
  legend: {
    columns: [(v) => Number.isInteger(v) && v > 0 && v <= 6, 'a whole number from 1 to 6'],
    size,
    grow: yesNo,
  },
  sources: { size, align, color },
  image: {
    field: [(v) => typeof v === 'string', 'the key of an image field'],
    image: [(v) => typeof v === 'string', 'the name of a picture in "images"'],
    fit: [oneOf('contain', 'cover'), '"contain" or "cover"'],
  },
  box: { color, fill: color, weight },
  line: { color, weight },
};
const common = ['id', 'type', 'x', 'y', 'w', 'h'];

export function describe(el, i) {
  const kind = elementTypes[el?.type] || 'unknown type';
  const what = el?.type === 'text' && typeof el.text === 'string' ? ` ${show(el.text)}` : '';
  const at = isNumber(el?.x) && isNumber(el?.y) ? ` at ${round(el.x)}, ${round(el.y)} in` : '';
  return `Element ${i + 1} (${kind}${what}${at})`;
}

// A template name that is free and not too long, such as "Site plan copy 2".
export function freeName(p, base, suffix = '') {
  for (let n = 1; ; n++) {
    const end = suffix + (n > 1 ? ' ' + n : '');
    const name = base.slice(0, 60 - end.length).trimEnd() + end;
    if (!p.templates.some((t) => t.name.toLowerCase() === name.toLowerCase())) return name;
  }
}
// The {{names}} in a text that nothing in the template fills in.
export const unknownNames = (t, text) =>
  tokens(text).filter(
    (key) => !Object.hasOwn(builtIns, key) && key !== today && !t.fields.some((f) => f.key === key && f.type !== 'image'),
  );

function readFields(data, must, check) {
  const fields = [];
  if (data.fields !== undefined && !Array.isArray(data.fields)) must.push('"fields" must be a list.');
  const listed = Array.isArray(data.fields) ? data.fields : [];
  if (listed.length > 40) must.push(`A template can have 40 fields. This one has ${listed.length}.`);
  listed.forEach((f, i) => {
    const label = `Field ${i + 1}${typeof f?.key === 'string' ? ` (${show(f.key)})` : ''}`;
    if (!f || typeof f !== 'object') return must.push(`${label} must be an object.`);
    if (typeof f.key !== 'string' || !/^[a-z]\w{0,39}$/i.test(f.key))
      must.push(`${label} needs a "key" of letters, digits and underscores that starts with a letter.`);
    else if (Object.hasOwn(builtIns, f.key) || f.key === today)
      must.push(`${label} uses a name that is built in. Remove the field and keep {{${f.key}}} in the text.`);
    else if (fields.some((x) => x.key === f.key)) must.push(`${label} repeats a key. Use each key once.`);
    if (typeof f.label !== 'string' || !f.label.trim())
      must.push(`${label} needs a "label" for the person filling it in.`);
    const type = f.type ?? 'line',
      scope = f.scope ?? 'figure';
    if (!Object.hasOwn(fieldTypes, type))
      must.push(`${label} has type ${show(type)}. Use "line", "paragraph" or "image".`);
    if (!Object.hasOwn(fieldScopes, scope)) must.push(`${label} has scope ${show(scope)}. Use "figure" or "project".`);
    for (const key of ['help', 'default'])
      if (f[key] !== undefined && typeof f[key] !== 'string') must.push(`${label} needs text for "${key}".`);
    if (f.required !== undefined && !isFlag(f.required)) must.push(`${label} needs true or false for "required".`);
    if (type === 'image' && f.default) check.push(`${label} is an image, so its default is ignored.`);
    for (const key of Object.keys(f))
      if (!['key', 'label', 'type', 'scope', 'help', 'default', 'required'].includes(key))
        check.push(`${label}: "${key}" is not part of the format and is ignored.`);
    fields.push({
      key: String(f.key),
      label: String(f.label ?? '').trim().slice(0, 60),
      type,
      scope,
      ...(typeof f.help === 'string' && f.help.trim() && { help: f.help.trim() }),
      ...(typeof f.default === 'string' && f.default && type !== 'image' && { default: f.default }),
      ...(f.required === true && { required: true }),
    });
  });
  return fields;
}

function checkPlace(el, label, sheet, must, check) {
  const missing = ['x', 'y', 'w', 'h'].filter((k) => !isNumber(el[k]));
  if (missing.length)
    return must.push(`${label} needs a number in inches for ${missing.map((k) => `"${k}"`).join(', ')}.`);
  const flat = el.type === 'line';
  if (el.x < 0 || el.y < 0 || el.w < 0 || el.h < 0) must.push(`${label} has a negative position or size.`);
  else if (flat ? !(el.w || el.h) : !(el.w > 0 && el.h > 0)) must.push(`${label} has no size.`);
  else if (el.type === 'map' && (el.w < 2 || el.h < 2)) must.push(`${label} must be at least 2 × 2 inches.`);
  if (sheet && (el.x + el.w > sheet[0] + 0.01 || el.y + el.h > sheet[1] + 0.01))
    must.push(
      `${label} runs off the sheet. It ends at ${round(el.x + el.w)}, ${round(el.y + el.h)} in, and the sheet is ${sheet[0]} × ${sheet[1]} in.`,
    );
  if (flat && el.w && el.h) check.push(`${label} is a diagonal line. Set "w" or "h" to 0 for a straight one.`);
}

// Read a template and report everything wrong with it at once. `must` stops the
// template from being used. `check` lists what probably needs a second look.
export function checkTemplate(data) {
  const must = [],
    check = [];
  if (!data || typeof data !== 'object' || Array.isArray(data))
    return { must: ['The file must hold one JSON object.'], check, template: null };
  if (data.figure && data.doc) {
    must.push(
      'This template is from an earlier version of the app. Copy the guide for an agent and ask it to rewrite this file.',
    );
    return { must, check, template: null };
  }
  if (data.format !== undefined && data.format !== templateFormat)
    must.push(`"format" must be "${templateFormat}", not ${show(data.format)}.`);
  if (data.version !== undefined && data.version !== 1) must.push(`"version" must be 1, not ${show(data.version)}.`);
  const known = ['format', 'version', 'id', 'name', 'sheet', 'font', 'color', 'fields', 'elements', 'images', 'note'];
  for (const key of Object.keys(data))
    if (!known.includes(key)) check.push(`"${key}" is not part of the format and is ignored.`);
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) must.push('"name" is missing. Give the template a short name.');
  else if (name.length > 60) must.push('"name" is longer than 60 characters.');
  const { width, height } = data.sheet || {};
  const sheet = [width, height].every((v) => isNumber(v) && v >= 4 && v <= 36) ? [width, height] : null;
  if (!sheet)
    must.push('"sheet" needs a "width" and "height" from 4 to 36 inches, such as { "width": 11, "height": 8.5 }.');
  if (data.font !== undefined && !fonts.includes(data.font))
    must.push(`"font" ${show(data.font)} is not available. Use one of: ${fonts.join(', ')}.`);
  if (data.color !== undefined && !isColor(data.color)) must.push('"color" must be a hex color such as "#163b57".');

  const fields = readFields(data, must, check);
  const elements = [];
  const list = Array.isArray(data.elements) ? data.elements : [];
  if (!list.length) must.push('"elements" must list what is on the sheet.');
  if (list.length > 80) must.push(`A sheet can have 80 elements. This one has ${list.length}.`);
  const used = new Set(),
    ids = new Set(),
    count = {};
  list.forEach((el, i) => {
    const label = describe(el, i);
    if (!el || typeof el !== 'object') return must.push(`${label} must be an object.`);
    if (!Object.hasOwn(elementTypes, el.type))
      return must.push(`${label} has type ${show(el.type)}. Use one of: ${Object.keys(elementTypes).join(', ')}.`);
    count[el.type] = (count[el.type] || 0) + 1;
    checkPlace(el, label, sheet, must, check);
    let id = typeof el.id === 'string' && /^\w{1,40}$/.test(el.id) ? el.id : '';
    for (let n = i + 1; !id || ids.has(id); n++) id = 'e' + n;
    ids.add(id);
    const out = { id, type: el.type, x: round(el.x), y: round(el.y), w: round(el.w), h: round(el.h) };
    for (const [key, value] of Object.entries(el)) {
      if (common.includes(key)) continue;
      const rule = Object.hasOwn(own[el.type], key) && own[el.type][key];
      if (!rule) check.push(`${label}: "${key}" does not apply to this element and is ignored.`);
      else if (!rule[0](value)) must.push(`${label} needs ${rule[1]} for "${key}", not ${show(value)}.`);
      else out[key] = value;
    }
    if (el.type === 'text') {
      if (el.text === undefined) must.push(`${label} needs "text".`);
      for (const key of tokens(el.text ?? '')) {
        used.add(key);
        if (Object.hasOwn(builtIns, key) || key === today) continue;
        const field = fields.find((f) => f.key === key);
        if (!field) must.push(`${label} uses {{${key}}}, but there is no field with that key.`);
        else if (field.type === 'image')
          must.push(`${label} uses {{${key}}}, which is an image. Place it with an image element.`);
      }
    }
    if (el.type === 'image') {
      if (el.field !== undefined) {
        used.add(el.field);
        delete out.image;
        const field = fields.find((f) => f.key === el.field);
        if (!field) must.push(`${label} uses field ${show(el.field)}, but there is no field with that key.`);
        else if (field.type !== 'image')
          must.push(`${label} uses field ${show(el.field)}, which is not an image field.`);
      } else if (el.image === undefined || (data.images && !Object.hasOwn(data.images, el.image)))
        check.push(`${label} has no picture yet. Choose one in the layout editor, or give it an image field.`);
    }
    elements.push(out);
  });
  for (const [type, one] of [
    ['map', 'map'],
    ['legend', 'legend'],
    ['sources', 'map sources line'],
  ])
    if (count[type] > 1) must.push(`A sheet can have one ${one}. This one has ${count[type]}.`);
  if (count.map && !count.sources)
    must.push('A sheet with a map needs a "sources" element, so the map data is credited.');
  if (count.legend && !count.map) check.push('The legend stays empty, because this sheet has no map.');
  for (const f of fields) if (!used.has(f.key)) check.push(`Field ${show(f.key)} is not used by any element.`);
  if (!must.length) check.push(...layoutWarnings(elements));

  let images;
  if (data.images !== undefined)
    try {
      validateImages(data.images);
      images = data.images;
    } catch (e) {
      must.push(e.message);
    }
  const template = must.length
    ? null
    : { name, sheet, font: data.font || 'Arial', color: data.color || '#212e32', fields, elements };
  return { must, check, template, images };
}

const overlap = (a, b, slack = 0.02) =>
  a.x < b.x + b.w - slack && a.x + a.w > b.x + slack && a.y < b.y + b.h - slack && a.y + a.h > b.y + slack;
function layoutWarnings(elements) {
  const out = [];
  const content = (e) => ['text', 'legend', 'sources', 'image'].includes(e.type);
  const map = elements.findIndex((e) => e.type === 'map');
  elements.forEach((a, i) => {
    if (!content(a)) return;
    if (map > i && overlap(a, elements[map]))
      out.push(`${describe(a, i)} is partly hidden behind the map. List it after the map, or move it.`);
    elements.forEach((b, j) => {
      if (j > i && content(b) && overlap(a, b)) out.push(`${describe(a, i)} and ${describe(b, j)} overlap.`);
    });
  });
  return out;
}

// Agents often wrap JSON in a code block or a sentence.
export function parseTemplate(text) {
  const source = String(text).replace(/^\ufeff/, '').trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(source)?.[1];
  const body = (fenced ?? source).trim();
  const from = body.indexOf('{'),
    to = body.lastIndexOf('}');
  if (from < 0 || to < from) throw Error('No JSON object was found in this text.');
  try {
    return JSON.parse(body.slice(from, to + 1));
  } catch (e) {
    throw Error(`This is not valid JSON. ${e.message}`);
  }
}

// The file to share. Without artwork and default text it is safe to hand to an agent.
export function templateFile(t, images = {}, bare = false) {
  const { name, sheet, font, color } = t;
  const art = [...new Set(t.elements.map((e) => e.image).filter((id) => id && images[id]))];
  return {
    format: templateFormat,
    version: 1,
    name,
    sheet: { width: sheet[0], height: sheet[1] },
    font,
    color,
    fields: t.fields.map(({ default: text, ...f }) => (text && !bare ? { ...f, default: text } : f)),
    elements: t.elements,
    ...(!bare && art.length && { images: Object.fromEntries(art.map((id) => [id, images[id]])) }),
  };
}
// Inside a project file, templates and their pictures are already separate.
export function validateTemplates(list) {
  if (!Array.isArray(list)) throw Error('Invalid figure templates.');
  const ids = new Set();
  for (const t of list) {
    if (!/^\w+$/.test(t?.id || '') || ids.has(t.id) || !Array.isArray(t.sheet))
      throw Error('Invalid figure template.');
    ids.add(t.id);
    const { must } = checkTemplate({ ...t, sheet: { width: t.sheet[0], height: t.sheet[1] } });
    if (must.length) throw Error(`Figure template "${t.name}": ${must[0]}`);
  }
}

// Change the paper and move everything in proportion.
export function resizeSheet(t, [w, h]) {
  const [sx, sy] = [w / t.sheet[0], h / t.sheet[1]];
  return {
    ...t,
    sheet: [w, h],
    elements: t.elements.map((e) => {
      const [x, y] = [round(e.x * sx), round(e.y * sy)];
      return { ...e, x, y, w: round(Math.min(e.w * sx, w - x)), h: round(Math.min(e.h * sy, h - y)) };
    }),
  };
}

const el = (type, x, y, w, h, rest = {}) => ({ type, x, y, w, h, ...rest });
const gray = '#526062';
const date = { key: 'date', label: 'Date', type: 'line', scope: 'figure', default: '{{today}}' };
const credit = {
  key: 'credit',
  label: 'Prepared by',
  type: 'line',
  scope: 'project',
};
const logo = { key: 'logo', label: 'Logo', type: 'image', scope: 'project' };
const photos = [1, 2, 3, 4];
// Ready-made templates. One is copied into the project when a figure first uses it.
export const starters = [
  {
    id: 'titleBlock',
    note: 'A ruled drawing sheet with a title strip below the map',
    name: 'Title block',
    sheet: [17, 11],
    font: 'Arial',
    color: '#212e32',
    fields: [date, credit],
    elements: [
      el('map', 0.314, 0.314, 16.372, 8.343),
      el('box', 0.314, 0.314, 16.372, 9.986, { color: '#364544', weight: 1.5 }),
      el('line', 0.314, 8.657, 16.372, 0, { color: '#364544', weight: 1.5 }),
      el('line', 7.485, 8.657, 0, 1.643, { color: '#364544', weight: 1.5 }),
      el('line', 14.729, 8.657, 0, 1.643, { color: '#364544', weight: 1.5 }),
      el('text', 0.6, 8.85, 6.6, 0.54, { text: '{{title}}', size: 27, bold: true }),
      el('text', 0.6, 9.4, 6.6, 0.36, { text: '{{project}}', size: 19 }),
      el('text', 0.6, 9.76, 6.6, 0.32, { text: '{{location}}', size: 16, color: gray }),
      el('legend', 7.785, 8.657, 6.75, 1.643, { columns: 2, size: 16, grow: true }),
      el('text', 14.83, 8.93, 1.75, 0.3, { text: 'FIGURE', size: 14, bold: true, align: 'center', color: gray }),
      el('text', 14.83, 9.21, 1.75, 0.6, { text: '{{figure}}', size: 38, bold: true, align: 'center' }),
      el('text', 14.83, 9.8, 1.75, 0.3, { text: '{{date}}', size: 14, align: 'center', color: gray }),
      el('sources', 0.314, 10.44, 11.7, 0.36, { size: 10, color: gray }),
      el('text', 12.2, 10.44, 4.486, 0.36, { text: '{{credit}}', size: 10, align: 'right', color: gray }),
    ],
  },
  {
    id: 'reportExhibit',
    note: 'A letter page for the body of a report, with room for a logo',
    name: 'Report exhibit',
    sheet: [11, 8.5],
    font: 'Arial',
    color: '#163b57',
    fields: [
      { key: 'subtitle', label: 'Subtitle', type: 'line', scope: 'project', default: 'Environmental review' },
      logo,
      credit,
    ],
    elements: [
      el('text', 0.55, 0.16, 9.9, 0.3, { text: '{{project}}', size: 16, bold: true, align: 'center' }),
      el('text', 0.55, 0.47, 9.9, 0.25, { text: '{{subtitle}}', size: 12, align: 'center' }),
      el('map', 0.35, 0.8, 10.3, 6.42),
      el('box', 0.35, 0.8, 10.3, 6.42, { weight: 1.5 }),
      el('image', 0.35, 7.34, 1.6, 0.74, { field: 'logo' }),
      el('legend', 2.15, 7.32, 5.2, 0.78, { columns: 2, size: 11, grow: true }),
      el('text', 7.5, 7.32, 3.15, 0.34, { text: 'Figure {{figure}}', size: 16, bold: true, align: 'right' }),
      el('text', 7.5, 7.68, 3.15, 0.44, { text: '{{title}}', size: 13, align: 'right', valign: 'top' }),
      el('sources', 0.35, 8.16, 7.4, 0.22, { size: 7, color: gray }),
      el('text', 7.85, 8.16, 2.8, 0.22, { text: '{{credit}}', size: 7, align: 'right', color: gray }),
    ],
  },
  {
    id: 'vicinity',
    note: 'Where the site is, on the built-in US overview',
    name: 'Vicinity',
    sheet: [8.5, 11],
    font: 'Arial',
    color: '#1b3742',
    fields: [
      {
        key: 'directions',
        label: 'Location notes',
        type: 'paragraph',
        scope: 'figure',
        help: 'Such as the section, township and range, or the nearest road.',
      },
      credit,
    ],
    elements: [
      el('text', 0.5, 0.4, 7.5, 0.42, { text: '{{project}}', size: 20, bold: true, align: 'center' }),
      el('text', 0.5, 0.86, 7.5, 0.28, { text: '{{location}}', size: 12, align: 'center', color: gray }),
      el('map', 0.5, 1.3, 7.5, 7.5, { basemap: 'overview', startMiles: 260 }),
      el('box', 0.5, 1.3, 7.5, 7.5, { weight: 1.25 }),
      el('text', 0.5, 9, 4.6, 0.9, { text: '{{directions}}', size: 11, valign: 'top' }),
      el('text', 5.3, 9, 2.7, 0.36, { text: 'Figure {{figure}}', size: 17, bold: true, align: 'right' }),
      el('text', 5.3, 9.4, 2.7, 0.54, { text: '{{title}}', size: 13, align: 'right', valign: 'top' }),
      el('sources', 0.5, 10.28, 5.2, 0.26, { size: 7.5, color: gray }),
      el('text', 5.8, 10.28, 2.2, 0.26, { text: '{{credit}}', size: 7.5, align: 'right', color: gray }),
    ],
  },
  {
    id: 'sitePlan',
    note: 'The map fills the page, with the title and legend on top of it',
    name: 'Site plan',
    sheet: [11, 8.5],
    font: 'Segoe UI',
    color: '#1f3330',
    fields: [date, credit],
    elements: [
      el('map', 0.3, 0.3, 10.4, 7.7),
      el('box', 0.3, 0.3, 10.4, 7.7, { weight: 1 }),
      el('box', 0.5, 0.5, 4.1, 1.12, { fill: '#ffffff', weight: 0.75 }),
      el('text', 0.66, 0.58, 3.78, 0.36, { text: 'Figure {{figure}}. {{title}}', size: 15, bold: true }),
      el('text', 0.66, 0.96, 3.78, 0.27, { text: '{{project}}', size: 11 }),
      el('text', 0.66, 1.25, 3.78, 0.25, { text: '{{date}}', size: 9, color: gray }),
      el('box', 7.7, 6.05, 2.8, 1.75, { fill: '#ffffff', weight: 0.75 }),
      el('legend', 7.86, 6.15, 2.5, 1.55, { columns: 1, size: 9.5 }),
      el('sources', 0.3, 8.1, 7.6, 0.22, { size: 7, color: gray }),
      el('text', 8, 8.1, 2.7, 0.22, { text: '{{credit}}', size: 7, align: 'right', color: gray }),
    ],
  },
  {
    id: 'photoSheet',
    note: 'Four photos with captions, and no map',
    name: 'Photo sheet',
    sheet: [8.5, 11],
    font: 'Arial',
    color: '#212e32',
    fields: [
      ...photos.flatMap((n) => [
        { key: 'photo' + n, label: 'Photo ' + n, type: 'image', scope: 'figure', ...(n === 1 && { required: true }) },
        {
          key: 'caption' + n,
          label: `Photo ${n} caption`,
          type: 'line',
          scope: 'figure',
          ...(n === 1 && { help: 'What it shows, which way it faces and the date.' }),
        },
      ]),
      { ...date, label: 'Photo date' },
      credit,
    ],
    elements: [
      el('text', 0.6, 0.45, 5.4, 0.4, { text: '{{title}}', size: 18, bold: true }),
      el('text', 0.6, 0.88, 5.4, 0.28, { text: '{{project}} · {{location}}', size: 10.5, color: gray }),
      el('text', 6.1, 0.45, 1.8, 0.4, { text: 'Figure {{figure}}', size: 15, bold: true, align: 'right' }),
      el('text', 6.1, 0.88, 1.8, 0.28, { text: '{{date}}', size: 10.5, align: 'right', color: gray }),
      el('line', 0.6, 1.24, 7.3, 0, { weight: 1 }),
      ...photos.flatMap((n) => {
        const [x, y] = [n % 2 ? 0.6 : 4.35, n < 3 ? 1.45 : 5.8];
        return [
          el('image', x, y, 3.55, 3.55, { field: 'photo' + n }),
          el('text', x, y + 3.62, 3.55, 0.6, { text: `{{caption${n}}}`, size: 10, valign: 'top' }),
        ];
      }),
      el('text', 0.6, 10.3, 7.3, 0.25, { text: '{{credit}}', size: 8, color: gray }),
    ],
  },
].map((t) => ({ ...t, elements: t.elements.map((e, i) => ({ id: 'e' + (i + 1), ...e })) }));
