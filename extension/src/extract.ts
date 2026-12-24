/**
 * Turns a page's text into facts a reader can check. Nothing is inferred: what the page leaves
 * open stays open, and every date that is seen but not used is reported with the reason.
 */
import { utc } from '../../src/lib/dates';
import type { LocationFormat, Taxonomy } from '../../src/lib/types';
import { STRUCK_CLOSE, STRUCK_OPEN, type Snapshot } from './capture';
import { findDates, isoDate, type FoundDate } from './dates';

export type Stage = 'Abstract' | 'Paper' | 'Supplementary' | 'Notification' | 'Camera-ready';
export type Method = 'structured data' | 'date rule';

export interface FoundDeadline {
  stage: Stage;
  /** null until the reader supplies the year the page left out. */
  date: string | null;
  monthDay: string;
  /** The original date, when the page shows it was replaced. */
  extendedFrom: string | null;
  extendedFromMonthDay: string | null;
  extended: boolean;
  /** A taxonomy label. */
  timezone: string;
  /** The page's own wording, when the taxonomy has no label for it. */
  statedZone: string | null;
  note: string | null;
  excerpt: string;
}

export interface Sourced<T> {
  value: T;
  excerpt: string;
  method: Method;
}

export interface Extraction {
  deadlines: FoundDeadline[];
  event: { start: string; end: string; excerpt: string; method: Method } | null;
  city: Sourced<string> | null;
  country: Sourced<string> | null;
  format: Sourced<LocationFormat> | null;
  unused: { excerpt: string; reason: string }[];
}

/** Puts in the year the reader gave. The date stays null if that year has no such day. */
export function withYear(d: FoundDeadline, year: number): FoundDeadline {
  const from = d.extendedFrom ?? (d.extendedFromMonthDay ? isoDate(year, d.extendedFromMonthDay) : null);
  const date = d.date ?? isoDate(year, d.monthDay);
  return { ...d, date, extendedFrom: from && date && from < date ? from : null };
}

// ── labels ──────────────────────────────────────────────────────────────────

type Label = Stage | 'other';

/** First match wins, so the order settles "abstract submission" and "paper notification". */
const LABELS: [RegExp, Label][] = [
  [/workshop|tutorial|\bdemos?\b|demonstration|doctoral|consortium|\bstudent|poster|visa\b|hotel|scholarship|travel|late.?breaking|challenge|competition|special session|proposal|sponsor|volunteer|award|early.?reject|desk.?reject|rebuttal|author response|discussion|\breviews?\b|\bopens?\b|opening/i, 'other'],
  [/camera.?ready|\bfinal\s+(?:versions?|papers?|manuscripts?|submissions?)/i, 'Camera-ready'],
  [/notif|\bdecisions?\b|acceptance announce/i, 'Notification'],
  [/supplement|appendi/i, 'Supplementary'],
  [/\babstracts?\b/i, 'Abstract'],
  [/registration|\bregister\b|early.?bird/i, 'other'],
  [/\bpapers?\b|\bsubmissions?\b|\bsubmit\b|manuscript (?:submission|deadline|due)/i, 'Paper'],
];

/** The kind of deadline a piece of text names. "Call for papers" names a page, not a date. */
export function classify(text: string): { label: Label; at: number; end: number } | null {
  const masked = text.replace(/call for (?:papers|submissions|abstracts)/gi, (m) => ' '.repeat(m.length));
  for (const [re, label] of LABELS) {
    const m = re.exec(masked);
    if (m) return { label, at: m.index, end: m.index + m[0].length };
  }
  return null;
}

const EXTENDED = /\bextend|\bextension|postponed|new deadline/i;
const DUE = /deadline|\bdue\b|submi|notif|no later|until/i;

// ── lines ───────────────────────────────────────────────────────────────────

interface Line {
  text: string;
  dates: (FoundDate & { struck: boolean })[];
}

