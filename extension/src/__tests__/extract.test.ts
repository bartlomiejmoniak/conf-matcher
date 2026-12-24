import { describe, expect, it } from 'vitest';
import taxonomy from '../../../data/taxonomy.json';
import type { Taxonomy } from '../../../src/lib/types';
import { extract, isForAuthors, withYear } from '../extract';
import type { Snapshot } from '../capture';
import { fixture } from './page';

const tax = taxonomy as unknown as Taxonomy;
const page = (lines: string[], extra: Partial<Snapshot> = {}): Snapshot =>
  ({ url: 'https://example.org/', title: '', heading: '', jsonLd: [], lines, ...extra });
const read = (...lines: string[]) => extract(page(lines), tax);
const chain = (...lines: string[]) => read(...lines).deadlines.map((d) => [d.stage, d.date]);
const ld = (...data: unknown[]) => extract(page([], { jsonLd: data.map((d) => (typeof d === 'string' ? d : JSON.stringify(d))) }), tax);

describe('stages', () => {
  it.each([
    ['Abstract submission deadline: Jan 20, 2027', 'Abstract'],
    ['Paper submission: Jan 20, 2027', 'Paper'],
    ['Submission deadline: Jan 20, 2027', 'Paper'],
    ['Supplementary material submission: Jan 20, 2027', 'Supplementary'],
    ['Paper notification: Jan 20, 2027', 'Notification'],
    ['Final decisions to authors: Jan 20, 2027', 'Notification'],
    ['Camera-ready paper deadline: Jan 20, 2027', 'Camera-ready'],
    ['Final papers due | Jan 20, 2027', 'Camera-ready'],
  ])('%s is %s', (line, stage) => expect(chain(line)).toEqual([[stage, '2027-01-20']]));

  it('gives each date on one line its own label', () =>
    expect(chain('Abstract: Jan 20, Paper: Jan 27, 2027')).toEqual([['Abstract', '2027-01-20'], ['Paper', '2027-01-27']]));
  it('reads dates written before their labels', () =>
    expect(chain('Jan 20, 2027: Abstract; Jan 27, 2027: Paper')).toEqual([['Abstract', '2027-01-20'], ['Paper', '2027-01-27']]));
  it('takes the label from the line above', () =>
    expect(chain('Abstract', 'Jan 20, 2027', 'Paper submission', 'Jan 27, 2027')).toEqual([['Abstract', '2027-01-20'], ['Paper', '2027-01-27']]));
  it('takes the label from the line below when the page lists dates first', () =>
    expect(chain('Important dates', 'Jan 20, 2027', 'Abstract', 'Jan 27, 2027', 'Paper submission')).toEqual([['Abstract', '2027-01-20'], ['Paper', '2027-01-27']]));
  it.each([
    ['Workshop proposals due', 'Workshop proposals'],
    ['Workshop paper submission', 'Workshop submission'],
    ['Workshop paper notification', 'Workshop notification'],
    ['Tutorial submission deadline', 'Tutorial submission'],
    ['Demo camera-ready', 'Demo camera-ready'],
    ['Doctoral consortium applications due', 'Doctoral consortium deadline'],
    ['Travel grant deadline', 'Travel grant deadline'],
    ['Early registration', 'Early registration'],
    ['Author registration deadline', 'Author registration'],
    ['Registration deadline', 'Registration'],
    ['Rebuttal due', 'Rebuttal closes'],
    ['Reviews released to authors', 'Reviews released'],
    ['Early-reject notification', 'Early-reject notification'],
    ['Deadline', 'Deadline'],
    ['Papers', 'Paper'],
  ])('names "%s" as %s', (label, stage) => expect(chain(`${label}: Jan 20, 2027`)).toEqual([[stage, '2027-01-20']]));
  it('takes a rebuttal period to close on its last day', () =>
    expect(chain('Rebuttal period: Jan 5-12, 2027')).toEqual([['Rebuttal closes', '2027-01-12']]));
  it.each([
    ['Submission site opens: Jan 20, 2027', 'Marks an opening, not a deadline'],
    ['Workshops: Jan 20, 2027', 'Does not say what is due'],
  ])('sets aside "%s"', (line, reason) => expect(read(line)).toMatchObject({ deadlines: [], unused: [{ reason }] }));
  it('finds a date beside the bare word "deadline", wherever it stands', () => {
    for (const lines of [['The deadline is Jan 20, 2027'], ['Deadline', 'Jan 20, 2027'], ['Deadline | Jan 20, 2027'], ['Jan 20, 2027 (deadline)']]) {
      expect(chain(...lines)).toEqual([['Deadline', '2027-01-20']]);
    }
  });
  it('drops a bare "deadline" that repeats a named one', () =>
    expect(chain('Paper submission: Jan 20, 2027', 'Deadline: Jan 20, 2027')).toEqual([['Paper', '2027-01-20']]));
  it('knows which deadlines are for authors of main-track papers', () =>
    expect(['Paper', 'Rebuttal closes', 'Author registration', 'Workshop submission', 'Early registration'].map(isForAuthors)).toEqual([true, true, true, false, false]));

  it('does not read a sentence that only mentions a paper', () =>
    expect(chain('The best paper of the previous edition was presented to a large audience in Oslo on Jan 20, 2026.')).toEqual([]));
  it('lists the same date once', () => expect(chain('Paper: Jan 27, 2027', 'Paper submission: Jan 27, 2027')).toHaveLength(1));
  it('keeps conflicting dates so the reader can choose', () => expect(chain('Paper: Jan 27, 2027', 'Paper: Feb 1, 2027')).toHaveLength(2));
});

