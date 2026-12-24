import { describe, expect, it } from 'vitest';
import { applyRows, changedKeys, changesFor, combine, EMPTY_DATA, NOTE_LIMIT, type Answer, type UserData } from '../userData';
import type { Submission } from '../work';

const sub = (id: string, paperId: string, over: Partial<Submission> = {}): Submission => ({
  id, paperId, venueId: 'a-2026', stage: 'Drafting', outcome: 'Pending', note: '', createdAt: null, ...over,
});
const blank = EMPTY_DATA.paper;
const data = (over: Partial<UserData> = {}): UserData => ({ ...EMPTY_DATA, ...over });
const base = data({
  follows: [{ kind: 'series', targetId: 'iclr' }],
  work: { papers: [{ id: 'p', title: 'Graph' }], submissions: [sub('s', 'p')] },
});
const answer = (over: Partial<Answer> = {}): Answer => ({ full: false, cursor: '1', follows: [], papers: [], submissions: [], paper_profile: null, ...over });
const row = (id: string, paper_id: string, over = {}) => ({
  id, paper_id, venue_id: 'a-2026', stage: 'Drafting', outcome: 'Pending', note: '', created_at: null, deleted: false, ...over,
});

describe('what changed', () => {
  it('names each changed, added and removed row, and nothing else', () => {
    expect(changedKeys(base, base)).toEqual([]);
    expect(changedKeys(base, structuredClone(base))).toEqual([]);
    const after = data({
      follows: [{ kind: 'edition', targetId: 'iclr' }],
      work: { papers: [{ id: 'p', title: 'Graphs' }], submissions: [sub('s', 'p'), sub('t', 'p')] },
      paper: { ...blank, topics: ['robotics'] },
    });
    expect(changedKeys(base, after).sort()).toEqual(['follow:edition:iclr', 'follow:series:iclr', 'paper:p', 'profile', 'submission:t']);
  });

  it('sends the row as it is now, or its deletion', () => {
    expect(changesFor(base, ['follow:series:iclr', 'follow:edition:x-2026', 'paper:p', 'paper:gone', 'submission:s', 'profile'])).toEqual({
      follows: [{ kind: 'series', target_id: 'iclr' }, { kind: 'edition', target_id: 'x-2026', deleted: true }],
      papers: [{ id: 'p', title: 'Graph' }, { id: 'gone', deleted: true }],
      submissions: [{ id: 's', paper_id: 'p', venue_id: 'a-2026', stage: 'Drafting', outcome: 'Pending', note: '', created_at: null }],
      paper_profile: blank,
    });
  });

  it('sends nothing the database would refuse', () => {
    const odd = data({ work: { papers: [{ id: 'p', title: 'a\u0000b\ud83d' }], submissions: [sub('s', 'p', { createdAt: 'yesterday' })] } });
    const sent = changesFor(odd, ['paper:p', 'submission:s']);
    expect(sent.papers).toEqual([{ id: 'p', title: 'ab\ufffd' }]);
    expect(sent.submissions![0]).toMatchObject({ created_at: null });
  });
});

