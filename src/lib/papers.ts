import type { TrackedPaper, Taxonomy } from './types';

/**
 * Pure edits over the `cg.papers` record — venue id → the submissions aimed at it.
 *
 * Each entry is one submission with its own `id`; `paperId` is the work behind it, shared by
 * every submission of the same paper. Both are permanent. Entries used to be addressed by
 * array index and grouped by title text, so a delete or a keystroke could re-point an edit.
 */
export type PaperStore = Record<string, TrackedPaper[]>;

/** A submission plus the venue it is aimed at. */
export interface PaperRef {
  venueId: string;
  paper: TrackedPaper;
}

/** `crypto.randomUUID` needs a secure context, which `vite --host` over a LAN is not. */
function newId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

const titleKey = (title: string): string => title.trim().toLowerCase();

const find = (store: PaperStore, id: string): TrackedPaper | undefined =>
  Object.values(store).flat().find((p) => p.id === id);

/** Apply `edit` to every entry `match` picks, keeping untouched venue lists identical. */
function mapEntries(store: PaperStore, match: (p: TrackedPaper) => boolean, edit: (p: TrackedPaper) => TrackedPaper): PaperStore {
  return Object.fromEntries(
    Object.entries(store).map(([venueId, list]) => [venueId, list.some(match) ? list.map((p) => (match(p) ? edit(p) : p)) : list])
  );
}

/** Stage, outcome and note belong to the submission; the title belongs to the paper, so it changes everywhere. */
export function updatePaper(store: PaperStore, id: string, patch: Partial<Omit<TrackedPaper, 'id' | 'paperId'>>): PaperStore {
  const target = find(store, id);
  if (!target) return store;
  const { title = target.title, ...own } = patch;
  return mapEntries(
    store,
    (p) => p.paperId === target.paperId,
    (p) => ({ ...p, ...(p.id === id ? own : {}), title })
  );
}

/** Pass `work` to aim an existing paper at another venue; without it the entry is a new paper. */
export function addPaper(
  store: PaperStore,
  venueId: string,
  taxonomy: Taxonomy,
  work: { paperId: string; title: string } = { paperId: newId(), title: '' }
): PaperStore {
  const blank: TrackedPaper = {
    ...work,
    id: newId(),
    stage: taxonomy.paperStages[0]!,
    outcome: taxonomy.paperOutcomes[0]!,
    note: '',
  };
  return { ...store, [venueId]: [...(store[venueId] ?? []), blank] };
}

export function removePaper(store: PaperStore, id: string): PaperStore {
  return Object.fromEntries(Object.entries(store).map(([venueId, list]) => [venueId, list.filter((p) => p.id !== id)]));
}

/**
 * Typing a title that another paper already has means they are the same work. Called when the
 * title field is left, never per keystroke: "Graph" on the way to "Graph nets" is not a match.
 */
export function linkByTitle(store: PaperStore, id: string): PaperStore {
  const target = find(store, id);
  if (!target || !target.title.trim()) return store;
  const twin = Object.values(store).flat().find((p) => p.paperId !== target.paperId && titleKey(p.title) === titleKey(target.title));
  if (!twin) return store;
  return mapEntries(store, (p) => p.paperId === target.paperId, (p) => ({ ...p, paperId: twin.paperId, title: twin.title }));
}

/**
 * Read whatever is in storage as a paper store. Entries saved before ids existed get them
 * here, and share a `paperId` by title, which is how they were grouped at the time.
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

/** One paper submitted to three venues is one piece of work, not three. */
export interface PaperGroup {
  /** The shared `paperId`. */
  key: string;
  title: string;
  entries: PaperRef[];
}

export function groupPapers(store: PaperStore): PaperGroup[] {
  const groups = new Map<string, PaperGroup>();

  for (const [venueId, list] of Object.entries(store)) {
    for (const paper of list) {
      const group = groups.get(paper.paperId) ?? { key: paper.paperId, title: paper.title.trim(), entries: [] };
      group.entries.push({ venueId, paper });
      groups.set(paper.paperId, group);
    }
  }

  // Titled work first, then alphabetical — untitled drafts sink rather than lead.
  return [...groups.values()].sort((a, b) => {
    if (Boolean(a.title) !== Boolean(b.title)) return a.title ? -1 : 1;
    return a.title.localeCompare(b.title);
  });
}