describe('tables with the stages across the top', () => {
  it('reads each column under its own heading', () =>
    expect(chain('Track | Abstract | Paper | Notification', 'Main | Jan 20, 2027 | Jan 27, 2027 | Apr 2, 2027')).toEqual([
      ['Abstract', '2027-01-20'], ['Paper', '2027-01-27'], ['Notification', '2027-04-02'],
    ]));
  it('combines the row and the column', () =>
    expect(chain('Track | Submission deadline | Notification', 'Research papers | Jan 27, 2027 | Apr 2, 2027', 'Workshops | Feb 10, 2027 | Mar 2, 2027')).toEqual([
      ['Paper', '2027-01-27'], ['Notification', '2027-04-02'], ['Workshop submission', '2027-02-10'], ['Workshop notification', '2027-03-02'],
    ]));
  it('uses the row label when the heading only says "Deadline"', () =>
    expect(chain('Item | Deadline', 'Abstract | Jan 20, 2027', 'Full paper | Jan 27, 2027')).toEqual([['Abstract', '2027-01-20'], ['Paper', '2027-01-27']]));
  it('keeps an extension inside its cell', () =>
    expect(read('Abstract | Paper', 'Jan 13, 2027 | \uE000Jan 20, 2027\uE001 Jan 27, 2027').deadlines).toMatchObject([
      { stage: 'Abstract', date: '2027-01-13', extendedFrom: null }, { stage: 'Paper', date: '2027-01-27', extendedFrom: '2027-01-20' },
    ]));
  it('quotes the heading with the row', () =>
    expect(read('Track | Paper', 'Main | Jan 27, 2027').deadlines[0]!.excerpt).toBe('Paper: Main | Jan 27, 2027'));
});

