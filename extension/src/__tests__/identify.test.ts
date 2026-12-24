import { describe, expect, it } from 'vitest';
import seriesDoc from '../../../data/series.json';
import venuesDoc from '../../../data/venues.json';
import type { Series, Venue } from '../../../src/lib/types';
import type { Snapshot } from '../capture';
import { identify, knownPages } from '../identify';

const venues = venuesDoc.venues as unknown as Venue[];
const series = seriesDoc.series as Series[];
const at = (url: string, title = '', extra: Partial<Snapshot> = {}) => {
  const m = identify({ url, title, heading: '', jsonLd: [], lines: [], ...extra }, venues, series);
  return m.kind === 'venue' ? `${m.venue.id} by ${m.by}` : m.kind === 'edition' ? `${m.series.id} ${m.year}` : 'none';
};

describe('knownPages', () => {
  it('covers every conference address in the data', () => {
    const withLinks = venues.filter((v) => v.links?.cfp || v.links?.website);
    expect(new Set(knownPages(venues).map((p) => p.venueId))).toEqual(new Set(withLinks.map((v) => v.id)));
  });
  it('drops www, index files, trailing slashes and a trailing dot on the host', () => {
    const pages = knownPages([
      { id: 'a', links: { cfp: 'https://www.Example.org./index.html', website: 'https://example.org/' } },
      { id: 'b', links: { cfp: 'https://example.org/2027/' } },
    ] as Venue[]);
    expect(pages).toEqual([
      { venueId: 'a', host: 'example.org', path: '' },
      { venueId: 'b', host: 'example.org', path: '/2027' },
    ]);
  });
});

describe('identify by address', () => {
  it.each([
    ['https://iclr.cc/Conferences/2027/CallForPapers', 'iclr-2027 by address'],
    ['https://www.iclr.cc/Conferences/2027/Dates?x=1#top', 'iclr-2027 by address'],
    ['https://aaai.org/conference/aaai/aaai-27/', 'aaai-2027 by address'],
    ['https://aaai.org/conference/aaai/aaai-27/eaai-27-call/', 'eaai-2027 by address'],
    ['https://sites.google.com/view/3dor26/cfp', '3dor-2026 by address'],
    ['https://sites.google.com/view/something-else', 'none'],
    ['https://iclr.cc.evil.example/Conferences/2027', 'none'],
    ['https://aaai.org/conference/aaai/aaai-270/', 'none'],
  ])('%s → %s', (url, expected) => expect(at(url)).toBe(expected));
  it('prefers the edition the page names', () => {
    expect(at('https://wacv.thecvf.com/', 'WACV 2028')).toBe('wacv-2028 by address');
    expect(at('https://wacv.thecvf.com/', 'WACV 2029')).toBe('wacv 2029');
  });
  it('does not compare an older edition with this record', () =>
    expect(at('https://wacv.thecvf.com/', 'WACV 2019')).toBe('none'));
});

describe('identify by name', () => {
  const elsewhere = 'https://news.example.org/post';
  it('knows a full name', () =>
    expect(at(elsewhere, 'International Conference on Learning Representations 2027')).toBe('iclr-2027 by name'));
  it('finds the full name in the first lines, whatever the case and spacing', () =>
    expect(at(elsewhere, 'ICLR 2027', { lines: ['The International  conference on learning representations (ICLR)'] })).toBe('iclr-2027 by name'));
  it('never matches a short name alone', () => expect(at(elsewhere, 'ICLR 2027')).toBe('none'));
  it('does not take a longer name for the one it starts with', () =>
    expect(at(elsewhere, 'International Conference on Computer Vision Theory and Applications 2027')).toBe('none'));
  it('gives up when several conferences are named', () =>
    expect(at(elsewhere, 'International Conference on Machine Learning, International Conference on Learning Representations 2027')).toBe('none'));
  it('does not take a workshop for the conference it names', () =>
    expect(at(elsewhere, 'Workshop on Tiny Models', { lines: ['Held with the International Conference on Learning Representations 2027'] })).toBe('none'));
  it('proposes a new edition of a known series', () =>
    expect(at(elsewhere, 'International Conference on Learning Representations 2031')).toBe('iclr 2031'));
  it('reads a two-digit year', () => {
    expect(at(elsewhere, 'AAAI-28', { heading: 'The 42nd AAAI Conference on Artificial Intelligence (AAAI-28)' })).toBe('aaai 2028');
    expect(at(elsewhere, 'AAAI-28', { heading: 'The 42nd AAAI Conference on Artificial Intelligence' })).toBe('aaai 2028');
    expect(at('https://aaai.org/conference/aaai/aaai-28/', 'The AAAI Conference on Artificial Intelligence')).toBe('aaai 2028');
  });
  it('does not pick an edition when no year is known', () =>
    expect(at(elsewhere, 'International Conference on Learning Representations')).toBe('none'));
  it.each(['In conjunction with the', 'Co-located with the', 'Part of the', 'Held at the'])('refuses "%s …"', (words) =>
    expect(at(elsewhere, 'EarthVision 2027', { lines: [`${words} IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR) 2027`] })).toBe('none'));
  it('needs the short name in the title when the full name is only in the text', () =>
    expect(at(elsewhere, 'EarthVision 2027', { lines: ['IEEE/CVF Conference on Computer Vision and Pattern Recognition'] })).toBe('none'));
});
