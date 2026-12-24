import { capturePage, withoutEmails, type Snapshot } from '../capture';

/** Reads the tab the reader clicked on. A string is a message for them. */
export async function readPage(): Promise<Snapshot | string> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const unreadable = 'This page can’t be read. Browser pages, extension stores and PDF files are closed to extensions. Open the conference’s web page and click the icon again.';
  if (tab?.id === undefined) return unreadable;
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: capturePage });
    const page = result?.result;
    if (!page) return unreadable;
    if (!/^https?:/.test(page.url)) return 'Only pages on the web can be a source, so this file was not used.';
    return page.lines.length || page.jsonLd.length ? withoutEmails(page) : 'There is no text on this page to read. If it is still loading, wait and click the icon again.';
  } catch {
    return unreadable;
  }
}