function readLine(marked: string): Line {
  let text = '';
  const struck: [number, number][] = [];
  for (const [i, ch] of [...marked].entries()) {
    if (ch === STRUCK_OPEN) {
      if (/\S$/.test(text)) text += ' ';
      struck.push([text.length, Infinity]);
    } else if (ch === STRUCK_CLOSE) {
      const last = struck[struck.length - 1];
      if (last) last[1] = text.length;
      if (/[^\s,.;:)]/.test([...marked][i + 1] ?? ' ')) text += ' ';
    } else text += ch;
  }
  const dates = findDates(text).map((d) => ({ ...d, struck: struck.some(([from, to]) => d.start >= from && d.start < to) }));
  return { text, dates };
}

interface Group {
  label: Label;
  dates: Line['dates'];
  /** The part of the line that speaks about these dates. */
  region: string;
}

/** Where the words about a label start: after the punctuation before it, or at the label. */
const splitPoint = (segment: string, at: number): number =>
  Math.max(...[';', '|', ',', '.', ')'].map((c) => segment.lastIndexOf(c, at - 1) + 1)) || at;

/** Pairs each date in a line with the label beside it. null when the line names no deadline. */
function groupsIn({ text, dates }: Line): Group[] | null {
  if (!dates.length) return null;
  const before = dates.map((d, i) => {
    const from = i ? dates[i - 1]!.end : 0;
    const segment = text.slice(from, d.start);
    const found = classify(segment);
    if (!found) return null;
    const far = segment.length - found.end > 40 && !DUE.test(segment);
    return far && found.label !== 'other' ? null : { ...found, split: from + splitPoint(segment, found.at), segment };
  });

  if (before[0]) {
    const groups: (Group & { from: number })[] = [];
    for (const [i, d] of dates.entries()) {
      const b = before[i];
      const last = groups[groups.length - 1];
      const continues = last && (!b || (b.label === last.label && EXTENDED.test(b.segment)));
      if (continues) last.dates.push(d);
      else groups.push({ label: b!.label, dates: [d], region: '', from: i ? b!.split : 0 });
    }
    return groups.map((g, i) => ({ ...g, region: text.slice(g.from, groups[i + 1]?.from) }));
  }

  // Dates written first: "Jan 20: Abstract; Jan 27: Paper".
  const groups: Group[] = [];
  let waiting: Line['dates'] = [];
  let from = 0;
  for (const [i, d] of dates.entries()) {
    waiting.push(d);
    const next = dates[i + 1]?.start ?? text.length;
    const found = classify(text.slice(d.end, next).slice(0, 80));
    if (!found) continue;
    groups.push({ label: found.label, dates: waiting, region: text.slice(from, next) });
    waiting = [];
    from = next;
  }
  if (groups.length) groups[groups.length - 1]!.dates.push(...waiting);
  return groups.length ? groups : null;
}

/** A line that is hardly more than a date takes its label from the line above or below. */
const isBare = (l: Line): boolean => {
  if (!l.dates.length) return false;
  let rest = l.text;
  for (const d of [...l.dates].reverse()) rest = rest.slice(0, d.start) + rest.slice(d.end);
  return rest.trim().length < 40;
};
const labelLine = (l: Line | undefined): Label | null =>
  l && !l.dates.length && l.text.length < 80 ? (classify(l.text)?.label ?? null) : null;

// ── timezone and hour ───────────────────────────────────────────────────────

const ZONE_UTC = /\b(?:UTC|GMT)(?:\s*([+\-−–]\d{1,2})(?::?([0-5]\d))?)?(?!\w)/;
const ZONE_AOE = /\bAoE\b|anywhere on (?:the )?earth/i;
const ZONE_OTHER = /\b(?:P[SD]?T|E[SD]?T|C[SD]T|M[SD]T|CEST|CET|EEST|EET|WEST|WET|BST|IST|JST|KST|AEST|AEDT|NZST|NZDT|SGT|(?:Pacific|Eastern|Central|Mountain)(?: European)?(?: Standard| Daylight| Summer)? Time)\b/;

interface Zone {
  label: string;
  stated: string | null;
}

