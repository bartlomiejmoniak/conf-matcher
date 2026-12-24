/**
 * Turns a page's text into facts a reader can check. Nothing is inferred: what the page leaves
 * open stays open, and every date that is seen but not used is reported with the reason.
 */
import { utc } from '../../src/lib/dates';
import type { LocationFormat, Taxonomy } from '../../src/lib/types';
import { STRUCK_CLOSE, STRUCK_OPEN, type Snapshot } from './capture';
import { findDates, isoDate, type FoundDate } from './dates';
import { pageYear } from './identify';
import { classify, labelOf, subjectOf, UNNAMED, type Named } from './labels';

export type Method = 'structured data' | 'date rule';

export interface FoundDeadline {
  /** The data's name for it where there is one: "Paper", "Rebuttal closes", "Workshop proposals". */
  stage: string;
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

const EXTENDED = /\bextend|\bextension|postponed|new deadline/i;
/** "Extended abstract" is a kind of paper, and "no extensions" is the opposite of one. */
const isExtended = (text: string): boolean =>
  EXTENDED.test(
    text
      .replace(/\bextended\s+(?:abstracts?|versions?|summar(?:y|ies))/gi, ' ')
      .replace(/\b(?:no|not|without|never|nor|cannot|won['’]t)\b[^.;|]{0,40}?\b(?:further\s+)?(?:extend\w*|extension\w*|postponed)/gi, ' '),
  );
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
  named: Named;
  dates: Line['dates'];
  /** The part of the line that speaks about these dates. */
  region: string;
}

/** Where the words about a label start: after the punctuation before it, or at the label. */
const splitPoint = (segment: string, at: number): number =>
  Math.max(...[';', '|', ',', '.', ')'].map((c) => segment.lastIndexOf(c, at - 1) + 1)) || at;

/** The words right before a date that make it the date meant: "extended to", "deadline is", "due:". */
const LEADS_IN = /(?:\b(?:to|until|till|is|by|on|now|due)|:)\s*(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day,?\s*)?$/i;
const MOVED = /\b(?:has|have|had|was|were|is|are|been)\s+(?:\w+\s+)?(?:extended|postponed)|(?:extended|postponed)\s+by\b/i;

/** Pairs each date in a line with the label beside it. null when the line names no deadline. */
function groupsIn(line: Line): Group[] | null {
  const { text } = line;
  let { dates } = line;
  if (!dates.length) return null;
  const after = (i: number) => text.slice(dates[i]!.end, dates[i + 1]?.start ?? text.length);

  // "20 January – Abstract; 27 January – Paper": every date is followed by a dash or colon and its label.
  const datesFirst = dates.length > 1 && dates.every((_, i) => /^\s*[-–—:]/.test(after(i)) && classify(after(i), 'after'));
  if (!datesFirst) {
    // "Dec 15: Paper deadline extended to January 20": the first date is when the news was posted.
    if (dates.length > 1 && !classify(text.slice(0, dates[0]!.start)) && classify(after(0)) && LEADS_IN.test(after(0))) dates = dates.slice(1);

    const before = dates.map((d, i) => {
      const from = i ? dates[i - 1]!.end : dates === line.dates ? 0 : line.dates[0]!.end;
      const segment = text.slice(from, d.start);
      const named = classify(segment);
      if (!named) return null;
      const far = segment.length - named.end > 40 && !DUE.test(segment);
      return far ? null : { named, split: from + splitPoint(segment, named.at), segment };
    });
    if (before[0]) {
      const groups: (Group & { from: number })[] = [];
      for (const [i, d] of dates.entries()) {
        const b = before[i];
        const last = groups[groups.length - 1];
        const repeats = b && last && [labelOf(last.named), UNNAMED].includes(labelOf(b.named));
        if (last && (!b || (repeats && isExtended(b.segment)))) last.dates.push(d);
        else groups.push({ named: b!.named, dates: [d], region: '', from: i ? b!.split : 0 });
      }
      return groups.map((g, i) => ({ ...g, region: text.slice(g.from, groups[i + 1]?.from) }));
    }
  }

  const groups: Group[] = [];
  let waiting: Line['dates'] = [];
  let from = 0;
  for (const [i, d] of dates.entries()) {
    waiting.push(d);
    const segment = after(i).slice(0, 80);
    const named = classify(segment, 'after');
    if (!named) continue;
    const next = dates[i + 1]?.start ?? text.length;
    const news = MOVED.test(segment) ? { ...named, problem: 'Looks like the date of an announcement' } : named;
    groups.push({ named: news, dates: waiting, region: text.slice(from, next) });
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
const labelLine = (l: Line | undefined): Named | null => (l && !l.dates.length && !l.text.includes('|') && l.text.length < 80 ? classify(l.text) : null);

/** Cells of a table row with where each begins. Capture writes rows as "a | b | c". */
function cellsOf(text: string): { text: string; from: number }[] {
  let from = 0;
  return text.split('|').map((t) => {
    const cell = { text: t.trim(), from };
    from += t.length + 1;
    return cell;
  });
}

type Columns = { groups: Group[]; headings: string[] };

/**
 * Dates under column headings such as "Abstract | Paper". null when the headings name no deadline,
 * 'unclear' when they do but the cells do not line up with them.
 */
function groupsByColumn(line: Line, headers: Line[]): Columns | 'unclear' | null {
  if (!headers.length || !line.dates.length) return null;
  const cells = cellsOf(line.text);
  const heads = headers.map((h) => cellsOf(h.text));
  const headingAt = (i: number) => [...new Set(heads.map((h) => h[i]?.text ?? ''))].filter(Boolean).join(' ');
  const width = Math.max(...heads.map((h) => h.length));
  const specific = (i: number) => {
    const named = classify(headingAt(i));
    return named && labelOf(named) !== UNNAMED && !named.problem;
  };
  if (cells.length < 2 || heads.some((h) => h.length !== cells.length)) {
    const named = Array.from({ length: width }, (_, i) => i).filter(specific).length;
    return named > 1 ? 'unclear' : null;
  }

  const datesOf = (cell: { text: string; from: number }) => line.dates.filter((d) => d.start >= cell.from && d.start <= cell.from + cell.text.length + 1);
  // Cells before the first date say which row this is. A lone number is what its heading counts: "Round | 2".
  const firstDate = cells.findIndex((c) => datesOf(c).length > 0);
  const head = cells.slice(0, firstDate).map((c, i) => (/^\d+$/.test(c.text) ? `${headingAt(i)} ${c.text}` : c.text)).join(' ');
  const columns: Columns = { groups: [], headings: [] };
  let any = false;
  for (const [i, cell] of cells.entries()) {
    const dates = datesOf(cell);
    if (!dates.length) continue;
    const heading = headingAt(i);
    if (specific(i)) any = true;
    const named = classify(`${head} ${heading}`) ?? classify(cell.text);
    if (!named) continue;
    columns.groups.push({ named, dates, region: `${head} ${heading} ${cell.text}` });
    columns.headings.push(heading);
  }
  return any ? columns : null;
}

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
function pick(group: Group, text: string): Picked[] | string {
  if (group.named.problem) return group.named.problem;
  if (group.dates.some((d) => d.ambiguous)) return 'Day and month could be either way round';
  const extended = isExtended(group.region);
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
    if (group.named.kind === 'Notification') return 'A period, not a single date';
    return [{ ...replaced(old, last), note: 'The page gives a period; this is its last day.' }];
  }
  if (live.some((d) => d.endMonthDay)) return 'Several periods under one label';
  if (live.length === 2 && !old && isExtended(text.slice(first!.end, second!.start))) {
    return [replaced(first, second!)];
  }
  return live.map((d) => replaced(live.length === 1 ? old : undefined, d));
}

/** The headings a line stands under, nearest first, then the page's own. */
function subjectAt(page: Snapshot): (line: number) => (n: Named) => Named {
  const headings = page.headings ?? [];
  const own = [page.heading, page.title].map(subjectOf);
  return (line) => {
    const above = [];
    let level = 7;
    for (const h of headings.filter((x) => x.at <= line).reverse()) {
      if (h.level >= level) continue;
      level = h.level;
      above.push(subjectOf(h.text));
    }
    const main = above.findIndex((s) => s.main);
    const near = main < 0 ? [...above, ...own] : above.slice(0, main);
    const track = near.find((s) => s.track)?.track ?? null;
    const round = near.find((s) => s.round)?.round ?? null;
    return (n) => (n.own || n.kind === '' ? n : { ...n, track: n.track ?? track, round: n.round ?? round });
  };
}

function readDeadlines(page: Snapshot, lines: Line[], taxonomy: Taxonomy, unused: Extraction['unused']): { deadlines: FoundDeadline[]; labelled: Set<number> } {
  const deadlines: FoundDeadline[] = [];
  const labelled = new Set<number>();
  const fallback = pageZone(lines, taxonomy);
  const unknown = taxonomy.timezones.unstated[0] ?? taxonomy.timezones.default;
  const subject = subjectAt(page);

  const bare = lines.flatMap((l, i) => (isBare(l) && !groupsIn(l) ? [{ i, above: labelLine(lines[i - 1]), below: labelLine(lines[i + 1]) }] : []));
  const lean = bare.filter((b) => b.above && !b.below).length - bare.filter((b) => b.below && !b.above).length;
  const besideOf = new Map(bare.map((b) => [b.i, b]));
  let headers: Line[] = [];
  let inBody = false;

  const add = (found: FoundDeadline) => {
    const twin = deadlines.findIndex((d) => d.stage === found.stage && d.date === found.date && d.monthDay === found.monthDay);
    const old = deadlines[twin];
    if (!old) deadlines.push(found);
    // Said twice: keep the fuller statement.
    else if ((!old.extendedFrom && found.extendedFrom) || (old.timezone === unknown && found.timezone !== unknown)) {
      deadlines[twin] = { ...found, extendedFrom: found.extendedFrom ?? old.extendedFrom, extendedFromMonthDay: found.extendedFromMonthDay ?? old.extendedFromMonthDay, extended: found.extended || old.extended };
    }
  };

  for (const [i, line] of lines.entries()) {
    const inTable = line.text.includes('|');
    if (!inTable) {
      headers = [];
      inBody = false;
    }
    if (!line.dates.length) {
      // "Paper | TBA" is a row whose date is not known yet, not a heading.
      if (inTable && cellsOf(line.text).some((c) => /^(?:tb[acd]|to be (?:announced|determined|confirmed)|coming soon|n\/a|[-–—?]+)\b|^[-–—?]+$/i.test(c.text))) inBody = true;
      if (inTable && !inBody) headers.push(line);
      continue;
    }
    inBody = inTable;
    const columns = groupsByColumn(line, headers);
    if (columns === 'unclear') {
      labelled.add(i);
      unused.push({ excerpt: clip(line.text), reason: 'The table’s cells do not line up with its headings' });
      continue;
    }
    let groups = columns?.groups ?? groupsIn(line);
    let excerpt = line.text;
    if (!groups) {
      const beside = besideOf.get(i);
      if (!beside || (!beside.above && !beside.below)) continue;
      // "Deadline" on one side says less than a name on the other.
      const clear = [beside.above, beside.below].filter((n) => n && labelOf(n) !== UNNAMED);
      if (beside.above && beside.below && lean === 0 && clear.length !== 1) {
        labelled.add(i);
        unused.push({ excerpt: clip(line.text), reason: 'Could belong to the label above or below' });
        continue;
      }
      const useAbove = beside.above && (!beside.below || (clear.length === 1 ? clear[0] === beside.above : lean > 0));
      const labelText = lines[useAbove ? i - 1 : i + 1]!.text;
      excerpt = useAbove ? `${labelText} | ${line.text}` : `${line.text} | ${labelText}`;
      groups = [{ named: (useAbove ? beside.above : beside.below)!, dates: line.dates, region: excerpt }];
    }
    labelled.add(i);
    for (const [n, g] of groups.entries()) {
      const shown = columns ? `${columns.headings[n]}: ${clip(line.text, g.dates[0]!.start)}` : clip(excerpt, g.dates[0]!.start);
      const picked = pick(g, line.text);
      if (typeof picked === 'string') {
        unused.push({ excerpt: shown, reason: picked });
        continue;
      }
      const zone = findZone(g.region, taxonomy) ?? findZone(line.text, taxonomy) ?? headers.map((h) => findZone(h.text, taxonomy)).find(Boolean) ?? fallback;
      const named = subject(i)(g.named);
      const stages = [named, ...(named.also ? [{ ...named, kind: named.also }] : [])].map(labelOf);
      for (const p of picked) {
        for (const stage of stages) {
          add({
            ...p,
            stage,
            timezone: zone?.label ?? unknown,
            statedZone: zone?.stated ?? null,
            note: [p.note, hourNote(g.region)].filter(Boolean).join(' ') || null,
            excerpt: shown,
          });
        }
      }
    }
  }
  const repeats = (d: FoundDeadline) => d.stage === UNNAMED && deadlines.some((o) => o.stage !== UNNAMED && o.monthDay === d.monthDay && (!d.date || !o.date || o.date === d.date));
  return { deadlines: deadlines.filter((d) => !repeats(d)), labelled };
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
const SAYS_EVENT = /\bconference\b|will be held|takes? place|to be held|\bsymposium\b/i;
const NOT_THE_EVENT = /previous|\bpast\b|last year|earlier edition|discussion|\bperiod\b|\bphase\b|\bwindow\b|school|workshop|tutorial|rebuttal|review|bidding|registration|\bpc\b/i;

const plainText = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** The event the page is about, when its structured data lists several. */
function mainEvent(nodes: Json[], page: Snapshot): Json | null {
  if (nodes.length < 2) return nodes[0] ?? null;
  const about = ` ${plainText(`${page.title} | ${page.heading}`)} `;
  const own = nodes.filter((n) => typeof n.name === 'string' && plainText(n.name) && about.includes(` ${plainText(n.name)} `));
  return own.length === 1 ? own[0]! : null;
}

export function extract(page: Snapshot, taxonomy: Taxonomy): Extraction {
  const lines = page.lines.map(readLine);
  const unused: Extraction['unused'] = [];
  const x: Extraction = { deadlines: [], event: null, city: null, country: null, format: null, unused };

  const nodes = eventsIn(page.jsonLd);
  const node = mainEvent(nodes, page);
  if (nodes.length && !node) unused.push({ excerpt: `${nodes.length} events in the page’s structured data`, reason: 'It is not clear which one is this conference' });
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

  const { deadlines, labelled } = readDeadlines(page, lines, taxonomy, unused);
  x.deadlines = deadlines;

  const year = pageYear(page);
  const ranges: { line: Line; date: FoundDate; sure: boolean }[] = [];
  for (const [i, line] of lines.entries()) {
    if (!line.dates.length || labelled.has(i)) continue;
    const range = line.dates.length === 1 ? line.dates[0]! : null;
    const days = range?.iso && range.endIso ? (utc(range.endIso) - utc(range.iso)) / 86_400_000 : 0;
    const sure = SAYS_EVENT.test(line.text);
    const fits = range && !range.struck && days > 0 && days <= LONGEST_EVENT_DAYS && !NOT_THE_EVENT.test(line.text) && (year === null || range.iso!.startsWith(String(year)));
    if (fits && (sure || (i < 40 && isBare(line)))) ranges.push({ line, date: range, sure });
    else if (line.text.length < 160) unused.push({ excerpt: line.text, reason: 'No deadline named beside it' });
  }
  const best = ranges.find((r) => r.sure) ?? ranges[0];
  if (!x.event && best) x.event = { start: best.date.iso!, end: best.date.endIso!, excerpt: clip(best.line.text, best.date.start), method: 'date rule' };
  for (const r of ranges) {
    if (r.date.iso !== x.event!.start || r.date.endIso !== x.event!.end) unused.push({ excerpt: clip(r.line.text, r.date.start), reason: 'Differs from the event dates used' });
  }
  return x;
}
