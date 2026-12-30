// Prompt identifiers are scoped by review path. Only the alternatives table
// is shared between assessment and impact statement.
export const paths = {
  ea: 'NEPA · Environmental assessment',
  eis: 'NEPA · Environmental impact statement',
  ce: 'NEPA · Categorical exclusion',
  sepa: 'Washington · SEPA checklist',
};
export const stages = { open: 'Open', pending: 'Follow-up', ready: 'Reviewed', na: 'Not applicable' };
const scope = [
  [
    'decision',
    'Federal action and lead agency',
    'Identify the federal permit, funding or decision, responsible official and cooperating agencies. Ask the lead agency whether this is a major Federal action or is excluded, for example because federal funding or control is minimal. Ask whether a state or Tribal review, such as SEPA, already serves the same purpose. Record the answers and which version of the agency’s procedures applies.',
  ],
  [
    'action',
    'Proposed action',
    'Describe construction, operation, timing, disturbance, connected activities and the complete action. Separate the actual footprint from the review area on the map.',
  ],
  [
    'need',
    'Purpose and need',
    'What problem must the agency address? Include the project sponsor’s goals where they apply. Record objectives and constraints without prescribing the outcome.',
  ],
  [
    'area',
    'Study areas and baseline',
    'Describe existing conditions, dates, spatial limits and data gaps. Define a relevant study area for each resource.',
  ],
];
const resources = [
  [
    'land',
    'Land and access',
    'Identify ownership, easements, access, plans, designated wilderness and possible conflicts. Check the managing agency.',
    'land federal wilderness',
  ],
  [
    'water',
    'Water, wetlands and floodplains',
    'Identify waters, flood risk, drainage and regulated river reaches. Explain potential changes in flow, quality, crossings and habitat.',
    'wetland flood river',
  ],
  [
    'species',
    'Wildlife and vegetation',
    'Record species, habitats, surveys, seasonal use and potential disturbance. Check proposed and final designations separately.',
    'habitat wilderness',
  ],
  [
    'history',
    'Historic and cultural resources',
    'Describe surveys, relevant areas of potential effects and coordination with preservation authorities and Tribes. Protect restricted locations.',
    'historic',
  ],
  [
    'hazards',
    'Soils, contamination and safety',
    'Check geology, erosion, hazardous materials, cleanup status, controls and exposure pathways.',
    'cleanup',
  ],
  [
    'people',
    'Communities and infrastructure',
    'Identify affected people and services. Address traffic, public health, displacement, access, noise and recreation.',
  ],
  [
    'air',
    'Air, energy and other effects',
    'Identify emissions, energy and resource use, methods and other relevant issues. Explain exclusions and uncertainties.',
  ],
];
const consult = [
  [
    'consult',
    'Coordination and consultation',
    'Log agencies, Tribal contacts, consultation milestones, outstanding approvals and documents. Distinguish requests from completed consultations.',
  ],
  [
    'engage',
    'Public involvement',
    'Identify notices, outreach, access to materials, comments, responses and changes. Cite the comment record. A sponsor applying for a federal approval that needs an EA or EIS also submits a list of known permits and approvals, a brief purpose and need with the location and known alternatives where practicable, and a record of early engagement. That record is limited to 20 pages, including citations and appendices.',
  ],
  [
    'measures',
    'Mitigation and commitments',
    'List avoidance, minimization, residual effects, monitoring, responsible party, timing and enforcement mechanism.',
  ],
];
const alternatives = [
  [
    'choices',
    'Alternatives considered',
    'Explain the range, feasibility, screening criteria and reasons for dropping options. Ask the lead agency to confirm that each option except no action meets the purpose and need and the goals of any non-Federal sponsor. Describe the no-action baseline.',
  ],
  [
    'matrix',
    'Compare alternatives',
    'Compare the same endpoints, units and timeframes across alternatives. Document methods and material trade-offs.',
  ],
];
const track = {
  ea: [
    ['Action and context', scope],
    ['Alternatives', alternatives],
    ['Affected environment and effects', resources],
    ['Coordination and mitigation', consult],
    [
      'Agency review',
      [
        [
          'significance',
          'Significance and uncertainty',
          'Explain the evidence for the level of effects, unresolved risks and need for additional study.',
        ],
        [
          'eaRecord',
          'Decision record',
          'Record the agency’s actual finding of no significant impact or direction to prepare an EIS, date, conditions and document reference. Leave open until confirmed. An assessment is limited to 75 pages, not counting citations and appendices, and is normally due within one year. Confirm the start date with the agency.',
        ],
      ],
    ],
  ],
  eis: [
    [
      'Purpose and scope',
      [
        ...scope,
        [
          'notice',
          'Notice and scoping',
          'Record the notice of intent, its comment period, significant issues, scope changes, cooperating roles, schedule and public record. The notice asks for comments on alternatives, impacts and relevant information, and describes the general location with a summary of any map data. An EIS is limited to 150 pages, or 300 if extraordinarily complex, not counting citations and appendices, and is normally due within two years. Confirm the start date with the agency.',
        ],
      ],
    ],
    ['Alternatives', alternatives],
    ['Affected environment and effects', resources],
    [
      'Impact statement',
      [
        [
          'avoidable',
          'Unavoidable adverse effects',
          'Describe reasonably foreseeable adverse effects that remain under each alternative. Identify uncertainty and potential responses.',
        ],
        [
          'productivity',
          'Short-term use and long-term productivity',
          'Explain trade-offs in land, ecosystem functions and community resources over time.',
        ],
        [
          'commitments',
          'Irreversible and irretrievable commitments',
          'Identify resources permanently lost or committed and the time horizon.',
        ],
        [
          'preferred',
          'Comparison and agency preference',
          'Summarize alternatives, no-action consequences, supporting evidence and any agency-identified preference.',
        ],
      ],
    ],
    ['Coordination and mitigation', consult],
    [
      'Draft to decision',
      [
        [
          'deis',
          'Draft EIS and comments',
          'Ask whether the agency will issue a draft EIS for comment. If so, record filing, circulation, comment periods, substantive comments and response locations. Use More > Comment review to organize correspondence.',
        ],
        [
          'feis',
          'Final EIS and changes',
          'Explain revisions, new information, responses, remaining disagreements, references and distribution.',
        ],
        [
          'rod',
          'Agency decision and implementation',
          'Cite the actual decision record, rationale, implementation commitments and follow-up. Do not infer approval.',
        ],
      ],
    ],
  ],
  ce: [
    [
      'Action and authority',
      [
        scope[0],
        scope[1],
        [
          'authority',
          'Candidate exclusion',
          'Cite the current agency procedure or statute, CE identifier, effective date and exact scope. Identify any authority for using another agency’s exclusion. If exclusions are combined, cite each one and ask the agency to confirm the combination. The same or similar exclusions with size, acreage or dollar limits cannot be used repeatedly for one action.',
        ],
        [
          'criteria',
          'Category fit and limits',
          'Match every component to the category. Compare size, thresholds, conditions and exceptions against the complete action. Identify anything outside its scope.',
        ],
      ],
    ],
    [
      'Agency-specific checks',
      [
        [
          'circumstances',
          'Extraordinary circumstances',
          'List the agency’s applicable tests verbatim from its current procedure in your notes. Evaluate each with evidence, context and unresolved issues.',
        ],
        [
          'sensitive',
          'Sensitive resources',
          'Check protected land, cultural resources, listed species, water and risk of contamination. Document coverage gaps and field needs.',
          'federal land historic habitat wetland river flood wilderness cleanup',
        ],
        [
          'changes',
          'Changes and unresolved effects',
          'Identify new facts, design changes, connected actions and potential effects that warrant further agency review.',
        ],
        consult[0],
      ],
    ],
    [
      'Agency review',
      [
        [
          'ceRecord',
          'Documentation and disposition',
          'Identify required forms, documentation and responsible reviewer. Record only the agency’s decision or request for more analysis.',
        ],
      ],
    ],
  ],
  sepa: [
    [
      'Review setup',
      [
        [
          'lead',
          'Applicability and lead agency',
          'Define the entire proposal and agency decisions. Check exemptions in the SEPA rules, the statute and local code, including local thresholds, and record the citation relied on. Confirm lead agency and current SEPA procedures.',
        ],
        [
          'prior',
          'Existing analysis',
          'Check the SEPA Register, prior studies and federal review. Ask the agency about adoption, addenda or additional work.',
        ],
      ],
    ],
    [
      'A · Background',
      [
        [
          'contact',
          'A1–5 · Applicant and contacts',
          'Provide project and applicant names, contact details, checklist date and requesting agency.',
        ],
        [
          'timing',
          'A6–7 · Schedule and extensions',
          'Describe timing, phases, future additions, expansion and related proposals.',
        ],
        [
          'permits',
          'A8–10 · Studies and permits',
          'List available environmental information, pending applications and approvals needed.',
        ],
        [
          'description',
          'A11–12 · Proposal and location',
          'Describe all components and dimensions, location, property identifiers, map and site plan references.',
        ],
      ],
    ],
    [
      'B · Environmental elements',
      [
        [
          'earth',
          '1. Earth',
          'Identify slope, soil, erosion, fill and grading quantities, unstable land and impervious cover.',
        ],
        ['air', '2. Air', 'Identify emissions from construction and operation, odors and nearby sources.'],
        [
          'water',
          '3. Water',
          'Cover surface water, floodplains, work in water, withdrawals, groundwater, discharges and runoff.',
          'river wetland flood',
        ],
        [
          'plants',
          '4. Plants',
          'List existing and removed vegetation, listed and invasive species, landscaping and habitat changes.',
          'habitat wetland',
        ],
        [
          'animals',
          '5. Animals',
          'Identify observed or likely species, listed wildlife, migration routes, aquatic resources and invasive species.',
          'habitat river',
        ],
        [
          'energy',
          '6. Energy and natural resources',
          'Describe fuels, demand, renewable opportunities and effects on adjacent solar potential.',
        ],
        [
          'health',
          '7. Environmental health',
          'Review chemical use, past contamination, hazards, response services and noise by time and duration.',
          'cleanup',
        ],
        [
          'use',
          '8. Land and shoreline use',
          'Check current uses, structures, zoning, plans, shoreline designation, critical areas and displacement.',
          'federal land wilderness flood',
        ],
        ['housing', '9. Housing', 'Identify units by affordability and type added, lost or displaced.'],
        ['aesthetics', '10. Aesthetics', 'Describe height, materials, scale, views and visual changes.'],
        ['light', '11. Light and glare', 'Describe sources, timing, receptors, safety and spillover.'],
        [
          'recreation',
          '12. Recreation',
          'Identify nearby recreation, access, displacement and replacement opportunities.',
          'wilderness river',
        ],
        [
          'cultural',
          '13. Historic and cultural preservation',
          'Check known and potentially eligible resources, surveys, Tribal coordination and discovery procedures.',
          'historic',
        ],
        [
          'transport',
          '14. Transportation',
          'Describe access, transit, parking, trips, freight, safety, multimodal connections and improvements.',
        ],
        [
          'services',
          '15. Public services',
          'Describe increased demands for police, fire, education and other services.',
        ],
        [
          'utilities',
          '16. Utilities',
          'Describe available utilities, proposed connections, routing and providers.',
        ],
      ].map(([id, label, question, kinds]) => [
        'sepa_' + id,
        label,
        question + ' Describe probable impacts and measures to reduce them.',
        kinds,
      ]),
    ],
    [
      'C · Signature',
      [
        [
          'signature',
          'Signature preparation',
          'Identify the responsible preparer, title, organization, date and outstanding verifications. Sign the current agency form separately.',
        ],
      ],
    ],
    [
      'D · Nonproject actions',
      [
        [
          'd1',
          '1. Pollution and noise',
          'Evaluate future discharges, emissions, hazardous substances, noise and mitigation.',
        ],
        [
          'd2',
          '2. Plants and animals',
          'Evaluate effects on habitat, fish, wildlife and plants.',
          'habitat wetland',
        ],
        ['d3', '3. Energy and materials', 'Evaluate energy and natural resource depletion.'],
        [
          'd4',
          '4. Sensitive areas',
          'Review designated, protected, historic, agricultural, forest and critical areas.',
          'historic wilderness wetland habitat flood',
        ],
        [
          'd5',
          '5. Land and shoreline use',
          'Evaluate compatibility with existing and planned uses.',
          'land federal',
        ],
        ['d6', '6. Transportation and public services', 'Evaluate added demand and infrastructure needs.'],
        [
          'd7',
          '7. Environmental protections',
          'Identify potential conflicts with applicable environmental laws and plans.',
        ],
      ],
    ],
    [
      'Agency follow-up',
      [
        [
          'threshold',
          'Threshold determination',
          'Record the agency’s DNS, mitigated DNS, or determination of significance and scoping, as applicable. Cite conditions, dates and responsible official.',
        ],
        [
          'notices',
          'Notice, comments and next actions',
          'Record required notices, distribution, Register entry, comment and appeal periods, responses, mitigation tracking and any EIS steps. Confirm dates with the lead agency.',
        ],
      ],
    ],
  ],
};
export function newReview() {
  return {
    path: 'ea',
    nonproject: false,
    records: {},
    matrix: {
      names: ['No action', 'Proposed action'],
      rows: [
        ['Land and access', '', ''],
        ['Water and wildlife', '', ''],
        ['Community effects', '', ''],
      ],
    },
  };
}
export function groups(review, path = review.path) {
  return track[path].filter(([title]) => review.nonproject || !title.startsWith('D ·'));
}
export function record(review, key, path = review.path) {
  return (review.records[path + '_' + key] ??= { text: '', source: '', status: 'open', owner: '', due: '' });
}
export function checked(r) {
  return (r.status === 'ready' || r.status === 'na') && !!r.text.trim();
}
export function reviewStatus(review, path = review.path) {
  const items = groups(review, path).flatMap(([, tasks]) => tasks);
  const outstanding = items.filter(([key]) => !checked(record(review, key, path)));
  return { total: items.length, done: items.length - outstanding.length, outstanding };
}
// The outstanding items for one assignee, or for everyone, by target date with
// undated items last. The @ keeps names apart from the other group keys.
export function openItems(review, owner, today) {
  const people = new Map();
  const all = reviewStatus(review).outstanding.map(([key, label]) => {
    const item = record(review, key);
    const name = item.owner.trim();
    const group = name ? '@' + name.toLowerCase() : 'none';
    if (!people.has(group)) people.set(group, { key: group, label: name || 'Unassigned', count: 0 });
    people.get(group).count++;
    return { key, label, item, name, group, overdue: !!item.due && item.due < today };
  });
  const sorted = [...people.values()].sort(
    (a, b) => (a.key === 'none') - (b.key === 'none') || a.label.localeCompare(b.label),
  );
  const choices = sorted.length > 1 ? [{ key: '', label: 'Everyone', count: all.length }, ...sorted] : [];
  const chosen = choices.some(({ key }) => key === owner) ? owner : '';
  const date = ({ item }) => item.due || '~';
  const items = all
    .filter(({ group }) => !chosen || group === chosen)
    .sort((a, b) => (date(a) < date(b) ? -1 : +(date(a) > date(b))));
  return { items, choices, owner: chosen };
}
// Limit each printed table to three alternatives so that long descriptions
// remain readable on letter paper. Repeat the topic column in each table.
function comparisonTables({ names, rows }) {
  const tables = [];
  for (let i = 0; i < names.length; i += 3) {
    tables.push({
      rows: [
        ['Topic', ...names.slice(i, i + 3).map((v) => v.trim() || 'Alternative')],
        ...rows.map(([topic, ...cells]) => [
          topic.trim() || 'Unnamed topic',
          ...cells.slice(i, i + 3).map((v) => v.trim() || '[Open]'),
        ]),
      ],
    });
  }
  return tables;
}
export function validateReview(r) {
  const m = r?.matrix;
  if (
    !r ||
    typeof r.path !== 'string' ||
    !Object.hasOwn(paths, r.path) ||
    typeof r.nonproject !== 'boolean' ||
    !r.records ||
    typeof r.records !== 'object' ||
    Array.isArray(r.records) ||
    !Array.isArray(m?.names) ||
    m.names.length < 2 ||
    !m.names.every((v) => typeof v === 'string') ||
    !Array.isArray(m.rows) ||
    !m.rows.every(
      (row) =>
        Array.isArray(row) && row.length === m.names.length + 1 && row.every((v) => typeof v === 'string'),
    ) ||
    Object.values(r.records).some(
      (v) =>
        !v ||
        typeof v.status !== 'string' ||
        !Object.hasOwn(stages, v.status) ||
        !['text', 'source', 'owner', 'due'].every((k) => typeof v[k] === 'string') ||
        (v.cited !== undefined && (!Array.isArray(v.cited) || !v.cited.every((t) => typeof t === 'string'))),
    )
  )
    throw Error('Invalid review data.');
}
// Without tracking, a copy leaves out who is assigned, when and the status. A
// prompt with no response is still marked, so that gaps stay visible.
export function reviewSections(review, path = review.path, tracking = true) {
  const parts = groups(review, path).map(([heading, tasks]) => ({
    heading,
    tables: tasks.some(([key]) => key === 'matrix') ? comparisonTables(review.matrix) : [],
    text: '',
    items: tasks.map(([key, label]) => {
      const r = record(review, key, path);
      return {
        title: label,
        status: !tracking
          ? ''
          : [
              checked(r) ? stages[r.status] : r.status === 'pending' ? 'Follow-up' : 'Open',
              r.owner && 'Assigned to ' + r.owner,
              r.due && 'Target ' + r.due,
            ]
              .filter(Boolean)
              .join(' · '),
        text: r.text || '[Response pending]',
        source: r.source ? 'Evidence: ' + r.source : '',
      };
    }),
  }));
  return parts;
}
