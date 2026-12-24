/**
 * Works out which record a page belongs to, on the device, once the reader has clicked.
 * A short name never identifies a conference: several can share one.
 */
import { editionYear } from '../../src/lib/matching';
import type { Series, Venue } from '../../src/lib/types';
import type { Snapshot } from './capture';

export interface KnownPage {
  venueId: string;
  host: string;
  /** '' for a whole site, otherwise '/path' with no trailing slash. */
  path: string;
}

export type Match =
  | { kind: 'venue'; venue: Venue; by: 'address' | 'name' }
  | { kind: 'edition'; series: Series; year: number }
  | { kind: 'none' };

const bareHost = (host: string): string => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');

/** The conference pages in the data, also used for the browser-side rules that mark the icon. */
export function knownPages(venues: Venue[]): KnownPage[] {
  const pages = new Map<string, KnownPage>();
  for (const v of venues) {
    for (const link of [v.links?.cfp, v.links?.website]) {
      if (!link || !URL.canParse(link)) continue;
      const { hostname, pathname } = new URL(link);
      const page = { venueId: v.id, host: bareHost(hostname), path: pathname.replace(/\/(?:index\.\w+|home)?\/?$/, '') };
      pages.set(`${page.venueId} ${page.host}${page.path}`, page);
    }
  }
  return [...pages.values()];
}

const covers = (page: KnownPage, host: string, path: string): boolean =>
  page.host === host && (path === page.path.toLowerCase() || path.startsWith(`${page.path.toLowerCase()}/`));

const MONTHS = /^(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)$/i;
/** Years written out, and those in "AAAI-28", "ICSE'27" and "CVPR27". */
function yearsIn(text: string): number[] {
  const short = [...text.matchAll(/(?:\b([A-Za-z0-9]*[A-Z]{2,})-?|\b([A-Za-z]*[A-Z])-|['’])([2-4]\d)\b/g)].filter((m) => !MONTHS.test(m[1] ?? m[2] ?? ''));
  return [...[...text.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1])), ...short.map((m) => 2000 + Number(m[3]))];
}
const single = (years: number[]): number | null => (new Set(years).size === 1 ? years[0]! : null);

/** The single year that the title and main heading name. */
export const pageYear = (page: Pick<Snapshot, 'title' | 'heading'>): number | null => single(yearsIn(`${page.title}\n${page.heading}`));

/** The year in part of an address: "/2027/dates", "/aaai-28/", "/usenixsecurity27". */
const pathYear = (path: string): number | null =>
  single([...path.matchAll(/(?:(?<!\d)(20\d{2})|(?<=[a-z][-_]?)([2-4]\d))(?!\d)/gi)].map((m) => (m[1] ? Number(m[1]) : 2000 + Number(m[2]))));

/** Whether this address is one of the record's own pages, for its own edition. */
export function isOwnPage(venue: Venue, url: string): boolean {
  const { hostname, pathname } = new URL(url);
  const path = pathname.toLowerCase();
  return knownPages([venue]).some((p) => {
    if (!covers(p, bareHost(hostname), path)) return false;
    const year = pathYear(path.slice(p.path.length));
    return year === null || isEdition(venue, year);
  });
}

/** An edition is known by the year in its id, or by the year it is held in. */
const isEdition = (v: Venue, year: number): boolean => v.id.endsWith(`-${year}`) || editionYear(v) === year;

const newest = (list: Venue[]): Venue | undefined => [...list].sort((a, b) => (editionYear(b) ?? 0) - (editionYear(a) ?? 0))[0];

/** Another edition can live at the same address next year, so the year on the page decides. */
function forYear(candidates: Venue[], year: number | null, by: 'address' | 'name', venues: Venue[], series: Series[]): Match {
  const latest = newest(candidates);
  if (!latest) return { kind: 'none' };
  // A name alone could be on any page about any edition.
  if (year === null) return by === 'address' ? { kind: 'venue', venue: latest, by } : { kind: 'none' };
  const siblings = [...candidates, ...venues.filter((v) => v.seriesId === latest.seriesId)];
  const exact = siblings.find((v) => v.id.endsWith(`-${year}`)) ?? siblings.find((v) => isEdition(v, year));
  if (exact) return { kind: 'venue', venue: exact, by };
  const own = series.find((s) => s.id === latest.seriesId);
  return own && year > (editionYear(newest(siblings)!) ?? 0) ? { kind: 'edition', series: own, year } : { kind: 'none' };
}

/** A name may be followed by an ordinary sentence, but not by more of a longer name. */
const AFTER_NAME = '(?!\\s+(?!(?:will|is|are|was|has|invites?|takes?|call|cfp|submissions?|website|home|program)\\b)[a-z&])';
const nameRe = (fullName: string): RegExp =>
  new RegExp(`(?<![\\w-])${fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?!\\w)${AFTER_NAME}`, 'i');
const shortNameRe = (name: string): RegExp => new RegExp(`(?<![a-z0-9])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'i');

/** "In conjunction with X", "hosted at X", "EarthVision @ X": the page is about something else. */
const GUEST = /(?:in conjunction with|co-?located (?:with|at)|part of|affiliated with|(?:held|hosted|organi[sz]ed|taking place) (?:with|at|by|alongside|during)|@)[^.;]{0,60}$/i;

/** Whether one piece of text names the conference as its own subject. */
function names(text: string, fullName: string): boolean {
  const m = nameRe(fullName).exec(text);
  return !!m && !GUEST.test(text.slice(0, m.index));
}

export function identify(page: Snapshot, venues: Venue[], series: Series[]): Match {
  const { hostname, pathname } = new URL(page.url);
  const [host, path] = [bareHost(hostname), pathname.toLowerCase()];

  const hits = knownPages(venues).filter((p) => covers(p, host, path));
  if (hits.length) {
    const longest = Math.max(...hits.map((p) => p.path.length));
    const ids = new Set(hits.filter((p) => p.path.length === longest).map((p) => p.venueId));
    const year = pageYear(page) ?? pathYear(path.slice(longest));
    return forYear(venues.filter((v) => ids.has(v.id)), year, 'address', venues, series);
  }

  // A workshop's page names its host conference; those are not the host's deadlines.
  if (/workshop/i.test(`${page.title} ${page.heading}`)) return { kind: 'none' };
  const titles = [page.title, page.heading];
  const named = series.filter(
    (s) =>
      titles.some((t) => names(t, s.fullName)) ||
      // Further down a page many conferences are mentioned, so there the title must carry the short name too.
      (titles.some((t) => shortNameRe(s.name).test(t)) && page.lines.slice(0, 30).some((l) => names(l, s.fullName))),
  );
  const outer = named.filter((s) => !named.some((o) => o !== s && o.fullName.length > s.fullName.length && o.fullName.toLowerCase().includes(s.fullName.toLowerCase())));
  if (outer.length !== 1) return { kind: 'none' };
  const [own] = outer as [Series];
  // The address counts only where the conference's name stands beside the year: /aaai-28/.
  const beside = path.split('/').filter((p) => shortNameRe(own.name).test(p)).join('/');
  return forYear(venues.filter((v) => v.seriesId === own.id), pageYear(page) ?? pathYear(beside), 'name', venues, series);
}
