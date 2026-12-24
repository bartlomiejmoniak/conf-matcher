import { describe, expect, it } from 'vitest';
import { captureHtml, fixture } from './page';

const lines = (body: string) => captureHtml(`<title>t</title><body>${body}</body>`).lines;

describe('capturePage', () => {
  it('returns the address, title, heading and structured data', () => {
    const s = fixture('table-extended', 'https://iclr.cc/Conferences/2027/CallForPapers');
    expect(s.url).toBe('https://iclr.cc/Conferences/2027/CallForPapers');
    expect(s.title).toBe('Call for Papers | ICLR 2027');
    expect(s.heading).toBe('Call for Papers');
    expect(s.jsonLd).toHaveLength(1);
  });
  it('puts a table row on one line and marks text struck by a stylesheet', () =>
    expect(fixture('table-extended').lines).toContain(
      'Paper submission | \uE000September 25, 2026\uE001 October 2, 2026',
    ));
  it('marks s, del and strike, as one stretch when they touch', () =>
    expect(lines('<p>a <s>b</s> c <del>d</del> <strike>e</strike></p>')).toEqual([
      'a \uE000b\uE001 c \uE000d e\uE001',
    ]));
  it('joins a term to its definition', () =>
    expect(lines('<dl><dt>Abstract</dt><dd>Jan 20</dd><dt>Paper</dt><dd>Jan 27</dd></dl>')).toEqual([
      'Abstract | Jan 20',
      'Paper | Jan 27',
    ]));
  it('does not split an ordinal inside a cell', () =>
    expect(lines('<table><tr><td>Paper</td><td>20<sup>th</sup> May<div>AoE</div></td></tr></table>')).toEqual(['Paper | 20th May AoE']));
  it('does not flatten a table used for page layout', () =>
    expect(lines('<table><tr><td><ul><li>Abstract: Jan 20</li><li>Paper: Jan 27</li></ul></td></tr></table>')).toEqual([
      'Abstract: Jan 20',
      'Paper: Jan 27',
    ]));
  it('breaks lines at br and keeps inline text together', () =>
    expect(lines('<p><b>Paper:</b> Jan 27<br>Notification: Apr 2</p>')).toEqual(['Paper: Jan 27', 'Notification: Apr 2']));
  it('leaves out scripts, styles, form fields and hidden text', () => {
    const all = fixture('table-extended').lines.join('\n');
    expect(all).not.toMatch(/2020|2025|line-through/);
    expect(lines('<p>x</p><textarea>my private notes</textarea><input value="me@example.org">')).toEqual(['x']);
  });
  it('survives a page with no body text', () => expect(lines('')).toEqual([]));
});
