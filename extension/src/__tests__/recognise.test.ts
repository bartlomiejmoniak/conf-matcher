import { describe, expect, it } from 'vitest';
import venuesDoc from '../../../data/venues.json';
import type { Venue } from '../../../src/lib/types';
import { iconPixels, type IconColors } from '../icon';
import { knownPages } from '../identify';
import { firefoxPatterns, urlFilters } from '../recognise';

const pages = knownPages(venuesDoc.venues as unknown as Venue[]);

describe('browser-side rules', () => {
  it('cover each host with and without www, and only its own path', () => {
    const one = [{ venueId: 'a', host: 'iclr.cc', path: '/Conferences/2027' }, { venueId: 'b', host: 'x.org', path: '' }];
    expect(urlFilters(one)).toEqual([
      { hostEquals: 'iclr.cc', pathPrefix: '/Conferences/2027', schemes: ['http', 'https'] },
      { hostEquals: 'www.iclr.cc', pathPrefix: '/Conferences/2027', schemes: ['http', 'https'] },
      { hostEquals: 'x.org', pathPrefix: '/', schemes: ['http', 'https'] },
      { hostEquals: 'www.x.org', pathPrefix: '/', schemes: ['http', 'https'] },
    ]);
    expect(firefoxPatterns(one)).toEqual(['*://iclr.cc/Conferences/2027*', '*://www.iclr.cc/Conferences/2027*', '*://x.org/*', '*://www.x.org/*']);
  });
  it('never cover a whole shared host', () => {
    for (const host of ['sites.google.com', 'aaai.org', 'usenix.org', 'conf.researchr.org']) {
      const own = urlFilters(pages).filter((f) => f.hostEquals === host);
      expect(own.length).toBeGreaterThan(0);
      expect(own.every((f) => f.pathPrefix !== '/')).toBe(true);
    }
  });
  it('are valid match patterns, each once', () => {
    const patterns = firefoxPatterns(pages);
    expect(new Set(patterns).size).toBe(patterns.length);
    for (const p of patterns) expect(p).toMatch(/^\*:\/\/[a-z0-9.-]+\/[^\s*]*\*$/);
  });
});

describe('icon', () => {
  const colors: IconColors = { idle: '#111111', known: '#ff0000', mark: '#ffffff' };
  const at = (px: Uint8ClampedArray, size: number, x: number, y: number) => [...px.slice((y * size + x) * 4, (y * size + x) * 4 + 4)];
  it('is filled in the colour of its state', () => {
    expect(at(iconPixels(32, 'idle', colors), 32, 0, 0)).toEqual([0x11, 0x11, 0x11, 255]);
    expect(at(iconPixels(32, 'known', colors), 32, 0, 0)).toEqual([255, 0, 0, 255]);
  });
  it('differs in shape as well as colour', () => {
    const same: IconColors = { idle: '#111111', known: '#111111', mark: '#ffffff' };
    expect(iconPixels(16, 'known', same)).not.toEqual(iconPixels(16, 'idle', same));
  });
  it.each([16, 32, 48, 128])('fills %i px', (n) => expect(iconPixels(n, 'idle', colors)).toHaveLength(n * n * 4));
});
