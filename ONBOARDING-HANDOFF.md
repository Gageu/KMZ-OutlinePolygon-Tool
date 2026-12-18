# First-run onboarding handoff

Continue on **codex/first-run-onboarding**, branched from **Main** at `fc9a474`. The user wants a design skeleton and a handoff for another agent. This is a working first pass. Get feedback on the layout before expanding it.

## Start here

Run `python -m http.server 8193 --bind 127.0.0.1` from the repo root and open http://127.0.0.1:8193/. No build or install needed. Click the application logo to return home. If home was skipped, uncheck **Start on the map next time** there.

- `src/start.js` contains the task list, inline SVG illustration, home markup, return control and optional preference. It reads only the fictional Snoqualmie example and six bundled tiles for the illustration. The outline is a schematic connection of the site points. Use the map editor for the verified query boundary.
- `index.html` and `start.css` define the home surface, header state and responsive layout. Home sits outside the editor. Keep the existing editor mounted so returning to a project preserves the user's current work.
- `src/app.js` calls `setupStart`, hides home in `navigate` and handles `home`, `resume`, `nepa` and `path`. Project creation, file input and sample replacement reuse the existing actions and unsaved-change confirmation. **Start from GIS data** creates a project. Adding features to the current project stays under Import data in the map editor.
- See `README.md` for existing functionality, `REVIEW.md` for agency sources and `templates/README.md` for report and figure templates. Comments is a separate workspace and opens in its own tab.

## Design direction

Make the purpose and first useful action clear within seconds. Keep the professional desktop-tool feel, restrained greens, plain language, dense task rows, real map content and recognizable file actions. Avoid a marketing landing page, generic card grids, splash screens and mandatory tours. Keep NEPA / SEPA branding neutral. Use fictional examples only.

The intended flow is start or open a project, choose a task, then learn in context. Task shortcuts operate on the current project. The NEPA chooser routes to EA, EIS or CE. SEPA opens directly. The example demonstrates the map and screening. Its review worksheets are still empty. Home is optional and always reachable. Only the skip preference is stored by this feature, under `review.skipStart`. No recent file names, project content, tracking, external fonts or remote map previews.

## Next steps in priority order

1. **Check the first render locally.** This pass checked generated markup, tile availability and existing tests. Browser layout and interactions remain unverified. Check desktop, narrow and mobile widths, keyboard focus, text wrapping, header controls and scroll. Confirm the preview fits and loads offline. Tune spacing in `start.css`. Consider a more obvious Home affordance if the logo is missed.
2. Test return to an unsaved worksheet, switching processes, canceling file dialogs and confirming or rejecting project replacement. Confirm the checkbox survives reload with storage enabled and the app still works when storage is denied. The preference skips home only. It never restores a project. Verify print output stays separate.
3. Add contextual help to empty Screening and Documents states. Explain how to import site geometry, select the boundary, download or add layers and export a draft. Hide help when it stops being useful. Include links to the relevant existing controls.
4. Flesh out the fictional example with evidence, a worksheet and an editable draft. Consider other distinct examples later, such as industrial cleanup or a corridor. Avoid inventing findings attributed to an actual agency.

## Working agreement

Keep changes small and use focused commits. Leave unrelated untracked `COMMENT-REVIEW-HANDOFF.md` and `package-lock.json` alone. No merge, push or publication was requested for this branch. The user explicitly wants to skip GitHub deployment checks going forward. Conserve their usage budget. Prefer short, targeted local checks. Browser file-chooser automation on this machine has stalled previously.

For a complete local regression pass use `node --test --test-concurrency=1 tests/run.test.mjs tests/review.test.mjs tests/workflows.test.mjs tests/cells.test.mjs`. This skeleton passed the 19 tests in the last three files. The geometry performance suite in `tests/run.test.mjs` has historically varied with CPU load.
