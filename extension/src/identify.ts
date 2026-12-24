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

/** The single year that the title and main heading name. */
export function pageYear(page: Snapshot): number | null {
  const years = new Set([...`${page.title} ${page.heading}`.matchAll(/\b(20\d{2})\b/g)].map((m) => Number(m[1])));
  return years.size === 1 ? [...years][0]! : null;
}

const newest = (list: Venue[]): Venue | undefined => [...list].sort((a, b) => (editionYear(b) ?? 0) - (editionYear(a) ?? 0))[0];

/** Another edition can live at the same address next year, so the year on the page decides. */
function forYear(candidates: Venue[], year: number | null, by: 'address' | 'name', venues: Venue[], series: Series[]): Match {
  const latest = newest(candidates);
  if (!latest) return { kind: 'none' };
  if (year === null) return { kind: 'venue', venue: latest, by };
  const siblings = [...candidates, ...venues.filter((v) => v.seriesId === latest.seriesId)];
  const exact = siblings.find((v) => editionYear(v) === year);
  if (exact) return { kind: 'venue', venue: exact, by };
  const own = series.find((s) => s.id === latest.seriesId);
  return own && year > (editionYear(newest(siblings)!) ?? 0) ? { kind: 'edition', series: own, year } : { kind: 'none' };
}

/** A name may be followed by an ordinary sentence, but not by more of a longer name. */
const AFTER_NAME = '(?!\\s+(?!(?:will|is|are|was|has|invites?|takes?|call|cfp|submissions?|website|home|program)\\b)[a-z&])';
const nameRe = (fullName: string): RegExp =>
  new RegExp(`(?<![\\w-])${fullName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?!\\w)${AFTER_NAME}`, 'i');

export function identify(page: Snapshot, venues: Venue[], series: Series[]): Match {
  const year = pageYear(page);
  const { hostname, pathname } = new URL(page.url);
  const [host, path] = [bareHost(hostname), pathname.toLowerCase()];

  const hits = knownPages(venues).filter((p) => covers(p, host, path));
  if (hits.length) {
    const longest = Math.max(...hits.map((p) => p.path.length));
    const ids = new Set(hits.filter((p) => p.path.length === longest).map((p) => p.venueId));
    return forYear(venues.filter((v) => ids.has(v.id)), year, 'address', venues, series);
  }

  // A workshop's page names its host conference; those are not the host's deadlines.
  if (/workshop/i.test(`${page.title} ${page.heading}`)) return { kind: 'none' };
  const text = [page.title, page.heading, ...page.lines.slice(0, 30)].join('\n');
  const named = series.filter((s) => nameRe(s.fullName).test(text));
  const outer = named.filter((s) => !named.some((o) => o !== s && o.fullName.length > s.fullName.length && o.fullName.toLowerCase().includes(s.fullName.toLowerCase())));
  if (outer.length !== 1) return { kind: 'none' };
  return forYear(venues.filter((v) => v.seriesId === outer[0]!.id), year, 'name', venues, series);
}
