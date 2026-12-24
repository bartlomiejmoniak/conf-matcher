import { currentEdition, editionsOf } from './series';
import type { VenueView } from './types';

/** Following one year's edition, or a series and with it every edition to come. */
export interface Follow {
  kind: 'series' | 'edition';
  targetId: string;
}

const same = (a: Follow, b: Follow): boolean => a.kind === b.kind && a.targetId === b.targetId;

export const isFollowing = (follows: Follow[], f: Follow): boolean => follows.some((x) => same(x, f));

export const toggleFollow = (follows: Follow[], f: Follow): Follow[] =>
  isFollowing(follows, f) ? follows.filter((x) => !same(x, f)) : [...follows, f];

/**
 * Read stored follows. A browser from before follows existed has only its saved venue ids,
 * which become edition follows; an empty list is an answer, not a reason to convert again.
 */
export function asFollows(raw: unknown, legacySaved: string[]): Follow[] {
  if (!Array.isArray(raw)) return legacySaved.map((targetId) => ({ kind: 'edition', targetId }));
  return raw
    .filter((f): f is Follow => (f?.kind === 'series' || f?.kind === 'edition') && typeof f.targetId === 'string')
    .map(({ kind, targetId }) => ({ kind, targetId }))
    .filter((f, i, all) => all.findIndex((x) => same(x, f)) === i);
}

export interface Watched {
  /** One row per edition; `via` is every follow that leads to it. */
  rows: { venue: VenueView; via: Follow[] }[];
  /** Follows whose edition or series is no longer in the index. Reported, never dropped. */
  missing: Follow[];
}

/**
 * `trackedIds` are the venues papers were sent to. A followed series moves on to its next edition
 * when one closes, but an edition with a paper at it stays: its decision is still to come.
 */
export function watchRows(follows: Follow[], views: VenueView[], trackedIds: string[] = []): Watched {
  const rows = new Map<string, Watched['rows'][number]>();
  const missing: Follow[] = [];

  for (const f of follows) {
    const editions = f.kind === 'series' ? editionsOf(f.targetId, views) : views.filter((v) => v.id === f.targetId);
    const current = currentEdition(editions);
    if (!current) {
      missing.push(f);
      continue;
    }
    for (const venue of [current, ...editions.filter((v) => v !== current && trackedIds.includes(v.id))]) {
      const row = rows.get(venue.id);
      if (row) row.via.push(f);
      else rows.set(venue.id, { venue, via: [f] });
    }
  }
  return { rows: [...rows.values()], missing };
}
