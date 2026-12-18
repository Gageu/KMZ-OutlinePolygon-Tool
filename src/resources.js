import { portals } from './catalog.js';
export const resources = {
  'Project screening maps': Object.values(portals),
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
      'CEQ · NEPA statute',
      'https://nepa.gov/law-and-guidance/law',
      'Identify the federal action, federal decision maker, funding and permit connections. Confirm applicability with the agency.',
    ],
    [
      'CEQ · Agency procedures and contacts',
      'https://nepa.gov/agency-nepa-implementation/agency-nepa-procedures-and-contacts',
      'Use the responsible agency’s current procedures. CEQ’s former government-wide implementing regulations have been rescinded.',
    ],
    [
      'CEQ · NEPA process chart',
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
      'USFWS · National Wetlands Inventory',
      'https://www.fws.gov/program/national-wetlands-inventory/data-download',
      'Review wetland types, imagery dates and gaps. Confirm site conditions and jurisdiction separately.',
    ],
    [
      'FEMA · Flood Map Service Center',
      'https://msc.fema.gov/portal/home',
      'Verify effective panels, dates, flood hazard areas and revisions against local floodplain rules.',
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
  ...Object.fromEntries(Object.entries(portals).map(([k, v]) => [k, v[2]])),
  wetland:
    'Check inventory dates and field delineation needs. Verify applicable buffers with the jurisdiction.',
  flood: 'Check effective flood maps, revisions and local development standards.',
  land: 'Verify land use designations and restrictions with the planning authority.',
  other: 'Check the source, coverage and date. Document any follow-up with the lead agency.',
};
