/** What is read from the open page. It lives in the popup's memory and is gone when the popup closes. */
export interface Snapshot {
  url: string;
  title: string;
  heading: string;
  jsonLd: string[];
  /** Visible text, one entry per line, table row or term with its definition. */
  lines: string[];
  /** Section headings, with the position in `lines` where each stands. */
  headings?: { at: number; level: number; text: string }[];
}

/** Crossed-out text sits between these, because that is how sites show a replaced deadline. */
export const STRUCK_OPEN = '\uE000';
export const STRUCK_CLOSE = '\uE001';

/**
 * Runs inside the page, sent there as source text, so it must not refer to anything outside
 * its own body: no imports, no module constants.
 */
export function capturePage(): Snapshot {
  const SKIP = /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE|SVG|TEXTAREA|INPUT|SELECT|BUTTON|IFRAME|CANVAS)$/;
  const INLINE = /^(inline|inline-block|inline-flex|contents|ruby)/;
  const lines: string[] = [];
  let current = '';
  let struck = 0;
  let inRow = 0;
  let termOpen = false;
  const headings: { at: number; level: number; text: string }[] = [];
  /** Per table, cells that reach down from an earlier row: by column, their text and rows left. */
  const reaching = new Map<Element | null, Map<number, { text: string; left: number }>>();

  const flush = () => {
    const text = current
      .replace(/\s+/g, ' ')
      .replace(/\uE000( ?)\uE001/g, '$1')
      .replace(/\uE001( ?)\uE000/g, '$1')
      .trim();
    current = '';
    if (text && lines.length < 5000) lines.push(text.slice(0, 2000));
  };

  const walk = (node: Node): void => {
    if (node.nodeType === 3) {
      const text = (node.nodeValue ?? '').replace(/[\uE000\uE001]/g, '');
      const [, before = '', core = '', after = ''] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text) ?? [];
      current += struck && core ? `${before}\uE000${core}\uE001${after}` : text;
      return;
    }
    if (node.nodeType !== 1) return;
    const el = node as HTMLElement;
    const tag = el.tagName.toUpperCase();
    if (SKIP.test(tag) || el.isContentEditable) return;
    if (tag === 'BR') {
      if (inRow) current += ' ';
      else flush();
      return;
    }
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return;

    const strikes = /^(S|DEL|STRIKE)$/.test(tag) || `${style.textDecorationLine} ${style.textDecoration}`.includes('line-through');
    // A row holding lists, headings or tables is page layout, not a row of data.
    const row = tag === 'TR' && !inRow && !el.querySelector('table,ul,ol,dl,h1,h2,h3,h4') && (el.textContent ?? '').length < 400;
    const inline = INLINE.test(style.display);
    const block = !inRow && !inline;

    if (tag === 'DD' && termOpen) current += ' | ';
    else if (block) flush();
    else if (!inline) current += ' ';
    if (strikes) struck++;
    const headingAt = /^H[1-6]$/.test(tag) ? lines.length : -1;

    if (row) {
      // Merged cells are written out in every row and column they cover, so that columns stay in place.
      const table = el.closest('table');
      const down = reaching.get(table) ?? new Map<number, { text: string; left: number }>();
      reaching.set(table, down);
      const cells: string[] = [];
      const carried = () => {
        for (let c = down.get(cells.length); c && c.left > 0; c = down.get(cells.length)) {
          c.left--;
          cells.push(c.text);
        }
      };
      inRow++;
      for (const cell of Array.from((el as HTMLTableRowElement).cells)) {
        carried();
        current = '';
        walk(cell);
        const text = current.replace(/\|/g, '/').trim();
        const rows = Math.min(cell.rowSpan || 1, 50) - 1;
        for (let n = Math.min(cell.colSpan || 1, 20); n > 0; n--) {
          down.set(cells.length, { text, left: rows });
          cells.push(text);
        }
      }
      carried();
      inRow--;
      current = cells.some(Boolean) ? cells.join(' | ') : '';
    } else {
      for (const child of Array.from(el.childNodes)) walk(child);
    }

    if (strikes) struck--;
    if (tag === 'DT' && el.nextElementSibling?.tagName === 'DD') termOpen = true;
    else if (block) flush();
    else if (!inline) current += ' ';
    if (tag === 'DD') termOpen = false;
    if (headingAt >= 0 && lines.length > headingAt) headings.push({ at: headingAt, level: Number(tag[1]), text: lines.slice(headingAt).join(' ') });
  };

  if (document.body) walk(document.body);
  flush();
  return {
    url: location.href,
    title: document.title,
    heading: (document.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    jsonLd: Array.from(document.querySelectorAll('script[type="application/ld+json"]'), (s) => s.textContent ?? ''),
    lines,
    headings,
  };
}

const EMAIL = /[\w.+%-]{1,64}@[\w-]{1,63}(?:\.[\w-]{1,63})+/g;

/** Quotes from the page end up in the export, and a signed-in page may greet its reader by address. */
export function withoutEmails(page: Snapshot): Snapshot {
  const clean = (s: string) => s.replace(EMAIL, '[email]');
  return {
    url: page.url,
    title: clean(page.title),
    heading: clean(page.heading),
    jsonLd: page.jsonLd.map(clean),
    lines: page.lines.map(clean),
    headings: page.headings?.map((h) => ({ ...h, text: clean(h.text) })),
  };
}
