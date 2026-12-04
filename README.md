# KMZ Outline Polygon Tool

A 100% client-side, zero-build static web application (ready for GitHub Pages) that reads Google Earth `.kmz` and `.kml` files, lets you inspect and filter their contents, and generates a minimal-area bounding KML polygon with your chosen vertex count and buffer clearance.

## Why Use This?

Many government and environmental permitting portals (USGS, FEMA, EPA, BLM, state GIS portals) require a single closed KML polygon to query public records around a project site—whereas Google Earth project `.kmz` files often contain dozens or hundreds of individual `LineString`s, reference `Point`s, hidden draft folders, or embedded image overlays.

This tool:
- **Unpacks `.kmz` archives directly in your browser** (a `.kmz` is simply a ZIP archive containing `doc.kml` plus optional icons/images/overlays).
- **Reveals & filters what is inside**: shows every KML layer, embedded non-KML asset, geometry type (`Lines`, `Polygons`, `Points`, `Overlays`), and Google Earth `<visibility>` state so stray pins or hidden drafts don't inflate your boundary.
- **Computes a minimal bounding polygon with a user-selected max vertex count (`3`–`100`)**:
  - **Tight Fit (Concave)**: Uses an OBB-aligned 2D Euclidean Distance Transform (Felzenszwalb–Huttenlocher), MST island bridging, Marching Squares contour extraction, and topology/containment-preserving simplification to hug L-shapes, U-shapes, and winding corridors closely.
  - **Convex Hull**: Uses Minkowski-buffered convex hull + greedy edge elimination + Rotating Calipers OBB + multi-start coordinate descent with golden-section search to find a minimal-area enclosing convex $k$-gon.
- **Independently verifies 100% containment**: Audits every input vertex, every line segment (including zero edge crossings), simplicity, counter-clockwise winding, and minimum buffer clearance.
- **Exports standards-compliant KML 2.2, Zipped ESRI Shapefile (`.zip`), and GeoJSON**:
  - **Shapefile (`.zip`)**: Includes `.shp`, `.shx`, `.dbf`, and `.prj` (WGS84) at the archive root with clockwise polygon winding — ideal for ArcGIS-based government portals such as [WDFW PHS on the Web](https://geodataservices.wdfw.wa.gov/hp/phs/).
  - **KML 2.2**: CCW ring winding, explicit closure, `<tessellate>1</tessellate>`, and `<altitudeMode>clampToGround</altitudeMode>`.

## Privacy & Security

- **Zero uploads, zero backend, zero third-party CDNs or analytics.**
- All ZIP decompression (`DecompressionStream`), KML parsing, metric projection, polygon optimization, Canvas rendering, and KML generation execute locally inside your browser tab.
- The optional OpenStreetMap basemap toggle on the canvas is strictly **off by default** and prompts before fetching viewport street tiles.

## Hosting on GitHub Pages

No build step (`npm install` or bundler) is required:

1. Push this repository to GitHub.
2. Open **Settings → Pages**.
3. Under **Build and deployment**, set **Source** to **Deploy from a branch**, select your main branch and `/ (root)`, and click **Save**.
4. Open your published GitHub Pages URL.

## Running Local Tests

Requires Node.js 20+:

```bash
node --test tests/run.test.mjs
```
