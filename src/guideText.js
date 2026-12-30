// The guide someone can hand to an AI agent, with an example of their own, to get a
// template written for them. The app only copies this text. It never contacts one.
import { builtIns, fonts, starters, templateFile, templateFormat } from './templates.js';

const compact = (t) => {
  const { fields, elements, ...head } = templateFile(t, {}, false);
  const row = (o) => '    ' + JSON.stringify(o).replace(/":/g, '": ').replace(/,"/g, ', "');
  return JSON.stringify({ ...head, fields: 0, elements: 0 }, null, 2)
    .replace('"fields": 0', () => `"fields": [\n${fields.map(row).join(',\n')}\n  ]`)
    .replace('"elements": 0', () => `"elements": [\n${elements.map(row).join(',\n')}\n  ]`);
};

export function agentGuide(current) {
  const example = starters.find((s) => s.id === 'reportExhibit');
  return `# Write a figure template

Task: write one JSON file that lays out a map figure to match the example I give you (a PDF page, an image or a written style guide). Reply with the JSON only. I will import it into my review tool, which checks it and lists any problems for you to fix.

## How a template works
- A template is one sheet of paper. It holds a layout and a list of fields. I fill in the fields for each figure.
- Positions are in inches from the top left corner of the sheet. "x" and "y" are the top left of the element, and "w" and "h" are its size. Nothing may run off the sheet.
- Text sizes and line widths are in points (72 points are one inch).
- "elements" is also the drawing order. Later elements are drawn on top of earlier ones. List an element after the map to place it on top of the map.
- Colors are hex, such as "#163b57".

## Top level
| Key | Value |
| --- | --- |
| "format" | "${templateFormat}" |
| "version" | 1 |
| "name" | A short name, up to 60 characters |
| "sheet" | { "width": 11, "height": 8.5 }, from 4 to 36 inches |
| "font" | One of: ${fonts.join(', ')} |
| "color" | The color of text and lines that do not set their own |
| "fields" | A list of fields, up to 40 |
| "elements" | A list of elements, up to 80 |

## Fields
Each field is { "key", "label", "type", "scope", "help", "default", "required" }.
- "key": letters, digits and underscores, starting with a letter. Text uses it as {{key}}.
- "label": what the person filling it in sees.
- "type": "line", "paragraph" or "image".
- "scope": "figure" if each figure has its own value, or "project" if all figures share one, such as a company name or logo.
- "help", "default" and "required" are optional. "required" is true or false. The default {{today}} is the date when the figure is made.

These are built in. Use them in text and do not list them as fields: ${Object.entries(builtIns)
    .map(([k, v]) => `{{${k}}} (${v.toLowerCase()})`)
    .join(', ')}.

## Elements
Every element has "type", "x", "y", "w" and "h". The rest is optional unless noted.
- "map": the live map. At most one, and at least 2 by 2 inches. "scaleBar" and "northArrow" are true unless set to false. The scale bar is at the bottom left of the map and the north arrow at the top right. For a locator map, "basemap": "overview" and "startMiles": 260 make new figures start with a map of the wider area.
- "text": needs "text", which can mix words and {{fields}}. "size", "bold", "align" ("left", "center", "right"), "valign" ("top", "middle", "bottom") and "color". Long text wraps, then shrinks to 60% of its size.
- "legend": lists the layers that the figure shows. "columns", "size" and "grow". With "grow": true, a legend in a strip below the map takes more room from the map when it needs it.
- "sources": the credit line for the map data. A sheet with a map must have one. "size", "align" and "color".
- "image": needs "field", the key of an image field. "fit" is "contain" (show all of it) or "cover" (fill the box). Do not embed pictures. Use an image field for a logo.
- "box": a rectangle. "color" and "weight" for its outline, and "fill" for the inside. "weight": 0 has no outline. Put a white box behind text that sits on the map.
- "line": set "w" or "h" to 0 for a straight line. "color" and "weight".

## Rules of thumb
- Allow about 0.3 inches of height for one line of 14 point text.
- Leave at least 0.25 inches at the edges of the sheet.
- Give a field to anything that changes from figure to figure, and type fixed words straight into the text.
- Text boxes, the legend and images should not overlap each other.

## Example
\`\`\`json
${compact(example)}
\`\`\`
${
  current
    ? `
## The template to change
Keep its "name" and the "key" of every field that stays, so figures that use it keep their values.
\`\`\`json
${compact({ ...current, fields: current.fields.map(({ default: _, ...f }) => f) })}
\`\`\`
`
    : ''
}
## My request
Match the attached example. Keep its proportions, the order of its parts and its wording. Ask me if something in it cannot be done with these elements.
`;
}
export const problemText = (must, check) =>
  `The template you wrote could not be imported as it is. Fix these and send the whole JSON file again.\n\nMust fix:\n${must
    .map((m) => '- ' + m)
    .join('\n')}${check.length ? `\n\nPlease check:\n${check.map((m) => '- ' + m).join('\n')}` : ''}\n`;