describe('extended deadlines', () => {
  const only = (...l: string[]) => read(...l).deadlines[0];
  const from20to27 = { stage: 'Paper', date: '2027-01-27', extendedFrom: '2027-01-20', extended: true };
  it.each([
    'Paper: \uE000Jan 20, 2027\uE001 Jan 27, 2027',
    'Paper: \uE000Jan 20\uE001 Jan 27, 2027',
    'Paper: \uE000Jan 20, 2027\uE001Jan 27, 2027',
    'Paper: Jan 27, 2027 \uE000Jan 20, 2027\uE001',
    'Paper submission: Jan 20, 2027 (extended to Jan 27, 2027)',
    'Paper submission extended from Jan 20 to Jan 27, 2027',
  ])('%s', (line) => expect(only(line)).toMatchObject(from20to27));
  it('knows a deadline is extended when the original is not given', () =>
    expect(only('Extended paper deadline: Jan 27, 2027')).toMatchObject({ date: '2027-01-27', extendedFrom: null, extended: true }));
  it('does not spread "extended" to the neighbour', () =>
    expect(read('Abstract: Jan 20, 2027 (extended), Paper: Jan 27, 2027').deadlines.map((d) => d.extended)).toEqual([true, false]));
  it('does not use a date that is only crossed out', () => {
    const x = read('Paper: \uE000Jan 20, 2027\uE001 TBA');
    expect(x.deadlines).toEqual([]);
    expect(x.unused).toMatchObject([{ reason: 'Crossed out, with no new date beside it' }]);
  });
});

describe('what is never guessed', () => {
  it('leaves a missing year to the reader', () => {
    const [d] = read('Camera-ready: March 1').deadlines;
    expect(d).toMatchObject({ date: null, monthDay: '03-01' });
    expect(withYear(d!, 2027)).toMatchObject({ date: '2027-03-01' });
  });
  it('fills both ends of an extension with the year the reader gives', () => {
    const [d] = read('Paper: \uE000Jan 20\uE001 Jan 27').deadlines;
    expect(withYear(d!, 2027)).toMatchObject({ date: '2027-01-27', extendedFrom: '2027-01-20' });
  });
  it('refuses a year that makes no such date', () =>
    expect(withYear(read('Paper: February 29').deadlines[0]!, 2027).date).toBeNull());
  it('sets aside an ambiguous date', () =>
    expect(read('Paper: 03/04/2027')).toMatchObject({ deadlines: [], unused: [{ reason: 'Day and month could be either way round' }] }));
  it('uses the last day of a submission window and says so', () =>
    expect(read('Paper submission: Jan 1 – 20, 2027').deadlines[0]).toMatchObject({ date: '2027-01-20', note: 'The page gives a period; this is its last day.' }));
});

describe('timezones', () => {
  const zone = (...l: string[]) => { const d = read(...l).deadlines[0]!; return [d.timezone, d.statedZone]; };
  it.each([
    ['Paper: Jan 20, 2027, 23:59 AoE', 'AoE', null],
    ['Paper: Jan 20, 2027 (Anywhere on Earth)', 'AoE', null],
    ['Paper: Jan 20, 2027 23:59 UTC-12', 'AoE', null],
    ['Paper: Jan 20, 2027 23:59 UTC−12:00', 'AoE', null],
    ['Paper: Jan 20, 2027 23:59 UTC', 'UTC', null],
    ['Paper: Jan 20, 2027 23:59 GMT', 'UTC', null],
    ['Paper: Jan 20, 2027 23:59 HST', 'HST', null],
    ['Paper: Jan 20, 2027 23:59 CET', 'see CFP', 'CET'],
    ['Paper: Jan 20, 2027 23:59 UTC+1', 'see CFP', 'UTC+1'],
    ['Paper: Jan 20, 2027 23:59 UTC+5:30', 'see CFP', 'UTC+5:30'],
    ['Paper: Jan 20, 2027', 'see CFP', null],
  ])('%s', (line, tz, stated) => expect(zone(line)).toEqual([tz, stated]));
  it('applies a page-wide statement, wherever it stands', () =>
    expect(zone('Paper: Jan 20, 2027', 'All deadlines are 11:59 PM AoE.')[0]).toBe('AoE'));
  it('prefers the line over the page', () =>
    expect(zone('All deadlines are AoE.', 'Paper: Jan 20, 2027 UTC')[0]).toBe('UTC'));
  it('ignores page-wide statements that disagree', () =>
    expect(zone('All deadlines are AoE.', 'All times are UTC.', 'Paper: Jan 20, 2027')[0]).toBe('see CFP'));
  it('warns about an hour that is not the end of the day', () => {
    expect(read('Paper: Jan 20, 2027, 12:00 UTC').deadlines[0]!.note).toBe('The page says 12:00. Confgraph records whole days.');
    expect(read('Paper: Jan 20, 2027, 11:59 PM UTC').deadlines[0]!.note).toBeNull();
  });
});

