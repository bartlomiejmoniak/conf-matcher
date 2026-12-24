import { afterEach, describe, expect, it, vi } from 'vitest';
import { localDate } from '../dates';

describe('the date of a moment', () => {
  afterEach(() => vi.unstubAllEnvs());

  it("is the reader's own, not UTC's", () => {
    vi.stubEnv('TZ', 'America/Los_Angeles');
    expect(localDate('2027-01-11T02:00:00.000Z')).toBe('2027-01-10');
    vi.stubEnv('TZ', 'Asia/Tokyo');
    expect(localDate('2027-01-10T20:00:00.000Z')).toBe('2027-01-11');
  });
});
