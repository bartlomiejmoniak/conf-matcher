/**
 * The export: a plain object with the ticked changes, their evidence and the resulting record.
 * Sending it somewhere would be one more thing done with this object; nothing here sends it.
 */
import { localDate } from '../../src/lib/dates';
import type { Deadline, Series, Venue } from '../../src/lib/types';
import { series as knownSeries } from './data';
import { isOwnPage } from './identify';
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

/** Parts of an address that choose a page. Everything else after "?" is dropped, known tracker or not. */
const PAGE_PARAMS = new Set('id page page_id p year conf conference confid event eventid track view show section tab lang'.split(' '));
const PLAIN_VALUE = /^[\w.-]{1,24}$/;

/** Drops what could identify the reader or their session. */
export function cleanUrl(address: string): string {
  const url = new URL(address);
  url.hash = url.username = url.password = '';
  // Sessions can also sit in the path: "/cfp;jsessionid=…" and ASP.NET's "/(S(…))/cfp".
  url.pathname = url.pathname.replace(/;[^/]*/g, '').replace(/\/\((?:[A-Z]\([^)]*\))+\)(?=\/|$)/gi, '');
  const kept = [...url.searchParams].filter(([name, value]) => PAGE_PARAMS.has(name.toLowerCase()) && PLAIN_VALUE.test(value));
  url.search = new URLSearchParams(kept).toString();
  return url.href;
}

/** Every recorded deadline was seen on the page, and each difference was accepted. */
export function coversAll(base: Venue, rows: Row[], ticked: Set<string>): boolean {
  return (
    base.deadlines.length > 0 &&
    base.deadlines.every((d) => {
      const dates = rows.filter((r) => r.target === `deadline ${d.stage}`);
      const zones = rows.filter((r) => r.target === `timezone ${d.stage}`);
      const accepted = dates.some((r) => r.status !== 'same' && ticked.has(r.id));
      const agrees = dates.length > 0 && dates.every((r) => r.status === 'same' && !r.stale);
      return (accepted || agrees) && zones.every((r) => ticked.has(r.id));
    })
  );
}

/** Offers "confirmed" for a projected or provisional record, on this edition's own pages only. */
export function confidenceRow(venue: Venue, url: string): Row | null {
  const now = venue.source.confidence ?? 'confirmed';
  if (now === 'confirmed' || !isOwnPage(venue, url) || !venue.deadlines.length) return null;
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

function missing(v: Venue, added?: Series): string[] {
  const gaps = [
    !v.topics.length && 'topics (three to six, from taxonomy.json)',
    v.location.city === 'unconfirmed' && 'location.city',
    v.location.country === 'unconfirmed' && 'location.country',
    !v.location.format && 'location.format',
  ].filter(Boolean);
  const sharing = knownSeries.filter((s) => s.name.toLowerCase() === added?.name.toLowerCase() && !s.distinguisher);
  return [
    ...(gaps.length ? [`Proposed from the browser extension. Still to be filled in from the conference's pages: ${gaps.join(', ')}.`] : []),
    ...sharing.map((s) => `Shares its short name with series "${s.id}", which needs a \`distinguisher\` in series.json too.`),
  ];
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
    record: isNew ? { _quarantine: missing(record, input.series), ...record } : record,
    otherDeadlines: accepted.flatMap((r) => r.other ?? []),
    ...(input.series ? { series: input.series } : {}),
  };
}

export const fileName = (p: Proposal): string => `confgraph-${p.venueId}-${localDate(p.source.retrievedAt)}.json`;