function findZone(text: string, taxonomy: Taxonomy): Zone | null {
  const { offsets, unstated } = taxonomy.timezones;
  const unknown = unstated[0] ?? taxonomy.timezones.default;
  const byOffset = (n: number): string | undefined => Object.keys(offsets).find((k) => offsets[k] === n);
  if (ZONE_AOE.test(text)) return { label: byOffset(-12) ?? unknown, stated: null };
  const utcMatch = ZONE_UTC.exec(text);
  if (utcMatch) {
    const wholeHours = Number(utcMatch[2] ?? 0) === 0;
    const label = wholeHours ? byOffset(Number((utcMatch[1] ?? '0').replace(/[−–]/, '-'))) : undefined;
    return label ? { label, stated: null } : { label: unknown, stated: utcMatch[0] };
  }
  const named = Object.keys(offsets).find((k) => new RegExp(`\\b${k}\\b`).test(text));
  if (named) return { label: named, stated: null };
  const other = ZONE_OTHER.exec(text);
  return other ? { label: unknown, stated: other[0] } : null;
}

/** "All deadlines are 11:59 PM AoE": used only when the page says one such thing. */
function pageZone(lines: Line[], taxonomy: Taxonomy): Zone | null {
  const zones = lines
    .filter((l) => !l.dates.length && /\ball\b|deadlines|\btimes\b/i.test(l.text))
    .flatMap((l) => findZone(l.text, taxonomy) ?? []);
  return new Set(zones.map((z) => z.stated ?? z.label)).size === 1 ? zones[0]! : null;
}

/** Records hold whole days, so an hour that is not the end of one is worth telling the reader. */
function hourNote(region: string): string | null {
  const text = region.replace(new RegExp(ZONE_UTC, 'g'), ' ');
  const m = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?\.?m?\b|\b(\d{1,2})\s*([ap])\.?m\b|\b(noon|midnight)\b/i.exec(text);
  if (!m) return null;
  const hour = Number(m[1] ?? m[4]) + (/p/i.test(m[3] ?? m[5] ?? '') && Number(m[1] ?? m[4]) < 12 ? 12 : 0);
  if (!m[6] && hour === 23) return null;
  return `The page says ${m[0].trim()}. Confgraph records whole days.`;
}

// ── deadlines ───────────────────────────────────────────────────────────────

const clip = (text: string, around = 0): string => {
  if (text.length <= 200) return text;
  const from = Math.max(0, Math.min(around - 100, text.length - 200));
  return `${from ? '…' : ''}${text.slice(from, from + 200).trim()}${from + 200 < text.length ? '…' : ''}`;
};

type Picked = Pick<FoundDeadline, 'date' | 'monthDay' | 'extendedFrom' | 'extendedFromMonthDay' | 'extended'> & { note: string | null };

/** Reads one label's dates. A string is the reason they cannot be used. */
function pick(group: Group): Picked[] | string {
  if (group.label === 'other') return 'Not a main-track deadline';
  if (group.dates.some((d) => d.ambiguous)) return 'Day and month could be either way round';
  const extended = EXTENDED.test(group.region);
  const live = group.dates.filter((d) => !d.struck);
  const old = group.dates.find((d) => d.struck);
  if (!live.length) return 'Crossed out, with no new date beside it';

  type Day = { iso: string | null; monthDay: string };
  const replaced = (from: Day | undefined, to: Day): Picked => {
    const earlier = from && (from.iso && to.iso ? from.iso < to.iso : !from.iso && !to.iso && from.monthDay < to.monthDay);
    return {
      date: to.iso,
      monthDay: to.monthDay,
      extendedFrom: earlier ? from.iso : null,
      extendedFromMonthDay: earlier ? from.monthDay : null,
      extended: extended || !!earlier,
      note: null,
    };
  };

  const [first, second] = live;
  if (live.length === 1 && first!.endMonthDay) {
    const last = { iso: first!.endIso ?? null, monthDay: first!.endMonthDay };
    if (extended && /\bfrom\b/i.test(group.region)) return [replaced(first, last)];
    if (group.label === 'Notification') return 'A period, not a single date';
    return [{ ...replaced(old, last), note: 'The page gives a period; this is its last day.' }];
  }
  if (live.some((d) => d.endMonthDay)) return 'Several periods under one label';
  if (live.length === 2 && extended && !old) {
    const inOrder = (first!.iso ?? first!.monthDay) <= (second!.iso ?? second!.monthDay);
    return [inOrder ? replaced(first, second!) : replaced(second, first!)];
  }
  return live.map((d) => replaced(live.length === 1 ? old : undefined, d));
}

