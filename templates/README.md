# Make a local review template

Give this file and a sample JSON file to a colleague or to an approved internal assistant. No company document or logo needs to come back to the developer.

## Try an example

| File | Use |
| --- | --- |
| [Report exhibit](report-exhibit.template.json) | A landscape map with a project heading, subtitle, outside border, logo slot, bottom legend and right-aligned caption |
| [Vicinity](vicinity.template.json) | A live map next to a legend, an optional locator image and the location |
| [Site plan](site-plan.template.json) | A large drawing with a caption and no generated legend |

1. Open a project first. Choose **Edit figure → Frame, logo and legend → Load template**. Choose **Figure only** to keep existing document sections. **Replace figure and document** replaces those sections.
2. Under **Edit figure**, set the title, number, date and credit. The sample retains an illustrative-data label. Edit project name and location from the project menu.
3. Open **Sheet format and templates → Frame, logo and legend**. Choose a PNG or JPEG logo. The vicinity example also offers an inset. Add artwork on the work machine. The logo appears at the start of the document and in the figure’s logo slot.
4. Pan and zoom inside the frame. To show original site parcels without the enclosing PHS polygon, hide **Review area** and leave **Project features** visible. Toggle reference layers to update the legend.
5. For an existing agency product or engineering plan, export the relevant map panel locally to PNG or JPEG, retaining required attribution. Choose **Place finished map image**. The image fits in the map slot and retains its own north arrow, scale and legend. The tool suppresses the live map and generated legend. Enter the source and click **Apply**. This image has no spatial meaning to the screening engine. Use **Return to interactive map** to resume mapping.
6. Under **Documents**, freeze each completed map section before composing the next figure. A frozen section retains the pixels, including embedded credits. Its heading and notes remain editable. Automatic results and source sections follow the current project, so add figure-specific evidence to the frozen figure’s notes.
7. **Save template** writes reusable metadata, frame artwork, section text and layout. Frozen maps, finished map images, basemaps and project geometry stay in the saved project. The template can still include confidential prose, credits, logos, backdrops and locator images. Review before sharing. **Save** in the header downloads the entire project.

## Specification v1

UTF-8 JSON. Use the examples as complete starting files. No macros, scripts, network references or file paths are needed. Include `version` equal to 1 and both `figure` and `doc` objects. The template produces a Word draft and printable sheets. It does not parse a Word layout or round-trip a modified Word document.

### Figure

- Required strings are `title`, `number`, `date` and `credit`. Use an empty string for a blank field. Set `format` to `letter` (11 × 8.5 in), `portrait` (8.5 × 11 in) or `tabloid` (17 × 11 in). These sizes apply to standalone printing. Word embeds a proportional image in a portrait letter page.
- Omit `frame` for the standard title block. A custom frame has a `name`, `font`, `accent` and `elements`. Fonts are Arial, Calibri, Georgia, Times New Roman, Verdana or Segoe UI. Use a locally installed font. Accent is a six-digit hex color including #. It applies to custom frame labels and document headings. Optional `siteColor` overrides the default color of original project features, for example `#FFFF00` on dark imagery. A color chosen in the project takes precedence.
- Every element has `type` and `rect`. The rectangle holds **left, top, width, height** as percentages of the full page, with origin at top left. For example, `[4,8,68,75]` starts at 4% from the left, 8% from the top and spans 68% of page width and 75% of page height. Stay inside the page and reserve the bottom 4% for automatic source credits. Maximum 80 elements. Draw background first. The live viewport sits above other artwork.
- Store optional `logo`, `inset` and `background` assets on `figure` as embedded `data:image/png;base64,…` or `data:image/jpeg;base64,…` strings. Omit them to start. Use the file picker to embed actual images. Limits are 12 MB and 40 megapixels per image. Use crop and scale tools locally before import.

| Element | Properties and behavior |
| --- | --- |
| `map` | Exactly one. At least 30% in each dimension. Live view includes a dynamic scale bar and north arrow. A finished image preserves its aspect ratio. |
| `box` | Outline rectangle, optional `color`. Put the edges outside the map. |
| `text` | One line of `text` with optional `align` (left, center, right), `bold` (boolean), `color` and `size` (8–80 logical pixels). Use multiple elements for multiple lines. |
| `legend` | Automatic visible-layer symbols. Optional `columns` (1–5) and `size`. Omit the element or set `figure.legend` to false to suppress it. Leave room for the expected layer count. |
| `logo`, `inset` | Fit the corresponding graphic without cropping. Empty if no file has been selected. |
| `background` | Stretch the image to the specified rectangle. Use a blank sheet with matching proportions. |

Frame text supports `{{project}}`, `{{location}}`, `{{title}}`, `{{date}}`, `{{figure}}` (number) and `{{credit}}`. Example element

```json
{"type":"text","rect":[64,88,32,5],"align":"right","size":21,"bold":true,"text":"Figure {{figure}} · {{title}}"}
```

### Document

`doc.title` is a string. `doc.sections` is an ordered list of objects with three strings, `heading`, `kind` and `text`. Choose `text` for prose, `map` for a figure, `results` for the screening summary or `sources` for the layer inventory. The last three append the section text below generated content. For a live worksheet, use `ea`, `eis`, `ce` or `sepa`. The heading and section text introduce the worksheet. Preview and Word pull its current responses, sources, status, assignments, target dates and applicable comparisons from the open project. The template stores the section definition. Review responses stay in the project file. Review all literal text and artwork before sharing.

For example, add `{"heading":"Environmental assessment","kind":"ea","text":"{{project}} · {{date}}"}` to `doc.sections` and place map and source sections next to it.

Document headings, title and prose support `{{project}}`, `{{location}}`, `{{date}}`, `{{figure}}`, `{{area}}` and `{{perimeter}}`. Measurements refer to the verified review area. Use ordinary text and JSON newline escapes. Unknown tokens remain literal.

## Prompt for an approved internal assistant

> Use the attached internal reference and this v1 guide to adapt the example JSON. Return one valid UTF-8 JSON object only. Recreate the layout in page percentages, preserving the proportions of the map. Leave the lowest 4 percent clear. Include a single map slot, independent title, figure number and source fields, and a logo slot. Include a legend only where the reference requires it. Omit embedded image values so I can add them in the app. Use supported placeholders for variable information. Use the reference’s section order with blank narrative fields. Do not infer impact findings, agency decisions, coordinates or dates. Do not include private source text or external URLs.

## Extending the format

Add an element type to `src/frames.js` validation and drawing together, then exercise it in a sample and test. For document behavior, update the kinds and compiler in `src/documents.js` along with preview and Word output. Keep project data separate from reusable styling. When introducing incompatible changes, bump the version and migrate older inputs before rendering.
