# US overview data

The application reads the same static `overview.json` for all projects. The overview is generalized for navigation. It cannot establish boundaries, property locations or survey measurements.

- State geometry from [US Atlas](https://github.com/topojson/us-atlas) (US Census Bureau). Neighboring countries from [World Atlas](https://github.com/topojson/world-atlas). Both use the license below.
- US place names and internal points from the [2024 Census Gazetteer](https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_place_national.zip).
- Lakes, rivers, highways and selected cities from [Natural Earth](https://www.naturalearthdata.com/about/terms-of-use/), public domain. The [source GeoJSONs](https://github.com/nvkelso/natural-earth-vector/tree/master/geojson) have a scale of 1:10m.
- The separate Snoqualmie sample JPEGs are USGS Topo tiles. Data available from U.S. Geological Survey, National Geospatial Program.

## Rebuilding the overview

No build is required to run the app. To regenerate the overview, install `us-atlas@3`, `world-atlas@2` and `topojson-client@3` under a temporary input directory. Extract `2024_Gaz_place_national.txt` there. Save Natural Earth `ne_10m_populated_places_simple.geojson`, `ne_10m_lakes.geojson`, `ne_10m_rivers_lake_centerlines.geojson` and `ne_10m_roads.geojson` as `populated_places_simple.json`, `lakes.json`, `rivers_lake_centerlines.json` and `roads.json`. Run `node maps/prepare.cjs <absolute-input-directory>` from the repository root.

## US Atlas and World Atlas license

Copyright 2013-2019 Michael Bostock

Permission to use, copy, modify, and/or distribute this software for any purpose
with or without fee is hereby granted, provided that the above copyright notice
and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH
REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND
FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,
INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS
OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER
TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF
THIS SOFTWARE.