function readDeadlines(lines: Line[], taxonomy: Taxonomy, unused: Extraction['unused']): { deadlines: FoundDeadline[]; labelled: Set<number> } {
  const deadlines: FoundDeadline[] = [];
  const labelled = new Set<number>();
  const fallback = pageZone(lines, taxonomy);
  const unknown = taxonomy.timezones.unstated[0] ?? taxonomy.timezones.default;

  const bare = lines.flatMap((l, i) => (isBare(l) && !groupsIn(l) ? [{ i, above: labelLine(lines[i - 1]), below: labelLine(lines[i + 1]) }] : []));
  const lean = bare.filter((b) => b.above && !b.below).length - bare.filter((b) => b.below && !b.above).length;
  const besideOf = new Map(bare.map((b) => [b.i, b]));

  for (const [i, line] of lines.entries()) {
    if (!line.dates.length) continue;
    let groups = groupsIn(line);
    let excerpt = line.text;
    if (!groups) {
      const beside = besideOf.get(i);
      if (!beside || (!beside.above && !beside.below)) continue;
      if (beside.above && beside.below && lean === 0) {
        labelled.add(i);
        unused.push({ excerpt: clip(line.text), reason: 'Could belong to the label above or below' });
        continue;
      }
      const useAbove = beside.above && (!beside.below || lean > 0);
      const label = (useAbove ? beside.above : beside.below)!;
      const labelText = lines[useAbove ? i - 1 : i + 1]!.text;
      excerpt = useAbove ? `${labelText} | ${line.text}` : `${line.text} | ${labelText}`;
      groups = [{ label, dates: line.dates, region: excerpt }];
    }
    labelled.add(i);
    for (const g of groups) {
      const shown = clip(excerpt, g.dates[0]!.start);
      const picked = pick(g);
      if (typeof picked === 'string') {
        unused.push({ excerpt: shown, reason: picked });
        continue;
      }
      const zone = findZone(g.region, taxonomy) ?? findZone(line.text, taxonomy) ?? fallback;
      for (const p of picked) {
        const found: FoundDeadline = {
          ...p,
          stage: g.label as Stage,
          timezone: zone?.label ?? unknown,
          statedZone: zone?.stated ?? null,
          note: [p.note, hourNote(g.region)].filter(Boolean).join(' ') || null,
          excerpt: shown,
        };
        const twin = deadlines.findIndex((d) => d.stage === found.stage && d.date === found.date && d.monthDay === found.monthDay);
        if (twin < 0) deadlines.push(found);
        // Said twice: keep the fuller statement.
        else if ((!deadlines[twin]!.extendedFrom && found.extendedFrom) || (deadlines[twin]!.timezone === unknown && found.timezone !== unknown)) {
          deadlines[twin] = { ...found, extendedFrom: found.extendedFrom ?? deadlines[twin]!.extendedFrom, extendedFromMonthDay: found.extendedFromMonthDay ?? deadlines[twin]!.extendedFromMonthDay, extended: found.extended || deadlines[twin]!.extended };
        }
      }
    }
  }
  return { deadlines, labelled };
}

// ── structured data ─────────────────────────────────────────────────────────

type Json = Record<string, unknown>;
const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const asArray = (v: unknown): unknown[] => (Array.isArray(v) ? v : v === undefined || v === null ? [] : [v]);

