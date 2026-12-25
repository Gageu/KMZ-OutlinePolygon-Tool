# First-run onboarding handoff

Continue on the local **codex/first-run-onboarding** branch, branched from **Main** at `fc9a474`. The user asked for it to be pushed to GitHub on 2026-12-24. The earlier **claude/project-thread-x52cok** branch is no longer there. Push again only when the user asks. The user wants a design skeleton and a handoff for another agent. This is a working first pass. Get feedback on the layout before expanding it.

## Start here

Run `python -m http.server 8193 --bind 127.0.0.1` from the repo root and open http://127.0.0.1:8193/. No build or install needed. Click the application logo to return home. If home was skipped, uncheck **Start on the map next time** there.

- `src/start.js` contains the task list, inline SVG illustration, home markup, return control and optional preference. It reads only the fictional Snoqualmie example and six bundled tiles for the illustration. The outline approximates the example's buffered convex boundary from the site points and buffer. Use the map editor for the verified review area.
- `index.html` and `start.css` define the home surface, header state and responsive layout. Home sits outside the editor. Keep the existing editor mounted so returning to a project preserves the user's current work.
- `guide()` in `src/start.js` renders the step-by-step help in empty Screening and Documents pages. `screeningGuide` and `docsGuide` in `src/app.js` decide the steps from project state and hide the help once the project has site geometry, a verified boundary and reference layers. Nothing is stored.
- `src/app.js` calls `setupStart`, hides home in `navigate` and handles `home`, `resume`, `nepa` and `path`. Project creation, file input and sample replacement reuse the existing actions and unsaved-change confirmation. **Start from GIS data** creates a project. Adding features to the current project stays under Import data in the map editor.
- See `README.md` for existing functionality, `REVIEW.md` for agency sources and `templates/README.md` for report and figure templates. Comments is a separate workspace and opens in its own tab.

## Design direction

Make the purpose and first useful action clear within seconds. Keep the professional desktop-tool feel, restrained greens, plain language, dense task rows, real map content and recognizable file actions. Avoid a marketing landing page, generic card grids, splash screens and mandatory tours. Keep NEPA / SEPA branding neutral. Use fictional examples only.

The intended flow is start or open a project, choose a task, then learn in context. Task shortcuts operate on the current project. The NEPA chooser routes to EA, EIS or CE. SEPA opens directly. The example demonstrates the map, screening notes, a partly completed SEPA worksheet and a memo draft that links it. Its other worksheets are empty. Home is optional and always reachable. Only the skip preference is stored by this feature, under `review.skipStart`. No recent file names, project content, tracking, external fonts or remote map previews.

## Next steps in priority order

1. **Get layout feedback from the user.** Headless Chromium checked home at 1440×900, 1280×720, 1100×800, 820×1100 and 390×844. Text wraps, the preview fits and loads from bundled tiles, and the 1280×720 footer needs a short scroll. Leaving home now moves focus to the active workspace tab instead of dropping it, and the privacy control stays visible on home at every width. Home and the map were later checked on Windows with Segoe UI at 1440×900, and the map at 1000×760 and 390×844. The user said to proceed without answering the layout questions, so these defaults stand until they say otherwise. The logo stays the only way home, with no extra header tab, and its hover box was removed. The 1280×720 footer scroll is accepted. The preview approximates the buffered convex boundary instead of connecting the points.
2. The same pass confirmed return to the project, NEPA and SEPA switching, canceling the file chooser, confirming or rejecting project replacement, Start from GIS data, Open project, the checkbox across reloads and the app with storage denied, all without console errors. Print stays separate through the existing `@media print` rule that shows only `#print`. Retest these if the flow changes.
3. Done: contextual help in empty Screening and Documents states, with buttons for Import data, Filter features, Boundary, Add layer, Download map areas, Screening and Review. Review shows the same kind of help until the current process has its first response. The help markup uses the `steps` class because the worksheet already uses `guide`. The map now shows one next step above the sheet when a project has no site, has filtered out every feature, or still uses the US overview (`mapGuide()` in `src/app.js`). Each tip can be hidden until another project opens.
4. Done: `src/example.js` now adds layer notes, seven SEPA responses with fictional roles and rolling target dates, and a memo with map, screening, worksheet, sources and next-step sections. Every response starts with "Example only." and none attributes a finding to a real agency. `trailExample()` adds a second example, a fictional trail corridor on the same bundled tiles that follows the NEPA categorical exclusion worksheet. It stores a map view so the figure stays inside tile coverage. Home lists it under the main example card and the project menu lists both. Later examples need their own bundled tiles or the coordinate grid.

