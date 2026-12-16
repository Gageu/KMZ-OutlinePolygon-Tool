# NEPA / SEPA Review Tool

A static, browser-based workspace for Washington environmental planning. Make map figures inside a sheet, build a PHS query polygon, screen local data, and assemble an editable Word draft.

## Run locally

Use a modern browser and a static server in this folder. On Windows with Python installed, run

```powershell
python -m http.server 8193 --bind 127.0.0.1
```

Open [the local app](http://127.0.0.1:8193/). For offline use keep the repository on your machine, including `maps/`. The map workspace needs no build, package installation, account, cloud processing or AI service. Opening `index.html` directly can block ES modules and workers. For GitHub Pages publish the branch root. Keep saved projects, branded templates, source files and reports out of any public checkout.

## Public comment review

**Comments** opens a [separate workspace](https://gageu.github.io/KMZ-OutlinePolygon-Tool/comments/) for matching scanned handwritten assignments to Outlook messages. It also works [locally](http://127.0.0.1:8193/comments/). The repository includes built browser dependencies in `comments/vendor/` so GitHub Pages can serve the branch root directly. Review progress is stored separately for each browser profile and site address.

Developers rebuilding the bundled assets should run the following from the project root with Node.js 22.13+ or 24+ and npm, then include the generated changes when publishing.

```powershell
npm ci --prefix comments --ignore-scripts
npm run build --prefix comments
```

Use the same local server as the map. Try the three fictional examples, including a tilted two-page scan. **Numbers only** is the default. Read the [comment review guide](comments/README.md) before starting a real batch. The review queue saves separately from the map project.

## First project

1. **Explore the sample.** The Snoqualmie basemap is real. The project, points and resource overlays are fictional. Choose the project name to start an empty project or load an older example.
2. **Import data → Start project from file** opens a local KMZ, KML or WGS 84 GeoJSON. Dropping a geometry file starts a project too. To combine files, choose **Add project features**. Edit the project name and location from the project menu. Pan, zoom, fit, measure, or add points with the map toolbar. Escape returns to pan mode.
3. **Boundary** selects a concave tight fit or enclosing convex polygon, a maximum of 3–1,000 vertices, and a buffer. Filter folders, hidden geometry and types. Lines and polygons take precedence on initial mixed KML import. Points alone are included for a point-only site. Check the selected inputs. The buffer is a construction parameter, not a regulatory setback.
4. **Layers** controls the figure. Hide the query boundary to show the separate original site features. The shaded polygon can include intervening land. **Export** offers a zipped WGS 84 shapefile, KML or GeoJSON for the verified query area. Check the portal's current limits before uploading it yourself to [PHS on the Web](https://geodataservices.wdfw.wa.gov/hp/phs/). The tool never submits anything.
5. **Add layer** loads visible vectors from a local GeoJSON, KML or KMZ. Update the name, category and source date. Alternatively request USFWS wetlands or final critical habitat polygons or lines for the current view. Those services do not supply WDFW PHS records. New requests create snapshots. Refetch if coverage or the project changes.
6. **Screening** checks all reference features against the verified query area, regardless of visibility. Record checks, limitations and follow-up. The badge counts matched layers. No overlap is inconclusive, particularly when coverage is unknown. See the [review guide](REVIEW.md) for agency resources and examples.
7. **Sheet format and templates** or **Edit figure → Frame, logo and legend** controls presentation. See the [template guide and internal AI instructions](templates/README.md). Export a sheet as PNG, or print to PDF. Check scale, clipping, attribution and symbology before distribution.
8. **Documents** creates working notes or a memo. Edit headings, move sections, add narrative, live map, layer sources or results. Freeze a map to retain that view before preparing another figure. Non-frozen map sections follow the same current map. Word exports contain editable text and embedded figures. The tool does not import arbitrary DOCX, PDF or ArcGIS layouts.
9. **Save** downloads a plain `.review.json` file. Reopen it through **Import data → Open saved project**. No autosave. Project files include coordinates, reference geometry, annotations, frozen figures and any embedded artwork. Handle them as sensitive data. A template is different from a project and should be reviewed before sharing.

## Map sources and privacy

- The downloaded app on loopback works disconnected. GitHub Pages requires fetching the app from the host. No remote scripts, fonts, telemetry or file uploads. Resource links open external websites.
- Choose a grid, the bundled Snoqualmie area or a local north-up PNG/JPEG basemap in Web Mercator. Supply the geographic west, south, east and north edges. These values default to the view and must match the actual image. This does not warp or georeference arbitrary scans. A finished map image is a separate presentation-only option.
- Online basemaps are opt-in and disclose the area viewed and IP address to the tile provider. For USGS Topo, open **Basemap → Keep this topo view offline** after the tiles load, then save the project. This captures one extent and resolution. Panning past its edges leaves gaps. An online basemap reopens as the grid unless captured. The app blocks live exports when tiles are missing. The optional OpenStreetMap layer is for interactive viewing with [attribution](https://www.openstreetmap.org/copyright) and [usage conditions](https://operations.osmfoundation.org/policies/tiles/).
- A government feature request sends the viewport rectangle to the selected service. No project file, polygon or notes are sent. Check your organization's data policy before disclosing even an approximate location. Incoming data may be incomplete, generalized or unavailable.
- Bundled USGS Topo JPEGs cover a small area at XYZ zooms 14 and 15. Data available from U.S. Geological Survey, National Geospatial Program. See [The National Map](https://www.usgs.gov/faqs/what-are-base-map-services-or-urls-used-national-map) and [public domain terms](https://www.usgs.gov/faqs/are-there-any-costs-or-restrictions-usage-data-downloaded-national-map).

## Engineering

The map uses Web Mercator and the optimizer and screening use site-scale local metric projections. Use conventional local extents, WGS 84 longitude/latitude and valid geometries. Crossing the date line, polar data, very large regional layers and surveying are outside scope. Clip large layers locally before import. Check topology and source currency independently. Screenings count features that touch or intersect, without computing affected acreage, legal buffers or thresholds. KML overlay bounds are optional project geometry. Embedded overlay images and external links are not loaded.

- `src/project.js` holds project defaults, selection and offline restore rules.
- `src/layers.js` normalizes inputs, screens geometry and implements the optional government adapters.
- `src/polygonOptimizer.js` and `src/optimizerWorker.js` build, cache and verify boundaries. Writers stay independent of the display.
- `src/mapCanvas.js` renders the interactive viewport. `src/figure.js` composes the sheet and snapshot. `src/frames.js` validates and draws template elements.
- `src/documents.js` compiles document sections and packages WordprocessingML using the existing ZIP writer. `src/resources.js` holds the agency guide. `src/app.js` wires the workspaces together.

Run all tests with Node.js 22.12+ or newer.

```powershell
node --test --test-concurrency=1 tests/run.test.mjs tests/review.test.mjs
```