function eventsIn(jsonLd: string[]): Json[] {
  const nodes = jsonLd.flatMap((source) => {
    try {
      return asArray(JSON.parse(source)).flatMap((n) => (isObject(n) ? [n, ...asArray(n['@graph'])] : []));
    } catch {
      return []; // Broken markup is common; the visible text is still read.
    }
  });
  return nodes.filter(isObject).filter((n) => asArray(n['@type']).some((t) => typeof t === 'string' && /Event$/.test(t)));
}

const day = (v: unknown): string | null => {
  const m = typeof v === 'string' ? /^(\d{4})-(\d{2}-\d{2})(?!\d)/.exec(v) : null;
  return m ? isoDate(+m[1]!, m[2]!) : null;
};
const words = (v: unknown): string | null => {
  const text = isObject(v) ? v.name : v;
  return typeof text === 'string' && text.trim() && !/^(tba|tbd|tbc)$/i.test(text.trim()) ? text.trim().slice(0, 100) : null;
};
const countryName = (v: string | null): string | null => {
  if (!v || !/^[A-Z]{2}$/.test(v)) return v;
  return new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' }).of(v) ?? null;
};
const FORMATS: [RegExp, LocationFormat][] = [[/Mixed/, 'hybrid'], [/Online/, 'virtual'], [/Offline/, 'in-person']];

// ── the page ────────────────────────────────────────────────────────────────

const LONGEST_EVENT_DAYS = 14;

export function extract(page: Snapshot, taxonomy: Taxonomy): Extraction {
  const lines = page.lines.map(readLine);
  const unused: Extraction['unused'] = [];
  const x: Extraction = { deadlines: [], event: null, city: null, country: null, format: null, unused };

  const node = eventsIn(page.jsonLd)[0];
  if (node) {
    const method = 'structured data' as const;
    const [start, end] = [day(node.startDate), day(node.endDate)];
    const quote = `startDate ${String(node.startDate)}, endDate ${String(node.endDate)}`.slice(0, 200);
    if (start && end && end >= start) x.event = { start, end, excerpt: quote, method };
    else if (start && !node.endDate) unused.push({ excerpt: quote, reason: 'The page’s structured data gives no end date' });
    const address = asArray(node.location).filter(isObject).map((l) => l.address).find(isObject);
    const city = words(address?.addressLocality);
    const country = countryName(words(address?.addressCountry));
    if (city) x.city = { value: city, excerpt: `addressLocality ${city}`, method };
    if (country) x.country = { value: country, excerpt: `addressCountry ${words(address?.addressCountry)}`, method };
    const mode = typeof node.eventAttendanceMode === 'string' ? node.eventAttendanceMode : '';
    const format = FORMATS.find(([re]) => re.test(mode))?.[1];
    if (format) x.format = { value: format, excerpt: `eventAttendanceMode ${mode}`.slice(0, 200), method };
  }

  const { deadlines, labelled } = readDeadlines(lines, taxonomy, unused);
  x.deadlines = deadlines;

  for (const [i, line] of lines.entries()) {
    if (!line.dates.length || labelled.has(i)) continue;
    const range = line.dates.length === 1 ? line.dates[0]! : null;
    const days = range?.iso && range.endIso ? (utc(range.endIso) - utc(range.iso)) / 86_400_000 : 0;
    const saysEvent = /conference dates?|main conference|will be held|takes? place|to be held/i.test(line.text);
    if (range && !range.struck && days > 0 && days <= LONGEST_EVENT_DAYS && (i < 40 || saysEvent)) {
      if (!x.event) {
        x.event = { start: range.iso!, end: range.endIso!, excerpt: clip(line.text, range.start), method: 'date rule' };
        continue;
      }
      if (x.event.start === range.iso && x.event.end === range.endIso) continue;
      unused.push({ excerpt: clip(line.text, range.start), reason: 'Differs from the event dates found first' });
    } else if (line.text.length < 160) unused.push({ excerpt: line.text, reason: 'No deadline named beside it' });
  }
  return x;
}
