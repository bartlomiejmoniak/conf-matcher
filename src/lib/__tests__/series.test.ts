import { describe, expect, it } from 'vitest';
import { currentEdition, editionsOf, seriesLabel } from '../series';
import type { VenueView } from '../types';

const icis = { id: 'icis', name: 'ICIS', fullName: 'International Conference on Information Systems' };

const edition = (id: string, daysLeft: number | null = null): VenueView =>
  ({ id, name: id, seriesId: id.replace(/-\d{4}$/, ''), event: { start: null, end: null }, daysLeft }) as VenueView;

describe('a series', () => {
  it('shows its distinguisher after the short name', () => {
    expect(seriesLabel(icis)).toBe('ICIS');
    expect(seriesLabel({ ...icis, distinguisher: 'information systems' })).toBe('ICIS (information systems)');
  });

  it('lists its own editions, newest first', () => {
    expect(editionsOf('x', [edition('x-2026'), edition('y-2027'), edition('x-2027')]).map((v) => v.id)).toEqual(['x-2027', 'x-2026']);
  });

  it('is currently the edition with the soonest open deadline, or else the newest', () => {
    expect(currentEdition([edition('x-2028'), edition('x-2027', 200), edition('x-2026', 3)])!.id).toBe('x-2026');
    expect(currentEdition([edition('x-2026'), edition('x-2027')])!.id).toBe('x-2027');
    expect(currentEdition([])).toBeNull();
  });
});
