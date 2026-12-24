import { describe, expect, it } from 'vitest';
import { findDates } from '../dates';

const isos = (s: string) => findDates(s).map((d) => (d.endIso ? [d.iso, d.endIso] : d.iso));

describe('findDates', () => {
  it.each([
    ['January 20, 2027', '2027-01-20'],
    ['Wednesday, Jan 20th, 2027', '2027-01-20'],
    ['JANUARY 20 2027', '2027-01-20'],
    ['20 Jan 2027', '2027-01-20'],
    ['20th of January, 2027', '2027-01-20'],
    ['Sept. 5, 2027', '2027-09-05'],
    ['2027-01-20', '2027-01-20'],
    ['2027/1/5', '2027-01-05'],
    ['20.01.2027', '2027-01-20'],
    ['25/01/2027', '2027-01-25'],
    ['01/25/2027', '2027-01-25'],
    ['05/05/2027', '2027-05-05'],
    ['May 5, 2027', '2027-05-05'],
    ['Round 2 May 20, 2027', '2027-05-20'],
    ['2027-01-20T23:59:59-12:00', '2027-01-20'],
  ])('reads %s', (text, iso) => expect(isos(text)).toEqual([iso]));

  it('refuses a numeric date that could be either order', () =>
    expect(findDates('03/04/2027')).toMatchObject([{ iso: null, ambiguous: true }]));
  it('leaves the year open when the page gives none', () =>
    expect(findDates('Jan 20')).toMatchObject([{ iso: null, monthDay: '01-20' }]));
  it.each([
    ['June 14-18, 2027', '2027-06-14', '2027-06-18'],
    ['14–18 June 2027', '2027-06-14', '2027-06-18'],
    ['31 May – 4 June 2027', '2027-05-31', '2027-06-04'],
    ['May 31 to June 4, 2027', '2027-05-31', '2027-06-04'],
    ['December 30 - January 2, 2027', '2026-12-30', '2027-01-02'],
    ['Dec 30, 2026 – Jan 2, 2027', '2026-12-30', '2027-01-02'],
  ])('reads the range %s', (text, start, end) => expect(isos(text)).toEqual([[start, end]]));
  it('reads several dates in order', () => expect(isos('Jan 20, 2027; 27 Feb 2027')).toEqual(['2027-01-20', '2027-02-27']));
  it('keeps neighbours apart when nothing but a space divides them', () => {
    const days = (s: string) => findDates(s).map((d) => d.monthDay);
    expect(days('Jan 20 Jan 27')).toEqual(['01-20', '01-27']);
    expect(days('20 Jan 27 Jan')).toEqual(['01-20', '01-27']);
  });
  it('lends a written year to a date beside it in the same line', () => {
    expect(isos('Abstract: Jan 20, Paper: Jan 27, 2027')).toEqual(['2027-01-20', '2027-01-27']);
    expect(isos('Jan 20, 2027, extended to Jan 27')).toEqual(['2027-01-20', '2027-01-27']);
  });
  it('does not lend a year across a new year', () =>
    expect(isos('Dec 20, notification Jan 15, 2027')).toEqual([null, '2027-01-15']));
  it.each(['February 30, 2027', '13/13/2027', 'you may 3 times', 'Section 2.1.2027a', 'pages 10-12', 'version 20.1'])(
    'finds nothing in "%s"',
    (text) => expect(findDates(text)).toEqual([]),
  );
  it('reports where each date sits', () => {
    const [d] = findDates('Due Jan 20, 2027!');
    expect([d!.start, d!.end]).toEqual([4, 16]);
  });
});
