import { describe, expect, it } from 'vitest';
import type { PaperStore } from '../papers';
import {
  addSubmission, asWork, mergeSameTitle, paperHistory, removeSubmission, renamePaper, submissionsAt, updateSubmission,
  type Submission, type Work,
} from '../work';
import type { Taxonomy } from '../types';

const taxonomy = {
  paperStages: ['Drafting', 'Submitted', 'Under review'],
  paperOutcomes: ['Pending', 'Accepted', 'Rejected'],
} as Taxonomy;

const sub = (id: string, paperId: string, over: Partial<Submission> = {}): Submission => ({
  id, paperId, venueId: 'a-2026', stage: 'Drafting', outcome: 'Pending', note: '', createdAt: null, ...over,
});

const work: Work = {
  papers: [{ id: 'p', title: 'Graph nets' }, { id: 'q', title: 'Zebra' }],
  submissions: [sub('1', 'p'), sub('2', 'p', { venueId: 'b-2026' }), sub('3', 'q')],
};

describe('reading stored work', () => {
  const old = (id: string, paperId: string, title: string) => ({ id, paperId, title, stage: 'Submitted', outcome: 'Rejected', note: 'n' });
  const legacy: PaperStore = { 'a-2026': [old('1', 'p', 'X')], 'b-2026': [old('2', 'p', 'X')] };

  it('converts the older store once, keeping its ids', () => {
    const converted = asWork(undefined, legacy);
    expect(converted.papers).toEqual([{ id: 'p', title: 'X' }]);
    expect(converted.submissions).toEqual([
      sub('1', 'p', { stage: 'Submitted', outcome: 'Rejected', note: 'n' }),
      sub('2', 'p', { venueId: 'b-2026', stage: 'Submitted', outcome: 'Rejected', note: 'n' }),
    ]);
    expect(asWork(converted, legacy)).toEqual(converted);
  });

  it('does not bring back papers that were all removed', () => {
    expect(asWork({ papers: [], submissions: [] }, legacy)).toEqual({ papers: [], submissions: [] });
  });

  it('survives anything else', () => {
    for (const junk of [null, 'x', [], { papers: null }, { papers: [null], submissions: [4, {}] }]) {
      expect(asWork(junk, {})).toEqual({ papers: [], submissions: [] });
    }
  });

  it('keeps a submission whose paper is missing', () => {
    expect(asWork({ papers: [], submissions: [sub('1', 'lost')] }, {}).papers).toEqual([{ id: 'lost', title: '' }]);
  });
});

describe('edits', () => {
  it('starts a new paper, or sends an existing one to another venue', () => {
    const fresh = addSubmission(work, 'c-2026', taxonomy);
    expect(fresh.papers).toHaveLength(3);
    expect(fresh.submissions.at(-1)).toMatchObject({ venueId: 'c-2026', stage: 'Drafting', outcome: 'Pending', note: '' });
    expect(fresh.submissions.at(-1)!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const resent = addSubmission(work, 'c-2026', taxonomy, 'p');
    expect(resent.papers).toBe(work.papers);
    expect(resent.submissions.at(-1)!.paperId).toBe('p');
  });

  it('changes one submission, and a title in one place', () => {
    expect(updateSubmission(work, '2', { outcome: 'Rejected' }).submissions.map((s) => s.outcome)).toEqual(['Pending', 'Rejected', 'Pending']);
    const renamed = renamePaper(work, 'p', 'New');
    expect(renamed.papers.map((p) => p.title)).toEqual(['New', 'Zebra']);
    expect(renamed.submissions).toBe(work.submissions);
  });

  it('removes a paper with its last submission, not before', () => {
    const one = removeSubmission(work, '1');
    expect(one.papers.map((p) => p.id)).toEqual(['p', 'q']);
    expect(removeSubmission(one, '2').papers.map((p) => p.id)).toEqual(['q']);
  });

  it('merges a finished title into the earlier paper that has it', () => {
    const merged = mergeSameTitle(renamePaper(work, 'q', ' graph NETS '), 'q');
    expect(merged.papers).toEqual([{ id: 'p', title: 'Graph nets' }]);
    expect(merged.submissions.every((s) => s.paperId === 'p')).toBe(true);
    // Editing the earlier paper merges the same way round.
    expect(mergeSameTitle(renamePaper(work, 'p', 'zebra'), 'p').papers).toEqual([{ id: 'p', title: 'zebra' }]);
  });

  it('leaves untitled and unmatched papers alone', () => {
    expect(mergeSameTitle(work, 'p')).toBe(work);
    const blank = addSubmission(addSubmission(work, 'a-2026', taxonomy), 'a-2026', taxonomy);
    expect(mergeSameTitle(blank, blank.papers.at(-1)!.id)).toBe(blank);
  });
});

describe('reading it back', () => {
  it('lists what is aimed at a venue', () => {
    expect(submissionsAt(work, 'a-2026').map((s) => s.id)).toEqual(['1', '3']);
  });

  it('gives each paper its submissions oldest first, undated ones leading', () => {
    const later: Work = {
      papers: [{ id: 'blank', title: '' }, ...work.papers],
      submissions: [
        sub('new', 'p', { createdAt: '2027-02-01T00:00:00Z' }),
        sub('mid', 'p', { createdAt: '2026-12-01T00:00:00Z' }),
        sub('old', 'p'),
      ],
    };
    const [first, , last] = paperHistory(later);
    expect(first!.paper.id).toBe('p');
    expect(first!.submissions.map((s) => s.id)).toEqual(['old', 'mid', 'new']);
    expect(last!.paper.id).toBe('blank');
  });
});
