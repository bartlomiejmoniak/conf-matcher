/**
 * The export: a plain object with the ticked changes, their evidence and the resulting record.
 * Sending it somewhere would be one more thing done with this object; nothing here sends it.
 */
import { localDate } from '../../src/lib/dates';
import type { Deadline, Series, Venue } from '../../src/lib/types';
import { applyRows, type Row } from './rows';

export interface Proposal {
  format: 'confgraph-proposal';
  version: 1;
  kind: 'update' | 'new';
  venueId: string;
  /** What it was compared with, so that a stale extension can be noticed. */
  base: { verifiedOn: string | null; dataUpdated: string };
  source: { url: string; retrievedAt: string };
  changes: { target: string; from: string | null; to: string; excerpt: string; method: string }[];
  /** For venues.json, or for venues.pending.json when it carries `_quarantine`. */
  record: Venue | (Venue & { _quarantine: string[] });
  /** Workshop, registration and similar dates. Not in `record`: the site would count down to them. */
  otherDeadlines: Deadline[];
  /** The line for series.json, when the conference is new. */
  series?: Series;
}

/** Drops what could identify the reader or their session. */
export function cleanUrl(address: string): string {
  const url = new URL(address);
  url.hash = url.username = url.password = '';
  url.pathname = url.pathname.replace(/;[^/]*/g, '');
  const personal = /^(utm_|fbclid|gclid|msclkid|mc_|_ga|_gl|ref$|source$)|sess|^sid$|token|auth|^key$|apikey|signature|^sig$|passw|secret|ticket|e-?mail|user|login|invite/i;
  for (const name of [...url.searchParams.keys()]) if (personal.test(name)) url.searchParams.delete(name);
  return url.href;
}

/** Every recorded deadline was seen on the page, and each difference was accepted. */
export function coversAll(base: Venue, rows: Row[], ticked: Set<string>): boolean {
  return (
    base.deadlines.length > 0 &&
    base.deadlines.every((d) => {
      const own = rows.filter((r) => r.target === `deadline ${d.stage}` || r.target === `timezone ${d.stage}`);
      const settled = (r: Row) => r.status === 'same' || ticked.has(r.id);
      const dates = own.filter((r) => r.target.startsWith('deadline'));
      return dates.some(settled) && own.filter((r) => r.target.startsWith('timezone')).every(settled);
    })
  );
}

const site = (url: string): string => new URL(url).hostname.replace(/^www\.|\.$/g, '');

/** Offers "confirmed" for a projected or provisional record, on the conference's own site only. */
export function confidenceRow(venue: Venue, url: string): Row | null {
  const now = venue.source.confidence ?? 'confirmed';
  const own = [venue.links?.cfp, venue.links?.website].some((l) => l && URL.canParse(l) && site(l) === site(url));
  if (now === 'confirmed' || !own || !venue.deadlines.length) return null;
  return {
    id: 'confidence', target: 'confidence', label: 'Confidence', status: 'change', from: now, to: 'confirmed', excerpt: url, method: 'this page',
    note: 'Available once every recorded deadline has been seen on this page and settled.',
    apply: (v) => void (v.source.confidence = 'confirmed'),
  };
}

/** A record with nothing filled in but its identity. */
export function blankVenue(series: Series, year: number, url: string, now: Date): Venue {
  return {
    id: `${series.id}-${year}`,
    seriesId: series.id,
    name: `${series.name} ${year}`,
    fullName: series.fullName,
    kind: 'conference',
    hostVenueId: null,
    broadScope: false,
    // `format` is left out until it is known; the pending file lists it as missing.
    location: { city: 'unconfirmed', country: 'unconfirmed' } as Venue['location'],
    event: { start: null, end: null },
    registration: { tiers: [] },
    topics: [],
    rankings: { core: '—', ccf: '—', h5Index: '—', mnisw: '—' },
    acceptance: { latestPct: null, latestYear: null },
    review: { blinding: 'unspecified' },
    deadlines: [],
    coLocatedWorkshops: [],
    integrityFlag: null,
    links: {},
    source: { verifiedOn: localDate(now.toISOString()), urls: [url], confidence: 'provisional' },
  };
}

function missing(v: Venue): string[] {
  const gaps = [
    !v.topics.length && 'topics (three to six, from taxonomy.json)',
    v.location.city === 'unconfirmed' && 'location.city',
    v.location.country === 'unconfirmed' && 'location.country',
    !v.location.format && 'location.format',
  ].filter(Boolean);
  return gaps.length ? [`Proposed from the browser extension. Still to be filled in from the conference's pages: ${gaps.join(', ')}.`] : [];
}

const slug = (s: string): string => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function newSeries(input: { name: string; fullName: string; distinguisher: string }, existing: Series[]): { series: Series | null; problem: string | null } {
  const [name, fullName, distinguisher] = [input.name, input.fullName, input.distinguisher].map((s) => s.trim().replace(/\s+/g, ' ')) as [string, string, string];
  const problem = (text: string) => ({ series: null, problem: text });
  if (!name) return problem('Add the short name.');
  if (!fullName || fullName.toLowerCase() === name.toLowerCase()) return problem('Add the full name. Short names are shared between conferences.');
  const twin = existing.find((s) => s.fullName.toLowerCase() === fullName.toLowerCase());
  if (twin) return problem(`This conference is already in the index as ${twin.name}. Choose it from the list.`);
  const sharing = existing.filter((s) => s.name.toLowerCase() === name.toLowerCase());
  if (sharing.length && !distinguisher) return problem(`${sharing[0]!.name} is also the ${sharing[0]!.fullName}. Add a word or two that tells them apart.`);
  const taken = (id: string) => existing.some((s) => s.id === id);
  const id = [slug(name), slug(`${name} ${distinguisher}`), slug(fullName)].find((i) => i && !taken(i) && !(sharing.length && i === slug(name)));
  if (!id || !slug(name)) return problem('The short name needs Latin letters or digits.');
  return { series: { id, name, fullName, ...(distinguisher ? { distinguisher } : {}) }, problem: null };
}

export function buildProposal(input: {
  base: Venue;
  rows: Row[];
  ticked: Set<string>;
  url: string;
  now: Date;
  dataUpdated: string;
  isNew: boolean;
  /** Only for a conference that is not in series.json yet. */
  series?: Series;
}): Proposal {
  const { base, rows, ticked, now, isNew } = input;
  const url = cleanUrl(input.url);
  const covered = coversAll(base, rows, ticked);
  const accepted = rows.filter((r) => ticked.has(r.id) && r.status !== 'same' && r.status !== 'needs year' && r.status !== 'needs kind' && (r.id !== 'confidence' || covered));

  const record = applyRows(base, accepted);
  if (!record.source.urls.includes(url)) record.source.urls.push(url);
  if (covered) record.source.verifiedOn = localDate(now.toISOString());

  return {
    format: 'confgraph-proposal',
    version: 1,
    kind: isNew ? 'new' : 'update',
    venueId: base.id,
    base: { verifiedOn: isNew ? null : base.source.verifiedOn, dataUpdated: input.dataUpdated },
    source: { url, retrievedAt: now.toISOString() },
    changes: accepted.map(({ target, from, to, excerpt, method }) => ({ target, from, to, excerpt, method })),
    record: isNew ? { _quarantine: missing(record), ...record } : record,
    otherDeadlines: accepted.flatMap((r) => r.other ?? []),
    ...(input.series ? { series: input.series } : {}),
  };
}

export const fileName = (p: Proposal): string => `confgraph-${p.venueId}-${localDate(p.source.retrievedAt)}.json`;
