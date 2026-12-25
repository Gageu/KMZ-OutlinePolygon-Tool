# First-run onboarding handoff

Continue on **claude/project-thread-x52cok** on GitHub. It starts with the same commit as the local **codex/first-run-onboarding** branch, branched from **Main** at `fc9a474`, so either can fast-forward to the other. The user wants a design skeleton and a handoff for another agent. This is a working first pass. Get feedback on the layout before expanding it.

## Start here

Run `python -m http.server 8193 --bind 127.0.0.1` from the repo root and open http://127.0.0.1:8193/. No build or install needed. Click the application logo to return home. If home was skipped, uncheck **Start on the map next time** there.

- `src/start.js` contains the task list, inline SVG illustration, home markup, return control and optional preference. It reads only the fictional Snoqualmie example and six bundled tiles for the illustration. The outline approximates the example's buffered convex boundary from the site points and buffer. Use the map editor for the verified query boundary.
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

## Working agreement

Keep changes small and use focused commits. Leave unrelated untracked `COMMENT-REVIEW-HANDOFF.md` and `package-lock.json` alone. No merge or Pages publication was requested for this branch. The user explicitly wants to skip GitHub deployment checks going forward. Conserve their usage budget. Prefer short, targeted local checks. Browser file-chooser automation on this machine has stalled previously.

For a complete local regression pass use `node --test --test-concurrency=1 tests/*.test.mjs`. The geometry performance suite in `tests/run.test.mjs` has historically varied with CPU load.
