import type { Follow } from './follows';
import { asProfile } from './storage';
import type { PaperProfile } from './types';
import { titleKey, type Paper, type Submission, type Work } from './work';

/**
 * What an account carries from device to device, and the translation between the browser's shape
 * and the rows the `sync` database function speaks (supabase/migrations). Pure: the store decides
 * when, this decides what.
 */
export interface UserData {
  follows: Follow[];
  work: Work;
  paper: PaperProfile;
}

export const EMPTY_DATA: UserData = {
  follows: [],
  work: { papers: [], submissions: [] },
  paper: { topics: [], tiers: [], readyBy: '' },
};

type Deletable<K, V> = K & ((V & { deleted?: false }) | { deleted: true });

export type FollowRow = { kind: Follow['kind']; target_id: string; deleted?: boolean };
export type PaperRow = Deletable<{ id: string }, { title: string }>;
export type SubmissionRow = Deletable<
  { id: string },
  { paper_id: string; venue_id: string; stage: string; outcome: string; note: string; created_at: string | null }
>;

/** What a device sends. */
export interface Changes {
  follows?: FollowRow[];
  papers?: PaperRow[];
  submissions?: SubmissionRow[];
  paper_profile?: PaperProfile;
}

/** What comes back. When `full`, it lists every row, and one it lacks is gone. */
export interface Answer {
  full: boolean;
  /** Opaque: handed back with the next request. */
  cursor: string;
  follows: FollowRow[];
  papers: PaperRow[];
  submissions: SubmissionRow[];
  paper_profile: PaperProfile | null;
}

/** What the database holds of each; it cuts the rest. Counted in characters. */
export const TITLE_LIMIT = 500;
export const NOTE_LIMIT = 10_000;

/** A device keeps the whole of a text the account could only hold the start of. */
function uncut(theirs: string, mine: string | undefined, limit: number): string {
  return mine && mine.length > theirs.length && [...theirs].length === limit && mine.startsWith(theirs) ? mine : theirs;
}

// ── row keys ────────────────────────────────────────────────────────────────

const followKey = (kind: string, targetId: string): string => `follow:${kind}:${targetId}`;
const paperKey = (id: string): string => `paper:${id}`;
const submissionKey = (id: string): string => `submission:${id}`;
const PROFILE = 'profile';

function rowsOf(data: UserData): Map<string, unknown> {
  return new Map<string, unknown>([
    ...data.follows.map((f) => [followKey(f.kind, f.targetId), f] as const),
    ...data.work.papers.map((p) => [paperKey(p.id), p] as const),
    ...data.work.submissions.map((s) => [submissionKey(s.id), s] as const),
    [PROFILE, data.paper],
  ]);
}

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);

/** Every row that was added, changed or removed between the two. */
export function changedKeys(before: UserData, after: UserData): string[] {
  const [old, now] = [rowsOf(before), rowsOf(after)];
  return [...new Set([...old.keys(), ...now.keys()])].filter((k) => !same(old.get(k), now.get(k)));
}

/** Postgres refuses NUL and half an emoji, and one refused row would hold up all the others. */
const clean = (s: string): string => s.replaceAll('\u0000', '').replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '\ufffd');

/** The rows behind the keys, as they are now. A key without a row was removed. */
export function changesFor(data: UserData, keys: string[]): Changes {
  const rows = rowsOf(data);
  const changes: Changes = {};
  for (const key of keys) {
    const row = rows.get(key);
    const [type, ...rest] = key.split(':');
    if (type === 'follow') {
      const [kind, ...target] = rest;
      const follow = { kind: kind as Follow['kind'], target_id: target.join(':') };
      (changes.follows ??= []).push(row ? follow : { ...follow, deleted: true });
    } else if (type === 'paper') {
      const p = row as Paper | undefined;
      (changes.papers ??= []).push(p ? { id: p.id, title: clean(p.title) } : { id: rest.join(':'), deleted: true });
    } else if (type === 'submission') {
      const s = row as Submission | undefined;
      (changes.submissions ??= []).push(
        s
          ? {
              id: s.id,
              paper_id: s.paperId,
              venue_id: s.venueId,
              stage: clean(s.stage),
              outcome: clean(s.outcome),
              note: clean(s.note),
              created_at: s.createdAt && !Number.isNaN(Date.parse(s.createdAt)) ? s.createdAt : null,
            }
          : { id: rest.join(':'), deleted: true }
      );
    } else {
      changes.paper_profile = data.paper;
    }
  }
  return changes;
}