describe('applying what the server says', () => {
  it('takes changed, new and deleted rows', () => {
    const next = applyRows(base, answer({
      follows: [{ kind: 'series', target_id: 'iclr', deleted: true }, { kind: 'edition', target_id: 'x-2026', deleted: false }],
      papers: [{ id: 'p', title: 'Renamed', deleted: false }],
      submissions: [row('s', 'p', { deleted: true }), row('t', 'p', { note: 'n' })],
      paper_profile: { topics: ['robotics'], tiers: [], readyBy: '' },
    }), new Set());
    expect(next.follows).toEqual([{ kind: 'edition', targetId: 'x-2026' }]);
    expect(next.work).toEqual({ papers: [{ id: 'p', title: 'Renamed' }], submissions: [sub('t', 'p', { note: 'n' })] });
    expect(next.paper.topics).toEqual(['robotics']);
  });

  it('keeps the local version of rows still waiting to be sent', () => {
    const next = applyRows(base, answer({
      papers: [{ id: 'p', title: 'Theirs', deleted: false }],
      submissions: [row('s', 'p', { note: 'theirs' })],
      follows: [{ kind: 'edition', target_id: 'removed-here', deleted: false }],
    }), new Set(['paper:p', 'follow:edition:removed-here']));
    expect(next.work.papers[0]!.title).toBe('Graph');
    expect(next.work.submissions[0]!.note).toBe('theirs');
    expect(next.follows).toEqual(base.follows);
  });

  it('drops rows a full answer does not list, except those waiting', () => {
    const local = data({ follows: [{ kind: 'series', targetId: 'old' }, { kind: 'series', targetId: 'new' }] });
    expect(applyRows(local, answer({ full: true }), new Set(['follow:series:new'])).follows).toEqual([{ kind: 'series', targetId: 'new' }]);
  });

  it('does not let a blank title replace a real one', () => {
    expect(applyRows(base, answer({ papers: [{ id: 'p', title: '' }] }), new Set()).work.papers[0]!.title).toBe('Graph');
  });

  it('keeps the rest of a note the account could only hold part of', () => {
    const long = 'x'.repeat(NOTE_LIMIT + 5);
    const local = data({ work: { ...base.work, submissions: [sub('s', 'p', { note: long })] } });
    const told = (note: string) => applyRows(local, answer({ submissions: [row('s', 'p', { note })] }), new Set()).work.submissions[0]!.note;
    expect(told(long.slice(0, NOTE_LIMIT))).toBe(long);
    expect(told('shorter now')).toBe('shorter now');
  });

  it('never shows a submission without its paper', () => {
    expect(applyRows(EMPTY_DATA, answer({ submissions: [row('s', 'p')] }), new Set()).work.papers).toEqual([{ id: 'p', title: '' }]);
  });
});

describe('first sign-in with data on the device', () => {
  const account = data({
    follows: [{ kind: 'series', targetId: 'iclr' }],
    work: { papers: [{ id: 'A', title: 'Graph nets' }], submissions: [sub('a1', 'A'), sub('a2', 'A', { venueId: 'b-2026', note: 'x' })] },
  });

  it('keeps both sides, joining papers with one title under the account', () => {
    const local = data({
      follows: [{ kind: 'series', targetId: 'iclr' }, { kind: 'edition', targetId: 'c-2026' }],
      work: {
        papers: [{ id: 'L', title: ' graph NETS ' }, { id: 'M', title: 'Other' }, { id: 'N', title: '' }],
        submissions: [sub('l1', 'L'), sub('l2', 'L', { venueId: 'b-2026', note: 'mine' }), sub('m', 'M'), sub('n', 'N')],
      },
    });
    const { data: both } = combine(local, account);
    expect(both.follows.map((f) => f.targetId)).toEqual(['iclr', 'c-2026']);
    expect(both.work.papers.map((p) => p.id)).toEqual(['A', 'M', 'N']);
    // l1 repeats a1 exactly; l2 differs from a2 in its note, so both stay.
    expect(both.work.submissions.map((s) => [s.id, s.paperId])).toEqual([['a1', 'A'], ['a2', 'A'], ['l2', 'A'], ['m', 'M'], ['n', 'N']]);
  });

  it("keeps the account's paper profile and sets the device's aside", () => {
    const [mine, theirs] = [{ ...blank, topics: ['a'] }, { ...blank, topics: ['b'] }];
    expect(combine(data({ paper: mine }), data({ paper: theirs }))).toMatchObject({ data: { paper: theirs }, deviceProfile: mine });
    expect(combine(data({ paper: mine }), data())).toMatchObject({ data: { paper: mine }, deviceProfile: null });
    expect(combine(data(), data({ paper: theirs }))).toMatchObject({ data: { paper: theirs }, deviceProfile: null });
  });
});
