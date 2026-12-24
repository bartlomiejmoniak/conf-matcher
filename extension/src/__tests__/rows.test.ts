import { describe, expect, it } from 'vitest';
import taxonomy from '../../../data/taxonomy.json';
import type { Deadline, Taxonomy, Venue } from '../../../src/lib/types';
import { extract } from '../extract';
import { applyRows, rowsFor } from '../rows';

const tax = taxonomy as unknown as Taxonomy;
const URL_ = 'https://example.org/cfp';
const read = (...lines: string[]) => extract({ url: URL_, title: '', heading: '', jsonLd: [], lines }, tax);
const venue = (deadlines: Deadline[], more: Partial<Venue> = {}): Venue => ({
  id: 'x-2027', seriesId: 'x', name: 'X 2027', fullName: 'X Conference', kind: 'conference',
  location: { city: 'Oslo', country: 'Norway', format: 'in-person' }, event: { start: null, end: null }, topics: ['robotics'],
  rankings: {}, acceptance: { latestPct: null, latestYear: null }, review: { blinding: 'unspecified' }, integrityFlag: null,
  links: { cfp: URL_ }, source: { verifiedOn: '2026-08-01', urls: [URL_], confidence: 'confirmed' }, deadlines, ...more,
});
const paper = (date: string, more: Partial<Deadline> = {}): Deadline => ({ stage: 'Paper', date, timezone: 'AoE', ...more });
const compare = (v: Venue, ...lines: string[]) => {
  const { rows, unused } = rowsFor(read(...lines), v, URL_, tax);
  const changed = rows.filter((r) => r.status !== 'same');
  return { rows, unused, statuses: rows.map((r) => r.status), after: applyRows(v, changed) };
};
const projected = { source: { verifiedOn: '2026-08-01', urls: [URL_], confidence: 'projected' as const } };

describe('a deadline against the record', () => {
  it('same date: nothing to confirm', () =>
    expect(compare(venue([paper('2027-01-20')]), 'Paper: Jan 20, 2027 AoE').statuses).toEqual(['same']));
  it('later: an extension, with the original kept', () => {
    const c = compare(venue([paper('2027-01-20')]), 'Paper: Jan 27, 2027 AoE');
    expect(c.statuses).toEqual(['change']);
    expect(c.after.deadlines).toEqual([paper('2027-01-20', { extendedTo: '2027-01-27', extensionNote: 'later date on the CFP page' })]);
  });
  it('says so when the page itself calls it an extension', () =>
    expect(compare(venue([paper('2027-01-20')]), 'Paper: \uE000Jan 20, 2027\uE001 Jan 27, 2027').after.deadlines[0]!.extensionNote).toBe('extended, per the CFP page'));
  it('extended twice: the original is still the first date', () =>
    expect(compare(venue([paper('2027-01-20', { extendedTo: '2027-01-27' })]), 'Paper: Feb 3, 2027').after.deadlines[0]).toMatchObject({ date: '2027-01-20', extendedTo: '2027-02-03' }));
  it('later than a projected date: replaces it, since a guess was never an original', () =>
    expect(compare(venue([paper('2027-01-20')], projected), 'Paper: Jan 27, 2027').after.deadlines[0]).toMatchObject({ date: '2027-01-27', extendedTo: null }));
  it('earlier: a correction, labelled as one', () => {
    const c = compare(venue([paper('2027-01-20')]), 'Paper: Jan 13, 2027');
    expect(c.statuses).toEqual(['correction']);
    expect(c.after.deadlines[0]).toMatchObject({ date: '2027-01-13' });
  });
  it('the page still shows the original of a recorded extension: no change', () =>
    expect(compare(venue([paper('2027-01-20', { extendedTo: '2027-01-27' })]), 'Paper: Jan 20, 2027').statuses).toEqual(['same']));
  it('the record lost the original and the page has it: put back', () =>
    expect(compare(venue([paper('2027-01-27')]), 'Paper: \uE000Jan 20, 2027\uE001 Jan 27, 2027').after.deadlines[0]).toMatchObject({ date: '2027-01-20', extendedTo: '2027-01-27' }));
  it('earlier than the original of an extended deadline: not used', () => {
    const c = compare(venue([paper('2027-01-20', { extendedTo: '2027-01-27' })]), 'Paper: Jan 13, 2027');
    expect(c.rows).toEqual([]);
    expect(c.unused[0]!.reason).toMatch(/earlier than the original/);
  });
  it('a new stage goes in by date', () => {
    const c = compare(venue([paper('2027-01-20')]), 'Abstract: Jan 13, 2027 AoE', 'Notification: Mar 1, 2027 AoE');
    expect(c.statuses).toEqual(['new', 'new']);
    expect(c.after.deadlines.map((d) => d.stage)).toEqual(['Abstract', 'Paper', 'Notification']);
  });
  it('a new stage that is already extended keeps both dates', () =>
    expect(compare(venue([]), 'Paper: \uE000Jan 20, 2027\uE001 Jan 27, 2027 AoE').after.deadlines).toEqual([
      { stage: 'Paper', date: '2027-01-20', extendedTo: '2027-01-27', extensionNote: 'extended, per the CFP page', timezone: 'AoE' },
    ]));
  it('says when the original of an extension is unknown', () => {
    const c = compare(venue([]), 'Extended paper deadline: Jan 27, 2027');
    expect(c.rows[0]!.note).toMatch(/original date is not on the page/);
    expect(c.after.deadlines[0]).toMatchObject({ date: '2027-01-27', extendedTo: null, extensionNote: 'extended; original date not on the CFP page' });
  });
  it('several rounds in the record: not used, with the reason', () => {
    const v = venue([paper('2026-08-01', { stage: 'Paper (cycle 1)' }), paper('2027-01-20', { stage: 'Paper (cycle 2)' })]);
    const c = compare(v, 'Paper: Jan 27, 2027');
    expect(c.rows).toEqual([]);
    expect(c.unused[0]!.reason).toMatch(/several rounds/);
    expect(compare(v, 'Paper: Jan 20, 2027').statuses).toEqual(['same']);
  });
  it('two dates for one stage exclude each other', () => {
    const { rows } = compare(venue([]), 'Paper: Jan 27, 2027', 'Paper: Feb 1, 2027');
    expect(rows).toHaveLength(2);
    expect(rows[0]!.target).toBe(rows[1]!.target);
    expect(rows[0]!.id).not.toBe(rows[1]!.id);
  });
  it('waits for a year', () => {
    const { rows } = compare(venue([paper('2027-01-20')]), 'Paper: Jan 27');
    expect(rows).toMatchObject([{ status: 'needs year', found: 0 }]);
  });
});

