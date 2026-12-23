/**
 * Conferences share acronyms, so a short name never identifies a series: its id does. When two
 * series share a name, both need a `distinguisher`; neither gets the bare name for being first.
 */
export function checkSeries(series, venues) {
  const errors = [];
  const byId = new Map();
  for (const s of series) {
    if (byId.has(s.id)) errors.push(`series ${s.id}: duplicate id`);
    else byId.set(s.id, s);
  }

  const byName = new Map();
  for (const s of byId.values()) {
    const name = s.name.toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), s]);
  }
  for (const sharing of byName.values()) {
    if (sharing.length < 2) continue;
    const taken = new Set();
    for (const s of sharing) {
      const label = s.distinguisher?.trim().toLowerCase();
      if (!label) errors.push(`series ${s.id}: "${s.name}" is shared with ${sharing.filter((o) => o !== s).map((o) => o.id).join(', ')}, so it needs a distinguisher`);
      else if (taken.has(label)) errors.push(`series ${s.id}: distinguisher "${s.distinguisher}" is already used by another "${s.name}"`);
      taken.add(label);
    }
  }

  const editions = new Map();
  for (const v of venues) {
    if (!byId.has(v.seriesId)) {
      errors.push(`${v.id}: seriesId "${v.seriesId}" is not in series.json`);
      continue;
    }
    const year = v.id.match(/-(\d{4})$/)?.[1];
    const key = `${v.seriesId} ${year}`;
    if (year && editions.has(key)) errors.push(`${v.id}: ${v.seriesId} already has a ${year} edition, ${editions.get(key)}`);
    editions.set(key, v.id);
  }
  return errors;
}
