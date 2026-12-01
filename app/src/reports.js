// Advocate-side pure functions: filters, counts, exports. Decrypted reports stay in memory only.

export const FILTER_FIELDS = ['kind', 'technology', 'company', 'harm', 'country'];

export function filterOptions(reports) {
  const opts = {};
  for (const f of FILTER_FIELDS) {
    const vals = new Set();
    for (const r of reports) for (const v of [].concat(r[f])) if (v) vals.add(v);
    opts[f] = [...vals].sort();
  }
  return opts;
}

export function applyFilters(reports, filters) {
  return reports.filter((r) => FILTER_FIELDS.every((f) => {
    const want = filters[f];
    if (!want) return true;
    return Array.isArray(r[f]) ? r[f].includes(want) : r[f] === want;
  }));
}

// Groups of 2 or more reports with the same company and harm. `data` lists data types
// shared by every report in the group (e.g. "brain").
export function clusterCounts(reports) {
  const groups = new Map();
  for (const r of reports) {
    if (!r.company) continue;
    for (const harm of r.harm) {
      const key = `${r.company.trim().toLowerCase()}|${harm}`;
      if (!groups.has(key)) groups.set(key, { company: r.company.trim(), harm, ids: [], reports: [] });
      groups.get(key).ids.push(r.id);
      groups.get(key).reports.push(r);
    }
  }
  return [...groups.values()]
    .filter((g) => g.ids.length >= 2)
    .map(({ reports: rs, ...g }) => ({
      ...g,
      count: g.ids.length,
      data: rs[0].data_involved.filter((d) => rs.every((r) => r.data_involved.includes(d))),
    }))
    .sort((a, b) => b.count - a.count || a.company.localeCompare(b.company) || a.harm.localeCompare(b.harm));
}

const withoutContact = ({ contact, ...rest }) => rest; // eslint-disable-line no-unused-vars

export function exportJSON(reports) {
  return { format: 'constancia-reports', schema_version: 1, exported_at: new Date().toISOString(),
    contact_removed: true, reports: reports.map(withoutContact) };
}
