// "Export for incident trackers": maps Constancia reports to fields used by the
// AI Incident Database (AIID) and the OECD AI Incidents and Hazards Monitor (AIM).
// Draft mapping: field names come from the trackers' public guides (AIID editor guide,
// OECD AIM methodology) and must be confirmed with both projects (see README).
// Contact is never exported. The reporter's story is left out too: trackers are public, and
// a story can identify someone even after names are hidden. The advocate writes a neutral
// summary in `description` / `summary` before any real submission.

export const MAPPING_VERSION = '0.1-draft';

// Constancia harm -> OECD AIM harm type
const OECD_HARM = {
  privacy: 'Human or fundamental rights',
  consent: 'Human or fundamental rights',
  discrimination: 'Human or fundamental rights',
  denied_service: 'Economic/Property',
  pay_to_access_own_data: 'Economic/Property',
  inferred: 'Human or fundamental rights',
  safety: 'Physical',
  other: 'Other',
};

// Constancia harm -> OECD AI Principle most at stake
const OECD_PRINCIPLE = {
  privacy: 'Privacy & data governance',
  consent: 'Privacy & data governance',
  discrimination: 'Fairness',
  denied_service: 'Fairness',
  pay_to_access_own_data: 'Privacy & data governance',
  inferred: 'Privacy & data governance',
  safety: 'Robustness & digital security',
  other: null,
};

const uniq = (xs) => [...new Set(xs.filter(Boolean))];

function title(r) {
  const who = r.product || r.company || r.technology;
  return `${who}: ${r.harm.join(', ')} (Constancia ${r.id})`;
}

export function toTrackerRecord(r) {
  const date = r.happened_on || r.created_at.slice(0, 10);
  return {
    constancia_id: r.id,
    aiid: {
      title: title(r),
      description: '', // advocate writes a neutral summary; the story is not exported
      date,
      date_is_approximate: r.happened_on_uncertain || !r.happened_on,
      alleged_deployer_of_ai_system: uniq([r.company]),
      alleged_developer_of_ai_system: uniq([r.company]),
      alleged_harmed_or_nearly_harmed_parties: ['reporter (anonymous)'],
      language: r.lang.slice(0, 2),
      urls: r.evidence.map((e) => e.url).filter(Boolean),
    },
    oecd_aim: {
      title: title(r),
      summary: '', // same
      date,
      event_type: r.kind === 'incident' ? 'AI incident' : 'AI hazard',
      countries: uniq([r.country]),
      harm_types: uniq(r.harm.map((h) => OECD_HARM[h])),
      ai_principles: uniq(r.harm.map((h) => OECD_PRINCIPLE[h])),
      affected_stakeholders: ['Consumers'],
    },
    constancia_codes: { technology: r.technology, data_involved: r.data_involved, harm: r.harm },
  };
}

export function exportForTrackers(reports) {
  return {
    format: 'constancia-tracker-export',
    mapping_version: MAPPING_VERSION,
    mapping_status: 'draft: field names to be confirmed with AIID and OECD AIM before any real submission',
    exported_at: new Date().toISOString(),
    contact_removed: true,
    story_removed: true,
    records: reports.map(toTrackerRecord),
  };
}
