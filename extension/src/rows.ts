/** Compares what a page says with a record. Each row is one thing the reader can confirm. */
import { fmtDate, fmtRange } from '../../src/lib/dates';
import { editionYear, effectiveDate } from '../../src/lib/matching';
import type { Deadline, Taxonomy, Venue } from '../../src/lib/types';
import type { Extraction, FoundDeadline, Method, Sourced } from './extract';
import { isForAuthors, namesRound, recordedKind, UNNAMED } from './labels';

export type Status = 'same' | 'change' | 'new' | 'correction' | 'needs year' | 'needs kind';

export interface Row {
  id: string;
  /** What it would set. Two rows with one target exclude each other. */
  target: string;
  label: string;
  status: Status;
  from: string | null;
  to: string;
  excerpt: string;
  method: Method | 'this page';
  note: string | null;
  /** The page has not caught up with a recorded extension, so it does not confirm the record. */
  stale?: boolean;
  /** Position in `Extraction.deadlines`, for a row that waits for a year or a kind. */
  found?: number;
  /** A deadline kept beside the record, since the site counts down to everything in it. */
  other?: Deadline;
  /** Edits a copy of the record. */
  apply: (v: Venue) => void;
}

/** A copy of the record with these rows applied, deadlines in date order. */
export function applyRows(venue: Venue, rows: Row[]): Venue {
  const copy = structuredClone(venue);
  for (const r of rows) r.apply(copy);
  copy.deadlines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return copy;
}

const span = (date: string, extendedTo?: string | null): string =>
  extendedTo ? `${fmtDate(date)}, extended to ${fmtDate(extendedTo)}` : fmtDate(date);

type Verdict = { status: Status; set?: Partial<Deadline>; note?: string; stale?: boolean } | string;

/** No deadline moves this far. A bigger gap means another edition, another round or a misread date. */
const LONGEST_MOVE_DAYS = 120;
const daysApart = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

/** The recorded deadlines that a found one may be about. */
function entriesFor(found: FoundDeadline, venue: Venue): Deadline[] {
  const onDate = (d: Deadline) => found.date !== null && [d.date, effectiveDate(d)].includes(found.date);
  if (found.stage === UNNAMED) return venue.deadlines.filter(onDate);
  // The data calls paper registration "Registration"; on a page that usually means attending.
  if (found.stage === 'Registration') return venue.deadlines.filter((d) => onDate(d) && recordedKind(d.stage) === 'Paper registration');

  const named = venue.deadlines.filter((d) => d.stage.toLowerCase() === found.stage.toLowerCase());
  if (named.length) return named;
  const kind = venue.deadlines.filter((d) => recordedKind(d.stage) === found.stage);
  if (kind.length) return kind;
  // The same deadline under another name: "Round 2", or the page's own wording for a paper.
  const [round, about] = [namesRound(found.stage), recordedKind(found.stage)];
  const paper = about === 'Paper' || /\bpapers?\b|manuscript/i.test(found.stage);
  return venue.deadlines.filter((d) => {
    if (!onDate(d)) return false;
    const recorded = recordedKind(d.stage);
    return (round && recorded === about) || (paper && (recorded === 'Paper' || (recorded === null && namesRound(d.stage))));
  });
}

/** The record splits this kind of deadline into rounds, so adding one more would repeat a round. */
const inRounds = (found: FoundDeadline, venue: Venue): boolean => {
  const about = recordedKind(found.stage);
  return venue.deadlines.some((d) => {
    const recorded = recordedKind(d.stage);
    return namesRound(d.stage) && (recorded === about || (recorded === null && about === 'Paper'));
  });
};