/** Papers whose title this device knows and the account does not. */
export const titlesToReturn = (data: UserData, answer: Answer): string[] =>
  answer.papers
    .filter((r) => !r.deleted && r.title === '' && data.work.papers.some((p) => p.id === r.id && p.title !== ''))
    .map((r) => paperKey(r.id));

/** `pending` rows keep their local version: the server has yet to hear of it. */
export function applyRows(data: UserData, answer: Answer, pending: Set<string>): UserData {
  /** Local rows in their order with the server's word applied, then rows new to this device. */
  const merge = <T, R extends { deleted?: boolean }>(local: T[], keyOf: (t: T) => string, rows: R[], rowKey: (r: R) => string, read: (r: R, mine?: T) => T): T[] => {
    const told = new Map(rows.filter((r) => !pending.has(rowKey(r))).map((r) => [rowKey(r), r]));
    const kept = local.flatMap((t) => {
      const key = keyOf(t);
      const row = told.get(key);
      told.delete(key);
      if (row) return row.deleted ? [] : [read(row, t)];
      return answer.full && !pending.has(key) ? [] : [t];
    });
    return [...kept, ...[...told.values()].filter((r) => !r.deleted).map((r) => read(r))];
  };

  const follows = merge(data.follows, (f) => followKey(f.kind, f.targetId), answer.follows, (r) => followKey(r.kind, r.target_id), (r) => ({ kind: r.kind, targetId: r.target_id }));
  const submissions = merge(data.work.submissions, (s) => submissionKey(s.id), answer.submissions, (r) => submissionKey(r.id), (r, mine): Submission => {
    const { id, paper_id, venue_id, stage, outcome, note, created_at } = r as Exclude<SubmissionRow, { deleted: true }>;
    return { id, paperId: paper_id, venueId: venue_id, stage, outcome, note: uncut(note, mine?.note, NOTE_LIMIT), createdAt: created_at };
  });
  const papers = merge(data.work.papers, (p) => paperKey(p.id), answer.papers, (r) => paperKey(r.id), (r, mine): Paper => {
    const title = 'title' in r ? r.title : '';
    // Blank is what a device shows while it does not know the title, so it never replaces one.
    return { id: r.id, title: title === '' ? mine?.title ?? '' : uncut(title, mine?.title, TITLE_LIMIT) };
  });

  const known = new Set(papers.map((p) => p.id));
  const lacking = [...new Set(submissions.map((s) => s.paperId))].filter((id) => !known.has(id));
  return {
    follows,
    work: { papers: [...papers, ...lacking.map((id) => ({ id, title: '' }))], submissions },
    paper: answer.paper_profile && !pending.has(PROFILE) ? asProfile(answer.paper_profile) : data.paper,
  };
}

const isBlank = (p: PaperProfile): boolean => same(p, EMPTY_DATA.paper);

/**
 * A device with work of its own meets an account for the first time: both sides stay. Papers with
 * one title are one paper, as they are within a device. Two paper profiles cannot both hold, so
 * the account's does, and the device's is handed back for the reader to choose.
 */
export function combine(local: UserData, account: UserData): { data: UserData; deviceProfile: PaperProfile | null } {
  const accountPapers = new Map(account.work.papers.filter((p) => p.title.trim()).map((p) => [titleKey(p.title), p.id]));
  const paperId = new Map(local.work.papers.map((p) => [p.id, accountPapers.get(titleKey(p.title)) ?? p.id]));
  const taken = new Set(account.work.papers.map((p) => p.id));

  const contents = (s: Submission): string => JSON.stringify([s.paperId, s.venueId, s.stage, s.outcome, s.note]);
  const held = new Set(account.work.submissions.flatMap((s) => [s.id, contents(s)]));

  const conflict = !isBlank(local.paper) && !isBlank(account.paper) && !same(local.paper, account.paper);
  return {
    data: {
      follows: [...account.follows, ...local.follows.filter((f) => !account.follows.some((a) => a.kind === f.kind && a.targetId === f.targetId))],
      work: {
        papers: [...account.work.papers, ...local.work.papers.filter((p) => !taken.has(paperId.get(p.id)!))],
        submissions: [
          ...account.work.submissions,
          ...local.work.submissions
            .map((s) => ({ ...s, paperId: paperId.get(s.paperId) ?? s.paperId }))
            .filter((s) => !held.has(s.id) && !held.has(contents(s))),
        ],
      },
      paper: isBlank(account.paper) ? local.paper : account.paper,
    },
    deviceProfile: conflict ? local.paper : null,
  };
}
