import type { PaperStore } from './papers';
import type { Taxonomy } from './types';

/**
 * What the reader is working on: papers, and the submissions made of each. A paper rejected at
 * one venue and sent to the next stays one paper, and its submissions are its history.
 *
 * Every id is permanent and every function pure. Submissions name their venue by id, which may
 * have left the index; that is for the views to report.
 */
export interface Paper {
  id: string;
  title: string;
}

export interface Submission {
  id: string;
  paperId: string;
  venueId: string;
  stage: string;
  outcome: string;
  note: string;
  /** Null for submissions tracked before this was recorded. */
  createdAt: string | null;
}

export interface Work {
  papers: Paper[];
  submissions: Submission[];
}

/** `crypto.randomUUID` needs a secure context, which `vite --host` over a LAN is not. */
export function newId(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
}

export const titleKey = (title: string): string => title.trim().toLowerCase();

/** Read stored work. Only a browser with none stored yet falls back to the older store. */
export function asWork(raw: unknown, legacy: PaperStore): Work {
  const stored = raw as { papers?: unknown; submissions?: unknown } | null | undefined;
  if (!Array.isArray(stored?.papers) || !Array.isArray(stored.submissions)) return fromLegacy(legacy);

  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  const papers: Paper[] = stored.papers.filter((p) => text(p?.id)).map((p) => ({ id: p.id, title: text(p.title) }));
  const submissions: Submission[] = stored.submissions
    .filter((s) => text(s?.id) && text(s.paperId) && text(s.venueId))
    .map((s) => ({
      id: s.id,
      paperId: s.paperId,
      venueId: s.venueId,
      stage: text(s.stage),
      outcome: text(s.outcome),
      note: text(s.note),
      createdAt: text(s.createdAt) || null,
    }));

  const known = new Set(papers.map((p) => p.id));
  const lost = [...new Set(submissions.map((s) => s.paperId))].filter((id) => !known.has(id));
  return { papers: [...papers, ...lost.map((id) => ({ id, title: '' }))], submissions };
}

function fromLegacy(legacy: PaperStore): Work {
  const titles = new Map<string, string>();
  const submissions: Submission[] = [];
  for (const [venueId, list] of Object.entries(legacy)) {
    for (const { title, ...entry } of list) {
      if (!titles.has(entry.paperId)) titles.set(entry.paperId, title);
      submissions.push({ ...entry, venueId, createdAt: null });
    }
  }
  return { papers: [...titles].map(([id, title]) => ({ id, title })), submissions };
}

/** Without a `paperId` this starts a new, untitled paper. */
export function addSubmission(work: Work, venueId: string, taxonomy: Taxonomy, paperId?: string): Work {
  const id = paperId ?? newId();
  const submission: Submission = {
    id: newId(),
    paperId: id,
    venueId,
    stage: taxonomy.paperStages[0]!,
    outcome: taxonomy.paperOutcomes[0]!,
    note: '',
    createdAt: new Date().toISOString(),
  };
  return {
    papers: paperId ? work.papers : [...work.papers, { id, title: '' }],
    submissions: [...work.submissions, submission],
  };
}

export const updateSubmission = (work: Work, id: string, patch: Partial<Pick<Submission, 'stage' | 'outcome' | 'note'>>): Work => ({
  ...work,
  submissions: work.submissions.map((s) => (s.id === id ? { ...s, ...patch } : s)),
});

export const renamePaper = (work: Work, paperId: string, title: string): Work => ({
  ...work,
  papers: work.papers.map((p) => (p.id === paperId ? { ...p, title } : p)),
});

/** A paper exists through its submissions, so the last one takes it along. */
export function removeSubmission(work: Work, id: string): Work {
  const paperId = work.submissions.find((s) => s.id === id)?.paperId;
  const submissions = work.submissions.filter((s) => s.id !== id);
  const orphaned = !submissions.some((s) => s.paperId === paperId);
  return { papers: orphaned ? work.papers.filter((p) => p.id !== paperId) : work.papers, submissions };
}

/** The earliest paper with the same title, ignoring case; the paper itself when it has no twin. */
export function sameTitle(work: Work, paperId: string): string {
  const key = titleKey(work.papers.find((p) => p.id === paperId)?.title ?? '');
  return (key && work.papers.find((p) => titleKey(p.title) === key)?.id) || paperId;
}

/**
 * Two papers with one title are the same work, and become the earlier of the two. Called when the
 * title field is left, never per keystroke: "Graph" on the way to "Graph nets" is not a match.
 */
export function mergeSameTitle(work: Work, paperId: string): Work {
  const kept = sameTitle(work, paperId);
  const key = titleKey(work.papers.find((p) => p.id === kept)?.title ?? '');
  const merged = new Set(work.papers.filter((p) => key && p.id !== kept && titleKey(p.title) === key).map((p) => p.id));
  if (merged.size === 0) return work;
  return {
    papers: work.papers.filter((p) => !merged.has(p.id)),
    submissions: work.submissions.map((s) => (merged.has(s.paperId) ? { ...s, paperId: kept } : s)),
  };
}

export const submissionsAt = (work: Work, venueId: string): Submission[] => work.submissions.filter((s) => s.venueId === venueId);

/** Every paper with its submissions, oldest first. */
export function paperHistory(work: Work): { paper: Paper; submissions: Submission[] }[] {
  return work.papers
    .map((paper) => ({
      paper,
      submissions: work.submissions
        .filter((s) => s.paperId === paper.id)
        .sort((a, b) => (a.createdAt ?? '').localeCompare(b.createdAt ?? '')),
    }))
    // Titled work first, then alphabetical — untitled drafts sink rather than lead.
    .sort((a, b) => Number(!a.paper.title.trim()) - Number(!b.paper.title.trim()) || a.paper.title.localeCompare(b.paper.title));
}
