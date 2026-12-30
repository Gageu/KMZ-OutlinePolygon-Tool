# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

**Primary:** environmental planners at consulting firms working on Washington projects. They prepare map figures, screening evidence and NEPA or SEPA drafts that a client or lead agency will review. When needs conflict, design for them.

Agency reviewers, colleagues and occasional public users may also use the tool. They are not the audience that decides trade-offs.

## Product Purpose

A browser workspace for Washington environmental planning. A planner brings in site geometry, builds a review area polygon for PHS on the Web, screens local and public data against it, works through a NEPA or SEPA worksheet, and exports figures and editable Word drafts.

Success means a planner can take a project from site file to a checkable draft without sending project data anywhere, and can show the source, date and limits behind each piece of evidence.

## Positioning

**Project data stays local.** Mapping, screening, worksheets and Word drafting run in the user's own browser, with no account, project upload, telemetry or AI service. This is the main reason to choose it over ArcGIS, agency web maps and Word.

State the claim precisely. Optional public downloads do contact outside providers, who can see the user's IP address and the broad map area chosen. The app never sends the project, map view, site geometry, response text or search radius.

Supporting strength: the map, review area, screening, citations and draft stay linked in one project, so the tool can flag a citation when the screening behind it changes.

## Operating Context

- **Inputs:** KMZ, KML, GeoJSON, GPX, point CSV, zipped shapefiles, typed coordinates, and optional public layers and basemaps downloaded by map cell.
- **Outputs:** PNG and printed or PDF sheets, Word drafts, screening and open-item CSVs, and the review area as a zipped shapefile, KML or GeoJSON. Users upload to PHS on the Web themselves.
- **Used alongside:** Google Earth, GIS software, Word, agency portals and forms, and a firm's own report templates.
- **Workspaces:** Figures (the map and its figures), Screening, Review, Documents and Resources share one project. Comments is a separate workspace that opens in its own tab and matches scanned handwritten assignments to Outlook messages.
- **Saving:** projects are plain `.review.json` files that the user saves and handles as sensitive data.
- **Hosting:** GitHub Pages, or a local static server for offline use.

## Capabilities and Constraints

**Must be preserved**

- Static files with no build step for the map workspace. Comments ships its built dependencies in the repository.
- No accounts, telemetry, remote scripts or remote fonts. The app works offline when run locally.
- No autosave of project data. Home stores only a skip preference in the browser. Comments is the exception: it keeps review decisions in that browser's local storage, never attachment file bytes.
- No automated decisions. The tool drafts and organizes evidence. It never makes findings, legal determinations or submissions. Only the responsible agency makes a determination.

**Limits to state honestly**

- Screening counts features that touch or intersect the review area. It does not compute affected acreage, legal buffers or thresholds.
- An empty screening result does not prove a resource is absent. Coverage still has to be checked.
- The boundary buffer is a construction parameter, not a regulatory setback.
- Handwriting recognition in Comments produces suggestions. A person checks every page before approval.

**Terminology**

- **Review area:** the shape around the site features plus any buffer. Not a property or project limit.
- **Project features:** the original site geometry.
- **Site group:** project features that share one outline. A project can have several, and together they form the review area.
- **Reference layer:** data screened against the review area.
- **Cite layer:** copies the current screening summary and notes into a worksheet.
- **Open items:** unfinished worksheet tasks with assignees and target dates.

## Brand Commitments

- Name: NEPA / SEPA Review Tool. Mark: `mark.svg`.
- Branding stays neutral, with no firm or agency identity. Users add their own logos through local templates.
- Copy uses plain language and says what a result does and does not show.

## Evidence on Hand

- Two fictional example projects on real USGS basemap tiles: Snoqualmie River Restoration and a trail corridor (`src/example.js`, `src/samples.js`).
- Three fictional comment scans with matching messages (`comments/samples/`) and a corrected example (`comments/Numbers-only-example.pdf`).
- Three sample figure and report templates (`templates/`).
- Agency sources, with the date the law was last checked (`REVIEW.md`, `src/resources.js`).

There are no testimonials, usage figures, client names, agency endorsements or measured handwriting accuracy. Do not invent them. Examples must stay fictional and labeled as such.

## Product Principles

1. **Keep project data with the user.** Any feature that would send or store it elsewhere is out of bounds. Say plainly when an optional action contacts a provider.
2. **Support judgment, never replace it.** Present evidence, gaps and prompts. Leave conclusions to the planner and the agency.
3. **Show the limits with the result.** Source, date, coverage and uncertainty belong beside the finding, including empty ones.
4. **Carry evidence through.** Work done on the map or in screening should reach the worksheet and draft, and stale evidence should be visible.
5. **Serve the working planner first.** Favor efficient repeat use, with help in context for people who are new to a step.

## Accessibility & Inclusion

No formal standard has been adopted. This is an open decision.

Existing support to keep: keyboard control of the map, focus that survives panel redraws and dialogs, labeled controls, and figure descriptions in Word exports. Known gaps: the map has not been tried with a screen reader, and high contrast support is not built.
