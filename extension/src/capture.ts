/** What is read from the open page. It lives in the popup's memory and is gone when the popup closes. */
export interface Snapshot {
  url: string;
  title: string;
  heading: string;
  jsonLd: string[];
  /** Visible text, one entry per line, table row or term with its definition. */
  lines: string[];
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

  const flush = () => {
    const text = current
      .replace(/\s+/g, ' ')
      .replace(/\uE000( ?)\uE001/g, '$1')
      .replace(/\uE001( ?)\uE000/g, '$1')
      .replace(/( ?\| ?)+$/, '')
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
    const row = tag === 'TR' && !el.querySelector('table,ul,ol,dl,h1,h2,h3,h4') && (el.textContent ?? '').length < 400;
    const cell = inRow > 0 && (tag === 'TD' || tag === 'TH');
    const inline = INLINE.test(style.display);
    const block = !inRow && !inline;

    if (tag === 'DD' && termOpen) current += ' | ';
    else if (block) flush();
    else if (!inline && !cell) current += ' ';
    if (row) inRow++;
    if (strikes) struck++;

    for (const child of Array.from(el.childNodes)) walk(child);

    if (strikes) struck--;
    if (row) inRow--;
    if (cell) current += ' | ';
    else if (tag === 'DT' && el.nextElementSibling?.tagName === 'DD') termOpen = true;
    else if (block) flush();
    else if (!inline) current += ' ';
    if (tag === 'DD') termOpen = false;
  };

  if (document.body) walk(document.body);
  flush();
  return {
    url: location.href,
    title: document.title,
    heading: (document.querySelector('h1')?.textContent ?? '').replace(/\s+/g, ' ').trim(),
    jsonLd: Array.from(document.querySelectorAll('script[type="application/ld+json"]'), (s) => s.textContent ?? ''),
    lines,
  };
}
