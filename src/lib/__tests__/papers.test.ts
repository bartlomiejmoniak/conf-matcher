import { describe, expect, it } from 'vitest';
import { asPapers } from '../papers';

describe('reading papers saved by earlier versions', () => {
  const old = (title: string) => ({ title, stage: 'Submitted', outcome: 'Pending', note: 'n' });

  it('gives papers from before ids existed an id, shared by title', () => {
    const store = asPapers({ 'a-2026': [old(' Spectral methods '), old('')], 'b-2026': [old('spectral METHODS'), old('')] });
    const [a, blankA] = store['a-2026']!;
    const [b, blankB] = store['b-2026']!;
    expect(a).toMatchObject({ stage: 'Submitted', note: 'n', paperId: b!.paperId });
    expect(a!.id).not.toBe(b!.id);
    expect(blankA!.paperId).not.toBe(blankB!.paperId);
  });

  it('keeps ids that are already there', () => {
    const store = { 'a-2026': [{ id: '1', paperId: 'p', ...old('X') }] };
    expect(asPapers(store)).toEqual(store);
  });

  it('survives anything else', () => {
    for (const junk of [undefined, null, 'x', 3, [], { 'a-2026': null }, { 'a-2026': [null, 4] }]) {
      expect(Object.values(asPapers(junk)).flat()).toEqual([]);
    }
  });
});