/** What a page's date means for a recorded one. A string is the reason it cannot be used. */
function judge(entry: Deadline, found: FoundDeadline & { date: string }, projected: boolean): Verdict {
  const { date, extendedFrom } = found;
  const recorded = effectiveDate(entry);
  const extensionNote = found.extended ? 'extended, per the CFP page' : 'later date on the CFP page';

  if (date === recorded) {
    const lostOriginal = !entry.extendedTo && extendedFrom && extendedFrom < entry.date;
    if (!lostOriginal) return { status: 'same' };
    return { status: 'correction', set: { date: extendedFrom, extendedTo: date, extensionNote }, note: 'Puts back the original date, which the record lost.' };
  }
  if (Math.min(daysApart(date, recorded), daysApart(date, entry.date)) > LONGEST_MOVE_DAYS) return `It is more than four months from the recorded ${fmtDate(recorded)}`;
  if (projected) {
    const set = extendedFrom ? { date: extendedFrom, extendedTo: date, extensionNote } : { date, extendedTo: null, extensionNote: null };
    return { status: 'change', set, note: 'The recorded date was projected from earlier years, so it is replaced.' };
  }
  if (date > recorded) {
    const differs = extendedFrom && !entry.extendedTo && extendedFrom !== entry.date;
    return {
      status: 'change',
      set: { extendedTo: date, extensionNote },
      note: differs ? `The page gives ${fmtDate(extendedFrom)} as the original; the record keeps ${fmtDate(entry.date)}.` : undefined,
    };
  }
  if (entry.extendedTo) {
    if (date === entry.date) return { status: 'same', note: 'The page still shows the original date.', stale: true };
    if (date < entry.date) return 'It is earlier than the original date of an extended deadline';
    return { status: 'correction', set: { extendedTo: date, extensionNote }, note: 'Earlier than the recorded extension.' };
  }
  const set = extendedFrom ? { date: extendedFrom, extendedTo: date, extensionNote } : { date };
  return { status: 'correction', set, note: 'Earlier than the record, so it replaces the recorded date.' };
}

const join = (...parts: (string | null | undefined)[]): string | null => parts.filter(Boolean).join(' ') || null;

function deadlineRows(x: Extraction, venue: Venue, taxonomy: Taxonomy, unused: Extraction['unused']): Row[] {
  const rows: Row[] = [];
  const known = (zone: string) => !taxonomy.timezones.unstated.includes(zone);
  const projected = venue.source.confidence === 'projected';
  const year = editionYear(venue);

  for (const [i, found] of x.deadlines.entries()) {
    const entries = entriesFor(found, venue);
    const base = {
      id: `d${i}`,
      excerpt: found.excerpt,
      method: 'date rule' as const,
      found: i,
      label: entries[0]?.stage ?? found.stage,
      target: `deadline ${entries[0]?.stage ?? found.stage}`,
    };
    const zoneNote = found.statedZone && `The page says ${found.statedZone}, which Confgraph has no label for yet.`;
    const { date } = found;
    if (date === null) {
      rows.push({ ...base, status: 'needs year', from: entries.length === 1 ? span(entries[0]!.date, entries[0]!.extendedTo) : null, to: found.monthDay, note: join('The page gives no year.', found.note, zoneNote), apply: () => {} });
      continue;
    }
    if (!entries.length && year !== null && Math.abs(Number(date.slice(0, 4)) - year) > 1) {
      unused.push({ excerpt: found.excerpt, reason: `The year does not fit the ${year} edition` });
      continue;
    }
    if (!entries.length && inRounds(found, venue)) {
      unused.push({ excerpt: found.excerpt, reason: `The record has several rounds, and none matches this “${found.stage}”` });
      continue;
    }
    if (!entries.length && found.stage === UNNAMED) {
      rows.push({ ...base, status: 'needs kind', from: null, to: fmtDate(date), note: join('The page does not say which deadline this is.', found.note, zoneNote), apply: () => {} });
      continue;
    }
    if (!entries.length) {
      const lostOriginal = found.extended && !found.extendedFrom;
      const entry: Deadline = {
        stage: found.stage,
        date: found.extendedFrom ?? date,
        extendedTo: found.extendedFrom ? date : null,
        extensionNote: found.extendedFrom ? 'extended, per the CFP page' : lostOriginal ? 'extended; original date not on the CFP page' : null,
        timezone: found.timezone,
      };
      const other = !isForAuthors(found.stage);
      rows.push({
        ...base,
        ...(other ? { target: `other deadline ${found.stage}`, other: entry } : {}),
        status: 'new',
        from: null,
        to: `${span(entry.date, entry.extendedTo)} (${found.timezone})`,
        note: join(lostOriginal ? 'This is an extended date; the original date is not on the page.' : null, found.note, zoneNote),
        apply: (v) => void (other || v.deadlines.push({ ...entry })),
      });
      continue;
    }

    const entry = entries.length === 1 ? entries[0]! : entries.find((e) => e.date === date || effectiveDate(e) === date);
    if (!entry) {
      unused.push({ excerpt: found.excerpt, reason: `The record has several rounds of “${found.stage}”, and the page does not say which this is` });
      continue;
    }
    const target = `deadline ${entry.stage}`;
    const edit = (set: Partial<Deadline>) => (v: Venue) => {
      const d = v.deadlines.find((e) => e.stage === entry.stage);
      if (d) Object.assign(d, set);
    };
    const verdict = judge(entry, { ...found, date }, projected);
    if (typeof verdict === 'string') {
      unused.push({ excerpt: found.excerpt, reason: verdict });
      continue;
    }
    const after = { ...entry, ...verdict.set };
    rows.push({
      ...base,
      target,
      label: entry.stage,
      status: verdict.status,
      from: span(entry.date, entry.extendedTo),
      to: span(after.date, after.extendedTo),
      note: join(verdict.note, found.note, zoneNote),
      stale: verdict.stale,
      apply: edit(verdict.set ?? {}),
    });
    const zone = entry.timezone ?? taxonomy.timezones.default;
    if (known(found.timezone) && zone !== found.timezone) {
      rows.push({ ...base, id: `z${i}`, target: `timezone ${entry.stage}`, label: `${entry.stage} timezone`, status: 'change', from: zone, to: found.timezone, note: null, apply: edit({ timezone: found.timezone }) });
    }
  }
  return rows;
}