describe('structured data', () => {
  const event = { '@type': 'Event', name: 'X 2027', startDate: '2027-05-03T09:00:00+02:00', endDate: '2027-05-07' };
  it('reads an event inside @graph, next to broken data', () =>
    expect(ld('{ not json', { '@graph': [{ '@type': 'WebSite' }, event] }).event).toMatchObject({ start: '2027-05-03', end: '2027-05-07', method: 'structured data' }));
  it('reads place and format', () =>
    expect(fixtureRead()).toMatchObject({ city: { value: 'Testville' }, country: { value: 'Norway' }, format: { value: 'hybrid' } }));
  it('does not make up a missing end date', () => {
    const x = ld({ ...event, endDate: undefined });
    expect(x.event).toBeNull();
    expect(x.unused[0]!.reason).toMatch(/end date/);
  });
  it('ignores impossible, reversed and non-text values', () => {
    expect(ld({ ...event, startDate: '2027-13-40' }).event).toBeNull();
    expect(ld({ ...event, endDate: '2027-05-01' }).event).toBeNull();
    expect(ld({ ...event, startDate: 5, location: 'Oslo' }).city).toBeNull();
    expect(ld([null, 7, 'x']).event).toBeNull();
  });
  const fixtureRead = () => extract(fixture('table-extended'), tax);
});

describe('event dates in text', () => {
  it('reads a date range near the top of the page', () =>
    expect(extract(fixture('list-prose'), tax).event).toMatchObject({ start: '2027-06-14', end: '2027-06-17', method: 'date rule' }));
  it('is not fooled by a submission window', () => expect(read('Paper submission: Jan 10 – 20, 2027').event).toBeNull());
});

describe('whole pages', () => {
  it('reads the table page', () => {
    const x = extract(fixture('table-extended'), tax);
    expect(x.deadlines.map((d) => [d.stage, d.date, d.extendedFrom, d.timezone])).toEqual([
      ['Abstract', '2026-09-20', null, 'AoE'],
      ['Paper', '2026-10-02', '2026-09-25', 'AoE'],
      ['Workshop proposals', '2026-10-10', null, 'AoE'],
      ['Notification', '2027-01-22', null, 'AoE'],
      ['Camera-ready', null, null, 'AoE'],
    ]);
    expect(x.deadlines[1]!.excerpt).toBe('Paper submission | September 25, 2026 October 2, 2026');
  });
  it('reads the list page', () => {
    const x = extract(fixture('list-prose'), tax);
    expect(x.deadlines.map((d) => [d.stage, d.date, d.extendedFrom, d.statedZone])).toEqual([
      ['Paper', '2027-01-24', '2027-01-10', 'CET'],
      ['Notification', '2027-03-20', null, null],
      ['Early registration', '2027-05-01', null, null],
    ]);
  });
  it('reads definitions and cards', () =>
    expect(extract(fixture('definition-cards'), tax).deadlines.map((d) => [d.stage, d.date])).toEqual([
      ['Abstract', '2028-01-20'], ['Paper', '2028-01-27'], ['Notification', '2028-04-02'], ['Camera-ready', '2028-05-05'], ['Deadline', '2028-02-09'],
    ]));
});
