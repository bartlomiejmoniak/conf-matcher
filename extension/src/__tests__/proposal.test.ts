import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Ajv from 'ajv';
import { describe, expect, it } from 'vitest';
import seriesDoc from '../../../data/series.json';
import taxonomy from '../../../data/taxonomy.json';
import schema from '../../../data/venue.schema.json';
import venuesDoc from '../../../data/venues.json';
// @ts-expect-error plain JavaScript check
import { checkSeries } from '../../../scripts/checks/series.mjs';
import type { Series, Taxonomy, Venue } from '../../../src/lib/types';
import { extract } from '../extract';
import { blankVenue, buildProposal, cleanUrl, confidenceRow, coversAll, fileName, newSeries, type Proposal } from '../proposal';
import { rowsFor } from '../rows';

const REPO = resolve(import.meta.dirname, '../../..');
const tax = taxonomy as unknown as Taxonomy;
const venues = venuesDoc.venues as unknown as Venue[];
const series = seriesDoc.series as Series[];
const now = new Date('2026-12-24T10:30:00Z');
const URL_ = 'https://example.org/cfp';

const page = (...lines: string[]) => extract({ url: URL_, title: '', heading: '', jsonLd: [], lines }, tax);
const venue = (more: Partial<Venue> = {}): Venue => ({
  ...structuredClone(venues.find((v) => v.id === 'iclr-2027')!),
  deadlines: [
    { stage: 'Abstract', date: '2026-09-20', timezone: 'AoE' },
    { stage: 'Paper', date: '2026-09-25', timezone: 'AoE' },
  ],
  source: { verifiedOn: '2026-08-01', urls: ['https://iclr.cc/'], confidence: 'confirmed' },
  ...more,
});
const build = (v: Venue, lines: string[], tick: (id: string) => boolean = () => true): Proposal => {
  const { rows } = rowsFor(page(...lines), v, URL_, tax);
  return buildProposal({ base: v, rows, ticked: new Set(rows.map((r) => r.id).filter(tick)), url: URL_, now, dataUpdated: '2026-12-01', isNew: false });
};
/** Puts the record into a copy of data/ and runs the repo's own check on it. */
const validate = (p: Proposal): string => {
  const dir = mkdtempSync(join(tmpdir(), 'cg-'));
  cpSync(join(REPO, 'data'), join(dir, 'data'), { recursive: true });
  const file = join(dir, 'data/venues.json');
  const doc = JSON.parse(readFileSync(file, 'utf8')) as { venues: Venue[] };
  doc.venues = doc.venues.map((v) => (v.id === p.venueId ? (p.record as Venue) : v));
  writeFileSync(file, JSON.stringify(doc));
  return execFileSync('node', [join(REPO, 'scripts/validate.mjs')], { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
};

describe('an update', () => {
  const lines = ['Abstract: Sep 20, 2026 AoE', 'Paper: Oct 2, 2026 AoE', 'Notification: Jan 22, 2027 AoE'];
  it('passes the repository check, with the original date intact', () => {
    const p = build(venue(), lines);
    expect(validate(p)).toMatch(/ 0 error\(s\)/);
    expect((p.record as Venue).deadlines[1]).toMatchObject({ date: '2026-09-25', extendedTo: '2026-10-02' });
  });
  it('lists each change with its evidence', () => {
    const p = build(venue(), lines);
    expect(p).toMatchObject({ format: 'confgraph-proposal', version: 1, kind: 'update', venueId: 'iclr-2027', base: { verifiedOn: '2026-08-01', dataUpdated: '2026-12-01' }, source: { url: URL_, retrievedAt: '2026-12-24T10:30:00.000Z' } });
    expect(p.changes).toEqual([
      { target: 'deadline Paper', from: '25 Sep 2026', to: '25 Sep 2026, extended to 2 Oct 2026', excerpt: 'Paper: Oct 2, 2026 AoE', method: 'date rule' },
      { target: 'deadline Notification', from: null, to: '22 Jan 2027 (AoE)', excerpt: 'Notification: Jan 22, 2027 AoE', method: 'date rule' },
    ]);
  });
  it('keeps other deadlines out of the record but in the export', () => {
    const p = build(venue(), [...lines, 'Workshop proposals: Oct 10, 2026 AoE']);
    expect(p.otherDeadlines).toEqual([{ stage: 'Workshop proposals', date: '2026-10-10', extendedTo: null, extensionNote: null, timezone: 'AoE' }]);
    expect(p.changes.at(-1)!.target).toBe('other deadline Workshop proposals');
    expect((p.record as Venue).deadlines.map((d) => d.stage)).not.toContain('Workshop proposals');
    expect(validate(p)).toMatch(/ 0 error\(s\)/);
  });
  it('contains only what was ticked', () => {
    const p = build(venue(), lines, () => false);
    expect(p.changes).toEqual([]);
    expect((p.record as Venue).deadlines).toEqual(venue().deadlines);
  });
  it('adds the page as a source, once', () => {
    expect(build(venue(), lines).record.source.urls).toEqual(['https://iclr.cc/', URL_]);
    expect(build(venue({ source: { verifiedOn: '2026-08-01', urls: [URL_] } }), lines).record.source.urls).toEqual([URL_]);
  });
  it('moves the check date only when every recorded deadline was seen and settled', () => {
    const date = (l: string[], tick?: (id: string) => boolean) => build(venue(), l, tick).record.source.verifiedOn;
    expect(date(lines)).toBe('2026-12-24');
    expect(date(lines.slice(1))).toBe('2026-08-01');
    expect(date(lines, (id) => id !== 'd1')).toBe('2026-08-01');
  });
  it('does not move the check date past an unticked conflicting date', () => {
    const both = ['Abstract: Sep 20, 2026 AoE', 'Paper: Sep 25, 2026 AoE', 'Paper deadline extended to Oct 2, 2026'];
    expect(build(venue(), both, () => false).record.source.verifiedOn).toBe('2026-08-01');
    expect(build(venue(), both).record.source.verifiedOn).toBe('2026-12-24');
  });
  it('does not call an extension checked when the page shows only the original', () => {
    const v = venue({ deadlines: [{ stage: 'Paper', date: '2026-09-25', extendedTo: '2026-10-02', timezone: 'AoE' }] });
    expect(build(v, ['Paper: Sep 25, 2026 AoE']).record.source.verifiedOn).toBe('2026-08-01');
  });
  it('leaves the bundled record alone', () => {
    const v = venue();
    const copy = structuredClone(v);
    build(v, lines);
    expect(v).toEqual(copy);
  });
});

describe('confidence', () => {
  const lines = ['Abstract: Sep 20, 2026 AoE', 'Paper: Sep 25, 2026 AoE'];
  const own = 'https://iclr.cc/Conferences/2027/Dates';
  const provisional = () => venue({ source: { verifiedOn: '2026-08-01', urls: ['https://iclr.cc/'], confidence: 'provisional' } });
  const withConfidence = (l: string[]) => {
    const v = provisional();
    const rows = [...rowsFor(page(...l), v, own, tax).rows, confidenceRow(v, own)!];
    return buildProposal({ base: v, rows, ticked: new Set(['confidence']), url: own, now, dataUpdated: '', isNew: false }).record.source.confidence;
  };
  it('is offered only for an unconfirmed record on its own site', () => {
    expect(confidenceRow(provisional(), own)).toMatchObject({ from: 'provisional', to: 'confirmed' });
    expect(confidenceRow(provisional(), 'https://elsewhere.example/')).toBeNull();
    expect(confidenceRow(venue(), own)).toBeNull();
    expect(confidenceRow(provisional(), 'https://iclr.cc/Conferences/2019')).toBeNull();
  });
  it('is ignored while a recorded deadline has not been seen', () => {
    expect(withConfidence(lines)).toBe('confirmed');
    expect(withConfidence(lines.slice(1))).toBe('provisional');
  });
  it('is never covered by a record without deadlines', () => expect(coversAll(venue({ deadlines: [] }), [], new Set())).toBe(false));
});

describe('a new record', () => {
  const iclr = series.find((s) => s.id === 'iclr')!;
  const make = (s: Series, isNewSeries = false) => {
    const base = blankVenue(s, 2031, URL_, now);
    const { rows } = rowsFor(page('Paper: Sep 25, 2030 AoE'), base, URL_, tax);
    return buildProposal({ base, rows, ticked: new Set(rows.map((r) => r.id)), url: URL_, now, dataUpdated: '2026-12-01', isNew: true, series: isNewSeries ? s : undefined });
  };
  it('is an edition of its series, for the pending file', () => {
    const p = make(iclr);
    expect(p.kind).toBe('new');
    expect(p.record).toMatchObject({ id: 'iclr-2031', seriesId: 'iclr', name: 'ICLR 2031', fullName: iclr.fullName, deadlines: [{ stage: 'Paper', date: '2030-09-25' }], source: { verifiedOn: '2026-12-24', urls: [URL_] } });
    expect(p.series).toBeUndefined();
  });
  it('says what is missing, and breaks the schema only there', () => {
    const p = make(iclr);
    const reasons = (p.record as { _quarantine: string[] })._quarantine;
    expect(reasons.join(' ')).toMatch(/topics.*city.*country.*format/s);
    const { _quarantine, ...record } = p.record as Venue & { _quarantine: string[] };
    const check = new Ajv({ allErrors: true, strict: false }).compile(schema);
    check({ version: 1, venues: [record] });
    expect(check.errors?.map((e) => `${e.instancePath} ${e.keyword}`)).toEqual(['/venues/0/location required', '/venues/0/topics minItems']);
  });
  it('carries the series line of a new conference', () => {
    const made = newSeries({ name: 'EST', fullName: 'Example Symposium on Testing', distinguisher: '' }, series);
    expect(made).toEqual({ series: { id: 'est', name: 'EST', fullName: 'Example Symposium on Testing' }, problem: null });
    expect(make(made.series!, true).series).toEqual(made.series);
  });
  it('needs a full name, and a distinguisher when the short name is taken', () => {
    expect(newSeries({ name: 'EST', fullName: ' ', distinguisher: '' }, series).problem).toMatch(/full name/i);
    expect(newSeries({ name: 'EST', fullName: 'est', distinguisher: '' }, series).problem).toMatch(/full name/i);
    expect(newSeries({ name: 'iclr', fullName: 'Another One', distinguisher: '' }, series).problem).toMatch(/ICLR/);
    expect(newSeries({ name: 'iclr', fullName: 'Another One', distinguisher: 'law' }, series).series).toMatchObject({ id: 'iclr-law', distinguisher: 'law' });
    expect(newSeries({ name: '会議', fullName: 'Another One', distinguisher: '' }, series).problem).toMatch(/letters/);
  });
  it('says that the conference sharing the name needs a distinguisher too, and then validates', () => {
    const made = newSeries({ name: 'CAV', fullName: 'Conference on Autonomous Vehicles', distinguisher: 'vehicles' }, series);
    const p = make(made.series!, true);
    expect((p.record as { _quarantine: string[] })._quarantine.join(' ')).toMatch(/"cav".*distinguisher/);
    const told = series.map((s) => (s.id === 'cav' ? { ...s, distinguisher: 'verification' } : s));
    expect(checkSeries([...told, p.series!], [])).toEqual([]);
  });
  it('refuses a full name that is already in the index', () =>
    expect(newSeries({ name: 'XX', fullName: iclr.fullName.toUpperCase(), distinguisher: '' }, series).problem).toMatch(/already/));
});

describe('cleanUrl', () => {
  it.each([
    ['https://a.org/cfp#dates', 'https://a.org/cfp'],
    ['https://me:secret@a.org/cfp', 'https://a.org/cfp'],
    ['https://a.org/cfp?id=5&utm_source=x&fbclid=y', 'https://a.org/cfp?id=5'],
    ['https://a.org/cfp?PHPSESSID=1&sid=2&access_token=3&authKey=4&email=a@b.c&page=dates', 'https://a.org/cfp?page=dates'],
    ['https://a.org/cfp;jsessionid=ABC123?id=1', 'https://a.org/cfp?id=1'],
    ['https://a.org/(S(lit3py55))/cfp.aspx', 'https://a.org/cfp.aspx'],
    ['https://a.org/cfp?mkt_tok=1&_hsenc=2&vero_id=jane%40uni.edu&u=jane%40uni.edu&uid=3&code=4&jwt=5&X-Amz-Credential=6&CFID=7&year=2027', 'https://a.org/cfp?year=2027'],
    ['https://a.org/cfp?id=jane%40uni.edu', 'https://a.org/cfp'],
    ['https://a.org/cfp?id=eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9', 'https://a.org/cfp'],
  ])('%s → %s', (from, to) => expect(cleanUrl(from)).toBe(to));
});

it('names the file after the record', () => expect(fileName(build(venue(), []))).toBe('confgraph-iclr-2027-2026-12-24.json'));