5. Done after the first pass, in small commits on this branch:
   - Undo and redo (`src/history.js`, memory only), saving to the same file, an unsaved-changes marker, and keyboard focus that survives panel redraws and dialogs (`src/focus.js`).
   - Typed coordinates, several files per import, one reference layer per shapefile in a ZIP, CSV delimiters and keyboard control of the map.
   - Legend symbols that match geometry, layer colors and order, and feature labels.
   - Word drafts with heading styles, page numbers, figure descriptions and a screening results table.
   - Open items sorted by target date, filtered by assignee, with overdue items marked.
   - Fixes from two review rounds. Saving: edits, copies and project switches during a slow write, and a message when a file cannot be written. Imports: ambiguous pasted coordinates, inch marks and `PK` columns in CSV files, NAD27 shapefiles, damaged or non-UTF-8 KML and GPX, rotated overlays, and folders that were switched off. Exports and frozen figures always wait for the boundary.
   - From a ranked list of ideas on 2026-12-24: NEPA prompts and links for the December 2026 amendments, SEPA exemptions in the statute, flood and wetland map links, a note and an include button for features switched off in a KML, paged downloads for busy cells, one name (**Review area**) for the buffered polygon, checks for out-of-date citations, Word and print copies without tracking details, and a message when the app cannot start. A NEPA practitioner should read the new prompts. `lawChecked` in `src/resources.js` holds the date the law was last checked. Change it only after checking again.
6. Still open: test Save and Open with the real Chrome or Edge file windows, which were only checked with stand-ins, and try the map with a screen reader. The scale bar can cover feature labels beside it. Next ideas from the same list, most useful first: the lettered SEPA checklist questions, showing a screening match on the map, drawing a site outline, an assignment list from Comments, retrying failed map tiles, and high contrast support.

7. **Start here next time.** Paused on 2026-12-24 with no fixes made for these review findings on `de5f266`, `f2ebeaa` and `88d7dfe`. Three reviewers reproduced or quoted them, but the planned second check did not run. Fix them before pushing.
   - High, found twice: two layers with the same name and source overwrite each other's citation, and **Update citation** can insert the wrong layer's result (`cite` and `staleCitations` in `src/evidence.js`). Give repeated imports distinct names in `addFiles`, and never replace automatically when two layers share a first line.
   - Medium: citations are matched inside other text, so a layer whose name ends another layer's name can rewrite its citation. Match only at the start of a line.
   - Medium, found twice: `omitted` features are copied in full at every undo step. Share them in `src/history.js` the way `features` are.
   - Medium: records without coordinates are skipped with no note (`geoFeatures` in `src/layers.js`). Count them in the layer's `limits`.
   - Medium, found twice: **Apply** in Layer details removes line breaks from the source of a multi-cell download, which marks its citations as renamed. Keep the stored source when the field was not edited.
   - Medium: the engagement prompt in `src/workflows.js` omits the brief purpose and need statement that sponsors also submit, and that the 20 pages include citations and appendices.
   - Low: the alternatives prompt should exempt no action from the purpose and goals test. **Cite layer** without a verified boundary replaces a good citation. A note typed in the evidence box and also added to the layer notes is duplicated by an update. Import warnings appear twice in the message. The out-of-date notice for multi-cell layers shows a source address first. Ctrl+Z right after **Update citation** does nothing, because focus is in the text field. `src/example.js` still says "review boundary" in four places.

There is no autosave on purpose, because project files are sensitive and nothing about them is stored in the browser.

## Working agreement

Keep changes small and use focused commits. Leave unrelated untracked `COMMENT-REVIEW-HANDOFF.md` and `package-lock.json` alone. No merge or Pages publication was requested for this branch. The user explicitly wants to skip GitHub deployment checks going forward. Conserve their usage budget. Prefer short, targeted local checks. Browser file-chooser automation on this machine has stalled previously.

For a complete local regression pass use `node --test --test-concurrency=1 tests/*.test.mjs`. The geometry performance suite in `tests/run.test.mjs` has historically varied with CPU load.
