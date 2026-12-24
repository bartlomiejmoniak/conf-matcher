import { newId, titleKey } from './work';

/**
 * The store papers lived in before work.ts: venue id → the submissions aimed at it, each
 * repeating its paper's title. Read once to convert, never written.
 */
export type PaperStore = Record<string, StoredPaper[]>;

interface StoredPaper {
  id: string;
  paperId: string;
  title: string;
  stage: string;
  outcome: string;
  note: string;
}

/**
 * Entries saved before ids existed get them here, and share a `paperId` by title, which is how
 * they were grouped at the time.
 */
export function asPapers(raw: unknown): PaperStore {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return {};
  const store: PaperStore = {};
  const byTitle = new Map<string, string>();
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');

  for (const [venueId, list] of Object.entries(raw)) {
    if (!Array.isArray(list)) continue;
    store[venueId] = list
      .filter((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
      .map((p) => {
        const title = text(p.title);
        const key = titleKey(title);
        const paperId = text(p.paperId) || byTitle.get(key) || newId();
        if (key && !byTitle.has(key)) byTitle.set(key, paperId);
        return { id: text(p.id) || newId(), paperId, title, stage: text(p.stage), outcome: text(p.outcome), note: text(p.note) };
      });
  }
  return store;
}
