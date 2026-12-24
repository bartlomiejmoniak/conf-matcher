/**
 * Date maths is on plain YYYY-MM-DD strings in UTC — no timezone drift, no Date parsing surprises.
 * The one question that needs a real instant, whether a deadline has passed, is `closesAt` in matching.ts.
 */

export const ISO = /^\d{4}-\d{2}-\d{2}$/;

/** Midnight UTC for a YYYY-MM-DD string. */
export const utc = (iso: string): number => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));

export const daysBetween = (from: string, to: string): number =>
  Math.round((utc(to) - utc(from)) / 86_400_000);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The reader's calendar day for a stored timestamp, as YYYY-MM-DD. */
export function localDate(timestamp: string): string {
  const d = new Date(timestamp);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** "4 Feb 2027" */
export function fmtDate(iso: string | null | undefined): string {
  if (!iso || !ISO.test(iso)) return '—';
  return `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
}

/** "14–18 Jun 2027", "31 May – 4 Jun 2027", or "Dates not announced". */
export function fmtRange(start: string | null, end: string | null): string {
  if (!start || !end) return 'Dates not announced';
  if (start === end) return fmtDate(start);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  const sameMonth = sameYear && start.slice(5, 7) === end.slice(5, 7);
  if (sameMonth) return `${+start.slice(8, 10)}–${+end.slice(8, 10)} ${MONTHS[+end.slice(5, 7) - 1]} ${end.slice(0, 4)}`;
  if (sameYear) return `${+start.slice(8, 10)} ${MONTHS[+start.slice(5, 7) - 1]} – ${fmtDate(end)}`;
  return `${fmtDate(start)} – ${fmtDate(end)}`;
}

/**
 * "in 86 days" / "tomorrow", and on the last day "5 hours left". `hours` is null when the
 * venue states no usable timezone, so the last day then sends the reader to the CFP for the hour.
 */
export function relative(days: number, hours: number | null): string {
  if (days === 0) {
    if (hours === null) return 'today, exact hour in the CFP';
    if (hours < 1) return 'less than an hour left';
    return `${hours} ${hours === 1 ? 'hour' : 'hours'} left`;
  }
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/** "Feb 2027" */
export const fmtMonth = (year: number, monthIndex: number): string => `${MONTHS[monthIndex]} ${year}`;

export const addMonths = (year: number, monthIndex: number, n: number): [number, number] => {
  const total = year * 12 + monthIndex + n;
  return [Math.floor(total / 12), total % 12];
};
