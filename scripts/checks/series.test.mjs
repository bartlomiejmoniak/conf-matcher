import { describe, expect, it } from 'vitest';
import { checkSeries } from './series.mjs';

const icis = { id: 'icis', name: 'ICIS', fullName: 'International Conference on Information Systems' };
const other = { id: 'icis-computing', name: 'icis', fullName: 'Computer and Information Science' };
const edition = (id, seriesId) => ({ id, seriesId });

describe('series check', () => {
  it('accepts one series with one edition a year', () => {
    expect(checkSeries([icis], [edition('icis-2026', 'icis'), edition('icis-2027', 'icis')])).toEqual([]);
  });

  it('rejects a shared short name, in any letter case, unless both carry a distinguisher', () => {
    expect(checkSeries([icis, other], [])).toHaveLength(2);
    expect(checkSeries([{ ...icis, distinguisher: 'information systems' }, other], [])).toHaveLength(1);
    expect(checkSeries([{ ...icis, distinguisher: 'information systems' }, { ...other, distinguisher: 'computing' }], [])).toEqual([]);
  });

  it('rejects two shared names with the same distinguisher', () => {
    expect(checkSeries([{ ...icis, distinguisher: 'x' }, { ...other, distinguisher: 'X' }], [])).toHaveLength(1);
  });

  it('rejects a duplicate series id, an unknown seriesId and two editions in one year', () => {
    expect(checkSeries([icis, icis], [])).toEqual([expect.stringMatching(/duplicate/)]);
    expect(checkSeries([icis], [edition('iclr-2027', 'iclr')])).toEqual([expect.stringMatching(/iclr/)]);
    expect(checkSeries([icis], [edition('icis-2026', 'icis'), edition('icis-b-2026', 'icis')])).toEqual([expect.stringMatching(/2026/)]);
  });
});
