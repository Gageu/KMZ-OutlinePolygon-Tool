# NEPA / SEPA Review Tool

A static, browser-based workspace for Washington environmental planning. Make map figures inside a sheet, build a review area polygon for PHS, screen local data, compare alternatives and prepare editable Word drafts for NEPA and SEPA.

## Run locally

Use a modern browser and a static server in this folder. On Windows with Python installed, run

```powershell
python -m http.server 8193 --bind 127.0.0.1
```

Open [the local app](http://127.0.0.1:8193/). For offline use keep the repository on your machine, including `maps/` and `vendor/`. The map workspace needs no build, package installation, account, cloud processing or AI service. Opening `index.html` directly can block ES modules and workers. For GitHub Pages publish the branch root. Keep saved projects, branded templates, source files and reports out of any public checkout.

## Public comment review

**Comments** opens a [separate workspace](https://gageu.github.io/KMZ-OutlinePolygon-Tool/comments/) for matching scanned handwritten assignments to Outlook messages. It also works [locally](http://127.0.0.1:8193/comments/). The repository includes built browser dependencies in `comments/vendor/` so GitHub Pages can serve the branch root directly. Review progress is stored separately for each browser profile and site address.

Developers rebuilding the bundled assets should run the following from the project root with Node.js 22.13+ or 24+ and npm, then include the generated changes when publishing.

```powershell
npm ci --prefix comments --ignore-scripts
npm run build --prefix comments
```

Use the same local server as the map. Try the three fictional examples, including a tilted two-page scan. **Numbers only** is the default. Read the [comment review guide](comments/README.md) before starting a real batch. The review queue saves separately from the map project.

## First project

1. **Start with the US overview.** The map opens on a new project. Choose **Download map areas** to select a basemap or reference data. For a demonstration, choose the project name and then **Snoqualmie River Restoration**. Its basemap is real. The sample project and resource overlays are fictional.
2. **Import data → Start project from file** opens KMZ, KML, WGS 84 GeoJSON, GPX waypoints/routes/tracks, point CSV with decimal `latitude` and `longitude` columns (commas, semicolons or tabs, and common variants such as `POINT_Y` and `POINT_X`), or a zipped shapefile. Include the matching `.prj` for reprojection, `.dbf` for attributes and `.cpg` for encoding when available. Shapefiles on the older NAD27 datum are refused, because they would land about 200 m off. Reproject them to NAD83 or WGS 84 first. A ZIP with several shapefiles adds one reference layer for each, named after its shapefile. Check the result against known coordinates. **Enter coordinates** adds typed or pasted locations in decimal degrees or degrees, minutes and seconds, one per line. A name can come first, with a comma after it. A line with an elevation or other leftover numbers is refused with its line number instead of being placed by guess. Dropping a geometry file starts a project too. Once a project has data, dropped files can become reference layers, project features or a new project. To combine files, choose **Add project features**. Edit the project name and location from the project menu. Pan, zoom, fit, measure, or add points with the map toolbar. Three or more measured points also show the enclosed area. With the map focused, arrow keys pan (Shift for small steps), plus and minus zoom, 0 fits the project, and Enter places a point at the center with the point or measure tool. Backspace removes the last measured point. Escape returns to pan mode.
3. **Boundary** selects a concave tight fit or enclosing convex polygon, a maximum of 3–1,000 vertices, and a buffer. Filter folders, hidden geometry and types. Lines and polygons take precedence on initial mixed KML import. Points alone are included for a point-only site. Check the selected inputs. The buffer is a construction parameter, not a regulatory setback. **Site groups** gives separate sites their own outlines. Choose a number and **Group by distance** (k-means on feature centers, the same result every time), or choose **Pick groups on the map** and click features or drag a loop around them, then **New group** or **Move to…**. A feature with several parts, such as a multipolygon, can be split between groups. Select a group to rename it. Buffer and vertices apply to each outline, and area and perimeter are totals. A warning appears when outlines overlap, because the total then counts shared land more than once. Features added later appear as **Ungrouped** until you move them. **Use one outline** goes back to a single shape. Screening skips the land between outlines and names the groups behind each match. **Export** writes all groups to one file, with one polygon each, or a single group.
4. **Layers** controls the figure. Open a layer's options to change its color, category or order. Legend symbols follow the geometry as points, lines or areas. **Boundary → Label project features** adds feature names to the figure and leaves out any that would overlap. The shaded **Review area** is the shape around the site features plus any buffer. It can include intervening land and is not a property or project limit. Hide it to show only the original site features. **Export** offers a zipped WGS 84 shapefile, KML or GeoJSON of the verified review area. Check the portal's current limits before uploading it yourself to [PHS on the Web](https://geodataservices.wdfw.wa.gov/hp/phs/). The tool never submits anything.
5. **Add layer** loads visible vectors from the same local formats, several files at a time if needed. The category is suggested from the file name. Check it so related prompts can find the evidence. Record the source and date. For optional public data, select cells in the map picker and a dataset. See the [source guide](REVIEW.md) for coverage and access limitations.
6. **Screening** checks all reference layers against the verified review area, including hidden layers. Features switched off in Google Earth are not screened until you include them in **Layer details**. Screening, the CSV and citations say when a file has some. For additional matches up to 10 km away, enter a **Nearby search** distance and press Enter or choose **Apply**. While you edit, the results still use the distance shown below the field. Apply the change or choose **Reset** before exporting CSV. Distances are approximate, measured from the review area including any construction buffer. Expand matches for attributes. The first 30 appear per layer. The CSV includes all matches and layer notes. The badge counts matched layers. Verify coverage and record limitations even for an empty result.
7. **Review** holds separate NEPA assessment, impact statement, categorical exclusion and Washington SEPA worksheets. Choose the process, enter findings and evidence, assign follow-ups and set target dates. The EA and EIS share an editable alternatives table. Enable Part D for a nonproject SEPA proposal. **Cite layer** copies the current summary and notes. When the screening changes, the worksheet marks citations that no longer match and offers to update them. Citations made in earlier versions are not checked until you cite the layer again. **Open items** lists the remaining tasks by target date, marks overdue ones and filters by assignee. Its CSV contains the items shown. **Word draft** exports the chosen worksheet with screening and sources. Review and Documents warn before exporting drafts that contain changed citations. Select a prompt to review it or choose **Download draft anyway** to keep the existing text. To omit status, assignee and target dates, clear the checkbox in Review, Documents or Export. All three use the same setting. **Add to document** links the worksheet to your own report.
8. **Sheet format and templates** or **Edit figure → Frame, logo and legend** controls presentation. See the [template guide and internal AI instructions](templates/README.md). Export a sheet as PNG, or print to PDF. Check scale, clipping, attribution and symbology before distribution.
9. **Documents** creates working notes or a memo. Edit headings, move sections, add narrative, live map, layer sources or results. Freeze a map to retain that view before preparing another figure. Non-frozen map sections follow the same current map. Screening results list every reference layer in a table with its matches, notes and coverage limits. Word exports contain editable text, embedded figures with descriptions, page numbers and real heading styles, so the Navigation pane and an inserted table of contents work. The tool does not import arbitrary DOCX, PDF or ArcGIS layouts.
10. **Save** (Ctrl+S) writes a plain `.review.json` file. Chrome and Edge ask where to save once, then update that same file. Other browsers download a new copy each time. An orange dot on **Save** marks unsaved changes. Reopen a project through **Import data → Open saved project**, and use **Save a copy** in the project menu for a separate version. Later saves still update the original file. No autosave. **Undo** and **Redo** (Ctrl+Z, Ctrl+Y) cover the last 100 changes since the project was opened and are kept in memory only. Inside a text field those keys undo typing. Project files include coordinates, reference geometry, original GIS attributes, worksheet responses, assignments, annotations, frozen figures and any embedded artwork. Handle them as sensitive data. A template is different from a project and should be reviewed before sharing.

## Download map areas

1. From **Layers → Download map areas**, enter a city and state or decimal latitude, longitude. Click the map to zoom in, use the wheel or zoom buttons and drag to pan. **Project** centers the picker on site geometry locally. The US overview starts over the contiguous states. Search for Alaska, Hawaii or a place to move elsewhere. **Enter a cell or use a preset** also accepts west and south edges in tenths of a degree.
2. At the grid scale, click to toggle a cell. Shift-drag to select a rectangle. Use arrow keys and Space with the map focused for keyboard selection. Green cells are selected. Blue cells are already in the project for this source. Click a listed cell to center it.
3. Choose a source and **Download**. The panel names the publisher, the server that sends the data and links to both. **Resources → Downloadable layers and where they come from** lists every source. A batch can include up to 12 new cells. Repeat to add more. Topography and imagery have independent coverage, and adjoining cells share cached tiles. **Reuse cells from…** selects missing cells from another saved source. You can remove a basemap cell under **In this project** without dropping tiles needed by its neighbors.
4. **View saved map** returns to the sheet. Pan and zoom freely. At distant scales, footprints indicate saved areas. The generalized overview remains visible outside coverage. Zoom in or add cells to cover the whole frame before exporting a detailed map. Switch between saved sources under **Basemap**.
5. **Save project file** embeds downloaded tiles and layers in the local `.review.json` file. **Import data → Open saved project** restores them without contacting the data providers. Save again after editing. There is no automatic backup. Large areas can create large files.

## Map sources and privacy

- The downloaded app on loopback works disconnected. GitHub Pages requires fetching the app from the host. No remote scripts, fonts, telemetry or file uploads. Resource links open external websites.
- Choose a grid, the bundled Snoqualmie area or a local north-up PNG/JPEG basemap in Web Mercator. Supply the geographic west, south, east and north edges. These values default to the view and must match the actual image. This does not warp or georeference arbitrary scans. A finished map image is a separate presentation-only option.
- The [overview and city search](maps/README.md) use static Census and Natural Earth data bundled in the app. USGS Topo and imagery are optional detailed basemaps. Existing single-image projects retain the image, and earlier online-only tile settings reopen on the grid.
- Optional public requests use a 0.1° × 0.1° region you select independently of the project. Basemaps request the tiles covering that region. Providers can see your IP and the chosen area. The app never sends your project, map view, site geometry, response text or search radius. Use local files only if even a broad location is sensitive. External portals are separate websites. Avoid entering confidential information there.
- Bundled USGS Topo JPEGs cover a small area at XYZ zooms 14 and 15. Data available from U.S. Geological Survey, National Geospatial Program. See [The National Map](https://www.usgs.gov/faqs/what-are-base-map-services-or-urls-used-national-map) and [public domain terms](https://www.usgs.gov/faqs/are-there-any-costs-or-restrictions-usage-data-downloaded-national-map).

## Engineering

The map uses Web Mercator and the optimizer and screening use site-scale local metric projections. Use conventional local extents, WGS 84 longitude/latitude and valid geometries. Crossing the date line, polar data, very large regional layers and surveying are outside scope. Clip large layers locally before import. Check topology and source currency independently. Screenings count features that touch or intersect, without computing affected acreage, legal buffers or thresholds. KML overlay bounds are optional project geometry. Embedded overlay images and external links are not loaded.

- `src/project.js` holds project defaults, selection and offline restore rules. `src/history.js` keeps undo snapshots in memory. Replace imported features, tiles and images instead of editing them in place, because snapshots share them. `src/focus.js` keeps keyboard focus when a panel is redrawn.
- `src/gis.js` and `src/layers.js` normalize inputs and screen geometry. The optional public services, fixed areas and basemaps are defined in `src/catalog.js`. `src/areaPicker.js` handles cell selection, `src/cells.js` manages offline tiles and layer merging, and `src/overview.js` renders the navigation map. Shapefile reading uses the bundled shpjs 6.2.0 ESM distribution with a local globalThis binding. See [third-party notices](vendor/SHAPEFILE-LICENSES.txt).
- `src/workflows.js` defines prompts, worksheet state and output. `src/reviewUI.js` renders the editor and `src/evidence.js` supplies citations and CSV exports.
- `src/groups.js` groups site features, picks them on the map and runs one boundary for each group. Groups are listed in the project, and each feature holds its group id. `src/origins.js` shows the publisher and server for a download, from `origins` in `src/catalog.js`.
- `src/polygonOptimizer.js` and `src/optimizerWorker.js` build, cache and verify boundaries. Writers stay independent of the display.
- `src/mapCanvas.js` renders the interactive viewport. `src/figure.js` composes the sheet and snapshot. `src/frames.js` validates and draws template elements.
- `src/documents.js` compiles document sections and packages WordprocessingML using the existing ZIP writer. Text uses named Word styles, and the file properties hold only the document title. `src/resources.js` holds the agency guide. `src/app.js` wires the workspaces together.

Run all tests with Node.js 22.12+ or newer.

```powershell
node --test --test-concurrency=1 tests/*.test.mjs
```

The optional [browser checks](tests/ui.browser.cjs) use Chrome, Python 3 and `playwright-core` to test the bundled examples on a separate loopback port. With Chrome and Python already installed, run these commands in a fresh PowerShell session. The test dependency stays outside the project.

```powershell
$testTools = Join-Path $env:TEMP 'review-browser-tests'
npm install --prefix $testTools --ignore-scripts playwright-core
$env:NODE_PATH = Join-Path $testTools 'node_modules'
node tests/ui.browser.cjs
```
