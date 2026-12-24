import { describe, expect, it } from 'vitest';
import { asFollows, isFollowing, toggleFollow, watchRows, type Follow } from '../follows';
import type { VenueView } from '../types';

const ed = (targetId: string): Follow => ({ kind: 'edition', targetId });
const se = (targetId: string): Follow => ({ kind: 'series', targetId });

const view = (id: string, daysLeft: number | null = null): VenueView =>
  ({ id, name: id, seriesId: id.replace(/-\d{4}$/, ''), event: { start: null, end: null }, daysLeft }) as VenueView;

describe('reading stored follows', () => {
  it('converts saved venues once, when nothing newer is stored', () => {
    expect(asFollows(undefined, ['a-2026'])).toEqual([ed('a-2026')]);
    expect(asFollows([], ['a-2026'])).toEqual([]); // emptied on purpose stays empty
  });

  it('drops malformed and repeated follows', () => {
    expect(asFollows([ed('a-2026'), ed('a-2026'), { kind: 'x', targetId: 'b' }, null], [])).toEqual([ed('a-2026')]);
    expect(asFollows('junk', ['a-2026'])).toEqual([ed('a-2026')]);
  });
});

describe('toggling', () => {
  it('keeps a series and an edition apart even with the same id', () => {
    const follows = toggleFollow([], se('x'));
    expect(isFollowing(follows, se('x'))).toBe(true);
    expect(isFollowing(follows, ed('x'))).toBe(false);
    expect(toggleFollow(follows, se('x'))).toEqual([]);
  });
});

describe('what the watchlist shows', () => {
  it('resolves a series to its current edition, merging a direct follow', () => {
    const open = view('x-2027', 40);
    expect(watchRows([ed('x-2027'), se('x')], [view('x-2026'), open]).rows).toEqual([{ venue: open, via: [ed('x-2027'), se('x')] }]);
  });

  it('keeps an older edition followed on its own beside the series', () => {
    expect(watchRows([ed('x-2026'), se('x')], [view('x-2026'), view('x-2027', 40)]).rows.map((r) => r.venue.id)).toEqual(['x-2026', 'x-2027']);
  });

  it('keeps an edition of a followed series that has a paper at it', () => {
    const views = [view('x-2027'), view('x-2028', 40), view('y-2027')];
    expect(watchRows([se('x')], views, ['x-2027', 'y-2027']).rows.map((r) => [r.venue.id, r.via])).toEqual([
      ['x-2028', [se('x')]],
      ['x-2027', [se('x')]],
    ]);
  });

  it('keeps a fully closed series on the list', () => {
    expect(watchRows([se('x')], [view('x-2026')]).rows[0]!.venue.id).toBe('x-2026');
  });

  it('reports what has left the index', () => {
    expect(watchRows([ed('gone-2026'), se('gone')], [])).toEqual({ rows: [], missing: [ed('gone-2026'), se('gone')] });
  });
});
