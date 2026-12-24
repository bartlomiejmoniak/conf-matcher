/** Finds English calendar dates in a line of text. A year or an order that the text does not settle is left open. */

export interface FoundDate {
  /** Where the date sits in the line. */
  start: number;
  end: number;
  /** null when the year is not written, or the date is ambiguous. */
  iso: string | null;
  /** MM-DD, or '' when ambiguous. */
  monthDay: string;
  /** Last day, when the text gives a range. */
  endIso?: string | null;
  endMonthDay?: string;
  ambiguous?: true;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MON =
  '(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\b\\.?';
const DAY = '(\\d{1,2})(?:st|nd|rd|th)?(?!\\d)';
const YEAR = '(?:,?\\s*(20\\d{2})(?!\\d))?';
const DASH = '\\s*(?:[-–—]|\\bto\\b)\\s*';
const OF = '\\s*(?:of\\s+)?';
/** "2 May" in "Round 2 May 20, 2027" is not a date. */
const NOT_MONTH_FIRST = '(?!\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+20\\d{2})';
/** In "Jan 20 Jan 27" the 20 belongs to the month before it. */
const NOT_AFTER_MONTH = `(?<!(?<!\\d(?:st|nd|rd|th)?\\s*)${MON}\\s+)`;

type Parts = { y?: string; m: number; d: string; y2?: string; m2?: number; d2?: string; ambiguous?: boolean };
const month = (s: string): number => MONTHS.indexOf(s.slice(0, 3).toLowerCase()) + 1;

const PATTERNS: { re: RegExp; read: (g: (string | undefined)[]) => Parts }[] = [
  {
    re: new RegExp(`\\b(20\\d{2})([-/.])(\\d{1,2})\\2(\\d{1,2})(?!\\d)`, 'g'),
    read: (g) => ({ y: g[1], m: +g[3]!, d: g[4]! }),
  },
  { re: /\b(\d{1,2})\.(\d{1,2})\.(20\d{2})\b/g, read: (g) => ({ y: g[3], m: +g[2]!, d: g[1]! }) },
  {
    re: /\b(\d{1,2})([/-])(\d{1,2})\2(20\d{2})\b/g,
    read: (g) => {
      const [a, b] = [+g[1]!, +g[3]!];
      if (a > 12) return { y: g[4], m: b, d: g[1]! };
      return { y: g[4], m: a, d: g[3]!, ambiguous: b <= 12 && a !== b };
    },
  },
  // 31 May – 4 June 2027
  {
    re: new RegExp(`\\b${DAY}\\s+${MON}${YEAR}${DASH}${DAY}\\s+${MON}${YEAR}`, 'gi'),
    read: (g) => ({ d: g[1]!, m: month(g[2]!), y: g[3], d2: g[4], m2: month(g[5]!), y2: g[6] }),
  },
  // 14–18 June 2027
  {
    re: new RegExp(`\\b${DAY}${DASH}${DAY}${OF}${MON}${YEAR}`, 'gi'),
    read: (g) => ({ d: g[1]!, d2: g[2], m: month(g[3]!), m2: month(g[3]!), y2: g[4] }),
  },
  // May 31 – June 4, 2027 and June 14–18, 2027
  {
    re: new RegExp(`\\b${MON}\\s*${DAY}${YEAR}${DASH}(?:${MON}\\s*)?${DAY}${YEAR}`, 'gi'),
    read: (g) => ({ m: month(g[1]!), d: g[2]!, y: g[3], m2: month(g[4] ?? g[1]!), d2: g[5], y2: g[6] }),
  },
  {
    re: new RegExp(`\\b${NOT_AFTER_MONTH}${DAY}${OF}${MON}${NOT_MONTH_FIRST}${YEAR}`, 'gi'),
    read: (g) => ({ d: g[2]!, m: month(g[3]!), y: g[4] }),
  },
  { re: new RegExp(`\\b${MON}\\s*${DAY}${YEAR}`, 'gi'), read: (g) => ({ m: month(g[1]!), d: g[2]!, y: g[3] }) },
];

const two = (n: number): string => String(n).padStart(2, '0');

/** YYYY-MM-DD, or null when there is no such day. */
export function isoDate(year: number, monthDay: string): string | null {
  const iso = `${year}-${monthDay}`;
  const d = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
}

/** The year a range's first day falls in, when only the last day carries one. */
const startYear = (from: string, to: string, year: number): number => (from > to ? year - 1 : year);

function build(start: number, end: number, p: Parts): FoundDate | null {
  const md = `${two(p.m)}-${two(+p.d)}`;
  // 2028 is a leap year, so this only rejects days that never exist.
  if (!isoDate(2028, md)) return null;
  if (p.ambiguous) return { start, end, iso: null, monthDay: '', ambiguous: true };
  if (p.d2 === undefined) {
    const iso = p.y ? isoDate(+p.y, md) : null;
    return p.y && !iso ? null : { start, end, iso, monthDay: md };
  }
  const md2 = `${two(p.m2!)}-${two(+p.d2)}`;
  if (!isoDate(2028, md2)) return null;
  const y2 = p.y2 ? +p.y2 : p.y ? +p.y + (md > md2 ? 1 : 0) : null;
  const y1 = p.y ? +p.y : y2 === null ? null : startYear(md, md2, y2);
  const iso = y1 === null ? null : isoDate(y1, md);
  const endIso = y2 === null ? null : isoDate(y2, md2);
  if (y1 !== null && (!iso || !endIso || endIso < iso)) return null;
  return { start, end, iso, monthDay: md, endIso, endMonthDay: md2 };
}

export function findDates(text: string): FoundDate[] {
  const found: FoundDate[] = [];
  for (const { re, read } of PATTERNS) {
    for (const m of text.matchAll(re)) {
      // The verb "may" is lower case; the month is not.
      if (/\bmay\b/.test(m[0])) continue;
      const [start, end] = [m.index, m.index + m[0].length];
      if (found.some((f) => start < f.end && end > f.start)) continue;
      const date = build(start, end, read([...m]));
      if (date) found.push(date);
    }
  }
  found.sort((a, b) => a.start - b.start);
  return lendYears(found);
}

/** "Jan 20, … Jan 27, 2027": the year is written once for both, unless they straddle a new year. */
function lendYears(dates: FoundDate[]): FoundDate[] {
  return dates.map((d, i) => {
    if (d.iso || d.ambiguous || d.endIso !== undefined) return d;
    const after = dates.slice(i + 1).find((o) => o.iso);
    const before = dates.slice(0, i).reverse().find((o) => o.iso);
    const lender = after && d.monthDay <= after.monthDay ? after : before && d.monthDay >= before.monthDay ? before : null;
    return lender ? { ...d, iso: isoDate(+lender.iso!.slice(0, 4), d.monthDay) } : d;
  });
}
