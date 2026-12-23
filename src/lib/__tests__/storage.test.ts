import { afterEach, describe, expect, it, vi } from 'vitest';
import { asCosts, asProfile, asSaved, asSpan, asTheme, read } from '../storage';

const JUNK = [undefined, null, 'x', -1, {}, [], [null], { topics: null }];

afterEach(() => vi.unstubAllGlobals());

describe('stored values are shape-checked on read', () => {
  it('always yields a usable shape', () => {
    for (const junk of JUNK) {
      expect(Array.isArray(asSaved(junk))).toBe(true);
      expect(asProfile(junk)).toEqual({ topics: [], tiers: [], readyBy: '' });
      expect(asSpan(junk)).toBe(365);
      expect(asTheme(junk)).toBe('light');
      expect(asCosts(junk)).toEqual({});
    }
  });

  it('keeps what is valid', () => {
    expect(asSaved(['a-2026', 4, 'a-2026', 'b-2026'])).toEqual(['a-2026', 'b-2026']);
    expect(asProfile({ topics: ['robotics', 1], tiers: ['CORE A'], readyBy: '2026-11-01' })).toEqual({
      topics: ['robotics'], tiers: ['CORE A'], readyBy: '2026-11-01',
    });
    expect(asSpan(90)).toBe(90);
    expect(asTheme('dark')).toBe('dark');
  });

  it('drops a cost entry with a missing or non-numeric figure', () => {
    const good = { tierIndex: null, registrationOverride: 1, nights: 2, nightlyRate: 3, travel: 4, visa: 5, perDiem: 6, perDiemDays: 7, currency: 'EUR' };
    expect(asCosts({ a: good, b: { ...good, travel: 'x' }, c: null })).toEqual({ a: good });
  });
});

describe('read', () => {
  it('passes undefined through the check when storage is empty, broken or blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => null });
    expect(read('k', asSaved)).toEqual([]);
    vi.stubGlobal('localStorage', { getItem: () => '{not json' });
    expect(read('k', asSaved)).toEqual([]);
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); } });
    expect(read('k', asSaved)).toEqual([]);
  });
});
