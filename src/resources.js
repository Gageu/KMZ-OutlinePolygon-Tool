import { mapSites } from './catalog.js';

// Change this date only after reading the federal and state sources again.
export const lawChecked =
  'NEPA and SEPA law last checked December 24, 2026. The NEPA worksheets follow the act as amended by Public Law 119-155 on December 3, 2026. Check for later changes.';
export const resources = {
  'Project screening maps': Object.values(mapSites),
  'Washington SEPA': [
    [
      'Ecology · SEPA Handbook',
      'https://apps.ecology.wa.gov/publications/documents/2506009.pdf',
      'Define the entire proposal and identify exemptions, the lead agency and existing analysis. The agency evaluates impacts and mitigation before a DNS, mitigated DNS or determination of significance and EIS process.',
    ],
    [
      'Washington · SEPA rules',
      'https://app.leg.wa.gov/wac/default.aspx?cite=197-11',
      'Check WAC 197-11 and current law alongside agency procedures. Review notice, comment and adoption requirements for the specific action.',
    ],
    [
      'Washington · SEPA statute',
      'https://app.leg.wa.gov/RCW/default.aspx?cite=43.21C',
      'Check exemptions here as well as in the rules. Some, such as those for housing near transit and small solar projects, are only in the statute.',
    ],
    [
      'Ecology · Changes to SEPA law',
      'https://ecology.wa.gov/regulations-permits/sepa/environmental-review/sepa-laws-rules',
      'See recent legislation, effective dates and rule updates.',
    ],
    [
      'Environmental checklist · WAC 197-11-960',
      'https://app.leg.wa.gov/Wac/default.aspx?cite=197-11-960',
      'Check background, environmental elements, signature and the supplement for nonproject actions. Use the requesting agency’s current form.',
    ],
    [
      'Ecology · SEPA Register',
      'https://apps.ecology.wa.gov/separ/Main/SEPA/Search.aspx',
      'Find related proposals, notices and prior environmental review. Check the lead agency file for attachments.',
    ],
    [
      'Seattle SDCI · SEPA permits',
      'https://www.seattle.gov/construction-and-inspections/permits/permits-we-issue-%28a-z%29/land-use--master-use-permit---state-environmental-policy-act-%28sepa%29',
      'For Seattle projects, confirm local thresholds, submittal guidance and review process.',
    ],
  ],
  'Federal NEPA': [
    [
      'CEQ · Agency categorical exclusions',
      'https://nepa.gov/agency-nepa-implementation/agency-categorical-exclusions',
      'Locate candidate exclusions. Confirm authority, current scope, limits and exceptions with the responsible agency.',
    ],
    [
      'CEQ · NEPA statute as amended December 2026',
      'https://nepa.gov/law-and-guidance/law',
      'Identify the federal action, federal decision maker, funding and permit connections. Confirm applicability with the agency.',
    ],
    [
      'CEQ · Agency procedures and contacts',
      'https://nepa.gov/agency-nepa-implementation/agency-nepa-procedures-and-contacts',
      'Use the responsible agency’s current procedures. Agencies have until June 1, 2027 to update them for the December 2026 amendments, so confirm which version applies. CEQ’s former government-wide implementing regulations have been rescinded.',
    ],
    [
      'CEQ · NEPA process chart, before the December 2026 amendments',
      'https://nepa.gov/sites/default/files/documents/THE%20NEPA%20PROCESS-Jan2026.pdf',
      'The agency considers categorical exclusions, environmental assessments and environmental impact statements. Track the rationale, alternatives, public involvement and agency decision.',
    ],
  ],
  'Maps & consultation': [
    [
      'WDFW · PHS on the Web',
      'https://geodataservices.wdfw.wa.gov/hp/phs/',
      'Export the boundary as a zipped shapefile. Check the area of interest in PHS and save the report and date. No mapped record does not establish absence.',
    ],
    [
      'WDFW · Priority Habitats and Species',
      'https://wdfw.wa.gov/species-habitats/at-risk/phs/maps',
      'Check coverage, data restrictions and options for additional records. Protect sensitive locations.',
    ],
    [
      'USFWS · IPaC',
      'https://ipac.ecosphere.fws.gov/',
      'Check listed species and request an official species list when appropriate. A critical habitat overlay alone cannot resolve effects or consultation.',
    ],
    [
      'USGS · The National Map',
      'https://www.usgs.gov/faqs/what-are-base-map-services-or-urls-used-national-map',
      'Check terrain, streams and access. The USGS Topo layer is a cartographic reference.',
    ],
    [
      'Seattle SDCI · Environmentally critical areas',
      'https://www.seattle.gov/construction-and-inspections/permits/permits-we-issue-%28a-z%29/land-use--master-use-permit---environmentally-critical-areas-%28eca%29',
      'Check local steep slopes, landslide hazards, riparian corridors and critical areas. Verify buffers with the jurisdiction.',
    ],
    [
      'Washington DAHP · WISAARD',
      'https://wisaard.dahp.wa.gov/',
      'Coordinate cultural resource review with the lead agency, DAHP and affected Tribes. Respect restricted access and avoid publishing sensitive sites.',
    ],
  ],
};
export const followup = {
  ...Object.fromEntries(Object.entries(mapSites).map(([k, v]) => [k, v[2]])),
  wetland:
    'Check inventory dates and field delineation needs. Verify applicable buffers with the jurisdiction.',
  flood: 'Check effective flood maps, revisions and local development standards.',
  land: 'Verify land use designations and restrictions with the planning authority.',
  other: 'Check the source, coverage and date. Document any follow-up with the lead agency.',
};