describe('dates that cannot belong to this record', () => {
  it('refuses a jump of many months, either way', () => {
    for (const line of ['Paper: Jul 27, 2027', 'Paper: Jul 27, 2026']) {
      const c = compare(venue([paper('2027-01-20')]), line);
      expect(c.rows).toEqual([]);
      expect(c.unused[0]!.reason).toMatch(/four months/);
    }
  });
  it('refuses a new stage from another year', () =>
    expect(compare(venue([paper('2027-01-20')]), 'Abstract: Jan 13, 2025').unused[0]!.reason).toMatch(/year/));
  it('matches a named round to the same round', () => {
    const v = venue([paper('2026-08-01', { stage: 'Paper (cycle 1)' }), paper('2027-01-20', { stage: 'Paper (cycle 2)' })]);
    expect(compare(v, 'Cycle 2 paper submission: Jan 27, 2027').after.deadlines[1]).toMatchObject({ date: '2027-01-20', extendedTo: '2027-01-27' });
  });
  it('knows a round recorded under another name by its date, and does not add it twice', () => {
    const v = venue([paper('2026-06-01', { stage: 'Round 1' }), paper('2026-08-28', { stage: 'Round 2' })]);
    expect(compare(v, 'Round 2 paper submission deadline: August 28, 2026').rows).toMatchObject([{ status: 'same', target: 'deadline Round 2' }]);
    expect(compare(v, 'Round 2 paper submission deadline: August 30, 2026').rows).toEqual([]);
  });
  it('does not take event registration for the recorded paper registration', () => {
    const v = venue([paper('2026-11-10', { stage: 'Registration' })]);
    expect(compare(v, 'Registration deadline: Nov 20, 2026').after.deadlines).toEqual(v.deadlines);
    expect(compare(v, 'Paper registration: Nov 20, 2026').after.deadlines[0]).toMatchObject({ extendedTo: '2026-11-20' });
  });
});