const EMPTY = /^(?:$|—|-$|tb[adc]\b|unconfirmed$)/i;
/** The names the data already uses. */
const COUNTRY_NAMES: Record<string, string> = { 'united states': 'USA', 'united states of america': 'USA', us: 'USA', 'u.s.a.': 'USA', 'united kingdom': 'UK', 'great britain': 'UK' };
const country = (name: string): string => COUNTRY_NAMES[name.toLowerCase()] ?? name;

export function rowsFor(x: Extraction, venue: Venue, url: string, taxonomy: Taxonomy): { rows: Row[]; unused: Extraction['unused'] } {
  const unused = [...x.unused];
  const rows = deadlineRows(x, venue, taxonomy, unused);

  if (x.event) {
    const { start, end, excerpt, method } = x.event;
    const now = venue.event;
    rows.push({
      id: 'event', target: 'event', label: 'Event dates', excerpt, method, note: null,
      status: now.start === start && now.end === end ? 'same' : now.start ? 'change' : 'new',
      from: now.start ? fmtRange(now.start, now.end) : null,
      to: fmtRange(start, end),
      apply: (v) => void (v.event = { start, end }),
    });
  }
  const text = (id: 'city' | 'country' | 'format', label: string, found: Sourced<string> | null) => {
    if (!found) return;
    const recorded = venue.location[id] ?? '';
    const value = id === 'country' ? country(found.value) : found.value;
    const same = value.toLowerCase() === (id === 'country' ? country(recorded) : recorded).toLowerCase();
    const empty = EMPTY.test(recorded);
    rows.push({
      id, target: id, label, excerpt: found.excerpt, method: found.method, note: null,
      status: same ? 'same' : empty ? 'new' : 'change',
      from: empty ? null : recorded,
      to: value,
      apply: (v) => void Object.assign(v.location, { [id]: value }),
    });
  };
  text('city', 'City', x.city);
  text('country', 'Country', x.country);
  text('format', 'Format', x.format);

  if (!venue.links?.cfp && x.deadlines.length) {
    rows.push({
      id: 'cfp', target: 'cfp', label: 'Call for papers page', status: 'new', from: null, to: url, excerpt: url, method: 'this page',
      note: 'Tick this only if it is the conference’s own page.',
      apply: (v) => void (v.links = { ...v.links, cfp: url }),
    });
  }
  return { rows, unused };
}
