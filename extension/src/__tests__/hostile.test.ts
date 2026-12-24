import { expect, it } from 'vitest';
import type { Series, Taxonomy, Venue } from '../../../src/lib/types';
import { withoutEmails, type Snapshot } from '../capture';
import { series, taxonomy, venues } from '../data';
import { extract } from '../extract';
import { identify } from '../identify';

const page = (more: Partial<Snapshot>): Snapshot => ({ url: 'https://x.example/', title: '', heading: '', jsonLd: [], lines: [], headings: [], ...more });
const read = (p: Snapshot) => {
  identify(p, venues as Venue[], series as Series[]);
  return extract(p, taxonomy as Taxonomy);
};

/** Pieces of what the patterns look for, repeated to the longest line that is read. */
const PIECES = ['a', ' ', '1 ', 'May ', 'May 1 ', '1 May ', 'May 1 - ', 'not extended ', '|', '(', '\uE000', 'UTC-', 'round ', 'first second ', 'workshop ', '3rd ', '12:59 ', 'AAAI-28 ', 'part of ', 'has been ', 'Jan 20 ', 'paper submission deadline ', 'ann@', 'a.b-'];

it('is not slowed down by any text', () => {
  for (const piece of PIECES) {
    const line = `${piece.repeat(2000 / piece.length)}!`;
    const start = performance.now();
    read(withoutEmails(page({ title: line, heading: line, lines: Array<string>(20).fill(line), headings: [{ at: 0, level: 2, text: line }] })));
    expect(performance.now() - start, JSON.stringify(piece)).toBeLessThan(2000);
  }
}, 60_000);

it('survives structured data that is not what it claims', () => {
  const odd = ['', '{', 'null', '1', '{"@graph":null}', '{"@type":"Event","startDate":{}}', '{"@type":"Event","startDate":"2027-99-99","location":[null]}',
    '{"@type":["Event",5],"startDate":5,"location":{"address":7},"name":[]}', '{"__proto__":{"polluted":1},"@type":"Event"}', '['.repeat(50_000) + ']'.repeat(50_000)];
  for (const source of odd) expect(() => read(page({ jsonLd: [source], lines: ['x'] })), source.slice(0, 40)).not.toThrow();
  expect(({} as Record<string, unknown>).polluted).toBeUndefined();
});

it('drops email addresses before anything else sees the page', () => {
  const p = withoutEmails(page({
    title: 'Hello ann@x.example', lines: ['Dear Ann.Smith+cfp@mail.x.example, paper deadline: October 5, 2026'],
    jsonLd: ['{"organizer":"ann@x.example"}'], headings: [{ at: 0, level: 1, text: 'ann@x.example' }],
  }));
  expect(JSON.stringify(p)).not.toContain('@');
  expect(p.lines[0]).toContain('paper deadline: October 5, 2026');
  expect(withoutEmails(page({ lines: ['EarthVision @ CVPR 2027'] })).lines).toEqual(['EarthVision @ CVPR 2027']);
});