describe('a date the page only calls "deadline"', () => {
  it('waits until the reader says which one it is', () =>
    expect(compare(venue([]), 'Deadline: Jan 20, 2027').rows).toMatchObject([{ status: 'needs kind', found: 0, label: 'Deadline' }]));
  it('needs nothing when the record already has that date', () =>
    expect(compare(venue([paper('2027-01-20')]), 'Deadline: Jan 20, 2027').rows).toMatchObject([{ status: 'same', target: 'deadline Paper' }]));
});

describe('deadlines that are not for main-track authors', () => {
  it('are saved beside the record, because the site counts down to anything in it', () => {
    const c = compare(venue([paper('2027-01-20')]), 'Workshop proposals: Oct 10, 2026 AoE');
    expect(c.rows).toMatchObject([{ status: 'new', label: 'Workshop proposals', other: { stage: 'Workshop proposals', date: '2026-10-10', timezone: 'AoE' } }]);
    expect(c.after.deadlines).toEqual([paper('2027-01-20')]);
  });
  it('are compared as usual when the record already holds one', () =>
    expect(compare(venue([paper('2027-05-01', { stage: 'Early registration' })]), 'Early registration: May 8, 2027').after.deadlines[0]).toMatchObject({ extendedTo: '2027-05-08' }));
});

describe('timezone', () => {
  it('offers a zone the record lacks', () => {
    const c = compare(venue([paper('2027-01-20', { timezone: 'see CFP' })]), 'Paper: Jan 20, 2027 AoE');
    expect(c.rows).toMatchObject([{ status: 'same' }, { status: 'change', from: 'see CFP', to: 'AoE' }]);
    expect(c.after.deadlines[0]!.timezone).toBe('AoE');
  });
  it('reads a missing timezone as the documented default', () =>
    expect(compare(venue([{ stage: 'Paper', date: '2027-01-20' }]), 'Paper: Jan 20, 2027 AoE').statuses).toEqual(['same']));
  it('does not replace a known zone because the page is silent', () =>
    expect(compare(venue([paper('2027-01-20')]), 'Paper: Jan 20, 2027').statuses).toEqual(['same']));
});

describe('event, place and link', () => {
  const withEvent = (v: Venue, data: object) => rowsFor(
    extract({ url: URL_, title: '', heading: '', lines: [], jsonLd: [JSON.stringify({ '@type': 'Event', startDate: '2027-05-03', endDate: '2027-05-07', ...data })] }, tax), v, URL_, tax).rows;
  it('offers announced dates', () => {
    const v = venue([]);
    const rows = withEvent(v, {});
    expect(rows).toMatchObject([{ target: 'event', status: 'new', from: null, to: '3–7 May 2027' }]);
    expect(applyRows(v, rows).event).toEqual({ start: '2027-05-03', end: '2027-05-07' });
  });
  it('treats placeholders as empty and country aliases as equal', () => {
    const place = { location: { address: { addressLocality: 'Boston', addressCountry: 'US' } } };
    const targets = (city: string, country: string) =>
      withEvent(venue([], { event: { start: '2027-05-03', end: '2027-05-07' }, location: { city, country, format: 'in-person' } }), place).map((r) => `${r.target} ${r.status}`);
    expect(targets('TBA', '—')).toEqual(['event same', 'city new', 'country new']);
    expect(targets('TBA (rumored Brazil)', 'TBA')).toEqual(['event same', 'city new', 'country new']);
    expect(targets('Boston', 'USA')).toEqual(['event same', 'city same', 'country same']);
  });
  it('offers the page as the CFP link when the record has none', () => {
    const c = compare(venue([paper('2027-01-20')], { links: {} }), 'Paper: Jan 20, 2027 AoE');
    expect(c.rows.map((r) => r.target)).toEqual(['deadline Paper', 'cfp']);
    expect(c.after.links).toEqual({ cfp: URL_ });
  });
});

describe('as a whole', () => {
  it('applying the page and reading it again finds nothing more', () => {
    const lines = ['Abstract: Jan 13, 2027 AoE', 'Paper: \uE000Jan 20, 2027\uE001 Jan 27, 2027 AoE', 'Notification: Mar 1, 2027 AoE'];
    const { after } = compare(venue([paper('2027-01-20', { timezone: 'see CFP' })], { links: {} }), ...lines);
    expect(new Set(compare(after, ...lines).statuses)).toEqual(new Set(['same']));
  });
  it('leaves the record it was given alone', () => {
    const v = venue([paper('2027-01-20')]);
    const copy = structuredClone(v);
    compare(v, 'Paper: Jan 27, 2027');
    expect(v).toEqual(copy);
  });
});
