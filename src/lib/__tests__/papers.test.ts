import { describe, expect, it } from 'vitest';
import { addPaper, asPapers, groupPapers, linkByTitle, removePaper, updatePaper, type PaperStore } from '../papers';
import type { Taxonomy, TrackedPaper } from '../types';

const taxonomy = {
  paperStages: ['Drafting', 'Submitted', 'Under review'],
  paperOutcomes: ['Pending', 'Accepted', 'Rejected'],
} as Taxonomy;

/** `id` names the submission; `paperId` defaults to a work of its own. */
const paper = (id: string, over: Partial<TrackedPaper> = {}): TrackedPaper => ({
  id,
  paperId: `p-${id}`,
  title: '',
  stage: 'Drafting',
  outcome: 'Pending',
  note: '',
  ...over,
});

describe('edits address a submission by id and do not mutate the store', () => {
  it('replaces one entry and leaves the rest identical', () => {
    const before: PaperStore = { 'cvpr-2026': [paper('1'), paper('2')], 'iccv-2027': [paper('3')] };
    const after = updatePaper(before, '1', { stage: 'Submitted' });

    expect(after['cvpr-2026']!.map((p) => p.stage)).toEqual(['Submitted', 'Drafting']);
    expect(before['cvpr-2026']![0]!.stage).toBe('Drafting');
    expect(after['iccv-2027']).toBe(before['iccv-2027']);
  });

  it('ignores an id that is not there', () => {
    const store: PaperStore = { 'cvpr-2026': [paper('1')] };
    expect(updatePaper(store, 'nope', { stage: 'Submitted' })).toBe(store);
  });

  it('lands on the right paper after an earlier one was removed', () => {
    const store: PaperStore = { 'cvpr-2026': [paper('1'), paper('2'), paper('3')] };
    const after = updatePaper(removePaper(store, '1'), '3', { note: 'mine' });
    expect(after['cvpr-2026']!.map((p) => [p.id, p.note])).toEqual([['2', ''], ['3', 'mine']]);
  });

  it('seeds a new paper at the first stage and outcome, as a work of its own', () => {
    const [a, b] = addPaper(addPaper({}, 'cvpr-2026', taxonomy), 'cvpr-2026', taxonomy)['cvpr-2026']!;
    expect(a).toMatchObject({ title: '', stage: 'Drafting', outcome: 'Pending', note: '' });
    expect(a!.id).not.toBe(b!.id);
    expect(a!.paperId).not.toBe(b!.paperId);
  });

  it('aims an existing paper at another venue', () => {
    const store = addPaper({ 'a-2026': [paper('1', { title: 'X' })] }, 'b-2026', taxonomy, { paperId: 'p-1', title: 'X' });
    expect(groupPapers(store)).toHaveLength(1);
    expect(store['b-2026']![0]).toMatchObject({ paperId: 'p-1', title: 'X', stage: 'Drafting' });
  });
});

describe('a title belongs to the paper, not to one submission', () => {
  const store: PaperStore = {
    'a-2026': [paper('1', { paperId: 'p', title: 'Old' })],
    'b-2026': [paper('2', { paperId: 'p', title: 'Old' }), paper('3', { title: 'Other' })],
  };

  it('renames every submission of the paper and keeps the group key', () => {
    const after = updatePaper(store, '1', { title: 'New' });
    expect(after['b-2026']!.map((p) => p.title)).toEqual(['New', 'Other']);
    expect(groupPapers(after).find((g) => g.title === 'New')!.key).toBe('p');
  });

  it('leaves stage per submission', () => {
    expect(updatePaper(store, '1', { stage: 'Submitted' })['b-2026']![0]!.stage).toBe('Drafting');
  });

  it('does not merge with another paper while a title is being typed', () => {
    expect(groupPapers(updatePaper(store, '1', { title: 'Other' }))).toHaveLength(2);
  });

  it('links two papers with the same title once the title is finished', () => {
    const linked = linkByTitle(updatePaper(store, '1', { title: ' other ' }), '1');
    expect(groupPapers(linked)).toHaveLength(1);
    expect(linkByTitle({ 'a-2026': [paper('1'), paper('2')] }, '1')['a-2026']!.map((p) => p.paperId)).toEqual(['p-1', 'p-2']);
  });
});

describe('grouping the store by paper rather than by venue', () => {
  it('puts titled work first, then sorts alphabetically', () => {
    const store: PaperStore = { 'a-2026': [paper('1'), paper('2', { title: 'Zebra' })], 'b-2026': [paper('3', { title: 'Alpha' })] };
    expect(groupPapers(store).map((g) => g.title)).toEqual(['Alpha', 'Zebra', '']);
  });
});

describe('reading stored papers', () => {
  const old = (title: string) => ({ title, stage: 'Submitted', outcome: 'Pending', note: 'n' });

  it('gives papers saved before ids existed an id, grouping them by title as before', () => {
    const store = asPapers({ 'a-2026': [old(' Spectral methods '), old('')], 'b-2026': [old('spectral METHODS'), old('')] });
    const groups = groupPapers(store);
    expect(groups).toHaveLength(3);
    expect(groups[0]!.entries.map((e) => e.venueId)).toEqual(['a-2026', 'b-2026']);
    expect(store['a-2026']![0]).toMatchObject({ stage: 'Submitted', note: 'n' });
  });

  it('keeps ids that are already there', () => {
    const store = { 'a-2026': [paper('1', { title: 'X' })] };
    expect(asPapers(store)).toEqual(store);
  });

  it('survives anything else', () => {
    for (const junk of [undefined, null, 'x', 3, [], { 'a-2026': null }, { 'a-2026': [null, 4] }]) {
      expect(groupPapers(asPapers(junk))).toEqual([]);
    }
  });
});
