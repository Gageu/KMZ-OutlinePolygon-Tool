# Figure templates

A template is the layout of a figure: the paper, where the map sits, the title block, and the fields to fill in for each figure. Templates are saved inside the project file, and any number of figures can use one.

## Use a template

1. Choose **New figure** on the Figures page and pick a template. The project gets its own copy the first time you use one of the built-in five.
2. Fill in the fields under **Figure** in the sidebar.
3. Choose **Change** to give a figure another template. Values the new one has no field for are kept, and return if you change back.

**Figure → Figure templates…** lists the templates in the project. From there you can use one for several figures at once, copy it, save it as a file or delete it when no figure uses it.

## Edit the layout

Choose **Edit layout**. The sheet shows a real figure while you work. Lists are on the left, and the settings of what you select are on the right. With nothing selected, the right side has the template's name, paper and font.

- The row over the sheet adds text, fields, images, boxes and lines. Double-click text to write on the sheet, and press Escape when you are done.
- Drag elements to move them and pull the handles to resize. They snap to edges and centers nearby. Hold Alt to turn that off, or Shift to move in a straight line. Arrow keys nudge the selected element, and its settings take exact inches.
- Elements can sit on top of the map. **Bring forward** and **Send back** move an element past the next one it touches. **On the sheet** lists everything by kind, and pointing at a row shows where it is. A filled box carries what is on it when you move it.
- **Add field** creates something to fill in: one line, a paragraph or an image. Choose whether each figure has its own value or all figures share one. Select a field to add help text, a default, or make it required before export. The sheet shows where it is used.
- A change reaches every figure that uses the template. The bar at the top names them. **Change only Figure N** makes a copy for that figure instead.

## Have an AI agent write one

The app never contacts an AI service. It gives you a text to paste and checks what comes back.

1. Choose **Import or write a template with an agent**, then **Copy guide for an agent**.
2. Paste it to your agent with an example of the figure you want, such as a PDF page or a style guide. Check first that you may share that example with the agent.
3. Paste the answer into **Import a template**. You see a preview, or a list of everything to fix. **Copy the list for the agent** puts it in words to paste back.

To change a template you already have, choose **Copy for an agent** beside it. That text leaves out logos and default text. When you import the answer as an update, the app puts them back.

## Sample files

| File | Use |
| --- | --- |
| [Title block](title-block.template.json) | Tabloid sheet with a title block, legend and figure number along the bottom |
| [Report exhibit](report-exhibit.template.json) | Letter page for the body of a report, with a logo and legend |
| [Vicinity](vicinity.template.json) | Where the project is, on the bundled US overview |
| [Site plan](site-plan.template.json) | The map fills the page, with the title and legend on top of it |
| [Photo sheet](photo-sheet.template.json) | Four photos with captions, and no map |

These are the built-in templates as files. **Save file** in the app writes the same format, with the artwork and default text included, so review it before sharing.

## File format

UTF-8 JSON with `format` set to `review-figure-template` and `version` set to 1. The guide the app copies has the full reference with an example. In short:

- `sheet` is the paper in inches, and every position (`x`, `y`, `w`, `h`) is in inches from its top left corner. Text sizes and line widths are in points.
- `fields` each have a `key`, `label`, `type` (`line`, `paragraph` or `image`) and `scope` (`figure`, or `project` for one value on all figures), with optional `help`, `default` and `required`.
- `elements` are drawn in order, so later ones are on top. The types are `map`, `text`, `legend`, `sources`, `image`, `box` and `line`. A sheet with a map needs a `sources` element, so the map data is credited.
- Text uses `{{key}}` for a field, and `{{title}}`, `{{figure}}`, `{{project}}`, `{{location}}` and `{{today}}` for built-in values.
- Pictures are embedded PNG or JPEG data. Links to the web are refused.

## Document templates

**Documents → Templates** saves and loads the headings, section text, font and color of a document. It is a separate file, and figures stay in the project.

## Extending the format

Element properties are listed in `src/templates.js`, which checks them, and drawn in `src/sheet.js`. Add their controls to `src/layoutEditor.js` and describe them in `src/guideText.js`. A test imports every sample file here and the example in the guide. When a change is incompatible, raise the version.
