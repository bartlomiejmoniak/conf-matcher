import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { capturePage, type Snapshot } from '../capture';

/** Runs the function the way the browser does: as source text, inside the page. */
export function captureHtml(html: string, url = 'https://example.org/cfp'): Snapshot {
  const dom = new JSDOM(html, { url, runScripts: 'outside-only' });
  return dom.window.eval(`(${capturePage.toString()})()`) as Snapshot;
}
export const fixture = (name: string, url?: string): Snapshot =>
  captureHtml(readFileSync(new URL(`../../fixtures/${name}.html`, import.meta.url), 'utf8'), url);
