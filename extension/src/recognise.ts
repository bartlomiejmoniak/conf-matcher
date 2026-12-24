/**
 * Marks the icon on known conference pages without this extension seeing any address. The browser
 * holds the list and does the comparing; no code here runs when a page matches.
 *
 * Chrome and Edge: `declarativeContent` rules, behind an optional permission.
 * Firefox: `page_action.show_matches` in the manifest, written by the build.
 */
import { ICON_SIZES, iconPixels, type IconColors } from './icon';
import type { KnownPage } from './identify';

declare const __ICON_COLORS__: IconColors;

const PERMISSION = { permissions: ['declarativeContent' as const] };

const unique = (pages: KnownPage[]): KnownPage[] => [...new Map(pages.map((p) => [p.host + p.path, p])).values()];

export const urlFilters = (pages: KnownPage[]): chrome.events.UrlFilter[] =>
  unique(pages).flatMap((p) =>
    [p.host, `www.${p.host}`].map((hostEquals) => ({ hostEquals, pathPrefix: p.path || '/', schemes: ['http', 'https'] })),
  );

export const firefoxPatterns = (pages: KnownPage[]): string[] =>
  unique(pages).flatMap((p) => [p.host, `www.${p.host}`].map((host) => `*://${host}${p.path || '/'}*`));

/** false in Firefox, where the manifest does this. */
export const canMark = (): boolean => !!chrome.runtime.getManifest().optional_permissions?.includes('declarativeContent');

export const isMarking = (): Promise<boolean> => chrome.permissions.contains(PERMISSION);

/** Replaces the browser's rules with the current list. */
export async function applyRules(pages: KnownPage[]): Promise<void> {
  const { onPageChanged, PageStateMatcher, SetIcon } = chrome.declarativeContent;
  await new Promise<void>((done) => onPageChanged.removeRules(undefined, () => done()));
  const imageData = Object.fromEntries(
    ICON_SIZES.filter((n) => n <= 32).map((n) => [n, new ImageData(iconPixels(n, 'known', __ICON_COLORS__), n, n)]),
  );
  const rule = {
    conditions: urlFilters(pages).map((pageUrl) => new PageStateMatcher({ pageUrl })),
    actions: [new SetIcon({ imageData })],
  };
  await new Promise<void>((done, fail) =>
    onPageChanged.addRules([rule], () => (chrome.runtime.lastError ? fail(new Error(chrome.runtime.lastError.message)) : done())),
  );
}

/** Must be called from a click. Returns whether marking is on afterwards. */
export async function setMarking(on: boolean, pages: KnownPage[]): Promise<boolean> {
  if (on) {
    if (!(await chrome.permissions.request(PERMISSION))) return false;
    await applyRules(pages);
    return true;
  }
  if (chrome.declarativeContent) {
    await new Promise<void>((done) => chrome.declarativeContent.onPageChanged.removeRules(undefined, () => done()));
  }
  await chrome.permissions.remove(PERMISSION);
  return false;
}
