# Preparing a review

Start with the [local workflow](README.md#first-project). Keep confidential material on the approved system. Save the project regularly. Exported files are unencrypted and may contain restricted information. Check draft text, images, embedded metadata and feature attributes before sharing.

## What to prepare

| Path under Review | Useful work product | Confirm separately |
| --- | --- | --- |
| NEPA environmental assessment | Action, purpose and need, alternatives comparison, resource-specific effects, mitigation, uncertainty and record of coordination | [Level of review](https://nepa.gov/law-and-guidance/law) in section 106 of the act and agency finding or request for an EIS |
| NEPA environmental impact statement | Scoping record, alternatives including no action, effects, commitments, public comments and responses, draft and final milestones | [Statutory contents](https://nepa.gov/law-and-guidance/law) in section 102 of the act and the responsible agency’s current procedures |
| NEPA categorical exclusion | Exact authority, fit to the whole action, conditions and limits, extraordinary circumstances, evidence gaps and agency disposition | [CEQ agency inventories](https://nepa.gov/agency-nepa-implementation/agency-categorical-exclusions) and current agency text |
| Washington SEPA | Applicability, background, 16 elements, signature preparation, optional nonproject supplement, threshold decision and notice tracking | [Current state checklist](https://app.leg.wa.gov/wac/default.aspx?cite=197-11-960), local forms, deadlines and lead agency instructions |

The NEPA worksheets follow the act as amended by Public Law 119-155 on December 3, 2026. They were checked on December 24, 2026 against the [enrolled bill](https://www.govinfo.gov/content/pkg/BILLS-119hr2347enr/html/BILLS-119hr2347enr.htm) and the [compiled act](https://www.govinfo.gov/content/pkg/COMPS-10352/pdf/COMPS-10352.pdf). On that date the online [US Code](https://uscode.house.gov/us/usc/t42/s4336/) did not include the amendments yet. Agencies have until June 1, 2027 to update their procedures, so ask which version applies.

The worksheets group questions for drafting. Transfer the answers to the actual agency form and address each applicable subquestion. A reviewed item records a team member’s work. Only the responsible agency makes a determination. Assign the reviewer and due date to unresolved issues. Use **Comments** separately for correspondence. The review worksheet can cite the record by ID.

## Screening sources

Use **Add layer** for optional regional downloads or bring a local export. The named areas are small windows, not city limits. Check the displayed extent. For sites crossing an edge, select adjacent cells together or add them later. The picker combines cells for a service and checks for repeated features. Verify record IDs and dates when using overlapping data or separate local files. Coverage warnings use the bounding rectangle of the search and can be conservative for irregular sites. An extent warning concerns the requested area, not the underlying survey's completeness. Locally imported files have unknown coverage unless you document it. The app rejects service responses marked as truncated. Check source scales and dates even after a successful download.

| Source | What to verify |
| --- | --- |
| [USA Federal Lands](https://www.arcgis.com/apps/mapviewer/index.html?layers=5e92f2e0930848faa40480bcb4fdc44e) | Esri inventory from multiple federal sources, including BLM. Check actual ownership, administration and access with the agency. Retain source credits and check redistribution terms. |
| [Washington Ecology neighborhood map](https://apps.ecology.wa.gov/neighborhood/) | Compare cleanup points and nearby sites to [site reports](https://apps.ecology.wa.gov/cleanupsearch). Check site IDs, status, potential pathways, restrictions and controls. |
| [National Register](https://www.nps.gov/maps/full.html?mapId=7ad17cc9-b808-4ff8-a2f9-a99909164466) | Review point and polygon layers. [Public data](https://www.nps.gov/subjects/nationalregister/data-downloads.htm) exclude restricted information. Coordinate eligibility and consultation separately. |
| [Wilderness Connect](https://umontana.maps.arcgis.com/apps/webappviewer/index.html?id=a415bca07f0a4bee9f0e894b0db5c3b6) | Credit Wilderness Connect. Check designated areas, access, boundaries and inholdings with the manager. |
| [Wild and Scenic Rivers](https://www.fws.gov/rivers/map) | The interagency [river data](https://www.fws.gov/rivers/maps-graphics) use USFS linework. Confirm reach, corridor extent, designation, administering agency and study status. |
| [USFWS critical habitat](https://fws.maps.arcgis.com/apps/mapviewer/index.html?webmap=9d8de5e265ad4fe09893cf75b8dbfb77) | Check final polygons and lines plus proposed polygons. Verify applicable rules, species, proposed lines, marine data and effective dates independently. Use [IPaC](https://ipac.ecosphere.fws.gov/) for species review. |
| [National Wetlands Inventory](https://www.fws.gov/program/national-wetlands-inventory/data-download) | Confirm mapping dates and site conditions. Field delineation, jurisdiction and buffers need separate review. |

Some providers, including NPS during browser testing, restrict cross-origin requests. **Open GeoJSON** opens only the fixed area at the provider. Save the full feature collection as a .geojson file and return to **Load saved response** in the dialog for that cell. Retry the other cells separately. Check the source and date after import. If the provider reports an error or a partial result, use its GIS download and clip locally. For a separate file use **Choose a local file** and set its category and citation. No proxy is used.

## Agency starting points

- **Washington SEPA** — Check the entire proposal, exemptions, lead agency, prior reviews, likely impacts and mitigation. The lead agency handles the threshold determination. Use its current form and notice procedures. Some exemptions are only in the statute and not in the rules. See [RCW 43.21C](https://app.leg.wa.gov/RCW/default.aspx?cite=43.21C), [recent changes](https://ecology.wa.gov/regulations-permits/sepa/environmental-review/sepa-laws-rules), [Ecology’s handbook](https://apps.ecology.wa.gov/publications/documents/2506009.pdf), [checklist](https://app.leg.wa.gov/Wac/default.aspx?cite=197-11-960) and [SEPA Register](https://apps.ecology.wa.gov/separ/Main/SEPA/Search.aspx).
- **Federal NEPA** — Identify the federal action and decision maker. Confirm the applicable review path with that agency using the [statute](https://nepa.gov/law-and-guidance/law) and [agency procedures](https://nepa.gov/agency-nepa-implementation/agency-nepa-procedures-and-contacts). The [process diagram](https://nepa.gov/sites/default/files/documents/THE%20NEPA%20PROCESS-Jan2026.pdf) shows the act before the December 2026 amendments. Check the [history of rescinded CEQ regulations](https://nepa.gov/additional-resources/history-ceqs-nepa-regulations) when reading older examples.
- **Joint work** — Confirm whether existing analysis can be adopted under [WAC 197-11-610](https://app.leg.wa.gov/wAC/default.aspx?cite=197-11-610). Keep separate records of each agency’s decisions.
- **Evidence** — The Resources tab links to screening portals. Also check [Washington geology and hazards](https://dnr.wa.gov/washington-geological-survey/publications-and-data/geologic-information-portal), [Ecology cleanup records](https://apps.ecology.wa.gov/cleanupsearch) and [DAHP access requirements](https://dahp.wa.gov/project-review/wisaard-washington-information-system-for-architectural-and-archaeological-records-data). Record source, date, coverage, uncertainty and follow-up. Verify local rules and consultation needs independently.

## Public planning examples

The [consultant profile](https://eaest.com/about/) and [natural resources practice](https://eaest.com/service/natural-resources-management/) describe work across planning, science and permitting. The [Seattle floodplain amendments checklist](https://seattle.gov/documents/departments/sdci/codes/changestocodes/floodplain%20regulations/2024floodplainreglationssepachecklist.pdf) pairs citywide maps with numbered focus-area figures and sources. The [Port Orchard Downtown Subarea Plan EIS](https://www.ezview.wa.gov/Portals/_1976/Documents/Planned-Draft/Port%20Orchard_Downtown%20Subarea%20Plan%20EIS_Final%20Draft.pdf) identifies the city lead and consultant roles. Use these for presentation patterns only. No agency decision is automated.
