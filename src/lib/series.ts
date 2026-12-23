import { editionYear } from './matching';
import type { Series, Venue, VenueView } from './types';

const suffix = (s: Series | undefined): string => (s?.distinguisher ? ` (${s.distinguisher})` : '');

/** "ICLR", or "ICIS (information systems)" where another series uses the same short name. */
export const seriesLabel = (s: Series): string => s.name + suffix(s);

/** The same rule for one edition: "ICIS 2026 (information systems)". */
export const editionLabel = (v: Venue, s: Series | undefined): string => v.name + suffix(s);

/** Every edition of a series in the index, newest first. */
export const editionsOf = (seriesId: string, views: VenueView[]): VenueView[] =>
  views.filter((v) => v.seriesId === seriesId).sort((a, b) => (editionYear(b) ?? 0) - (editionYear(a) ?? 0));

/** The edition a follower of the series cares about now: the soonest open deadline, or else the newest. */
export function currentEdition(editions: VenueView[]): VenueView | null {
  const open = editions.filter((v) => v.daysLeft !== null).sort((a, b) => a.daysLeft! - b.daysLeft!);
  return open[0] ?? [...editions].sort((a, b) => (editionYear(b) ?? 0) - (editionYear(a) ?? 0))[0] ?? null;
}
