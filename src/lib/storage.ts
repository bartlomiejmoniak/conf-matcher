import type { CostInputs } from './costing';
import { ISO } from './dates';
import type { PaperProfile } from './types';

/**
 * Browser storage under the `cg.*` keys. Venue ids are the join key — see CLAUDE.md on
 * why they must never be renamed. What an account carries goes through userStore.ts instead.
 *
 * Every read and write is guarded: private windows, cleared site data and storage-blocking
 * settings all make these throw, and none of that should take the page down.
 *
 * `cg.edges` was retired with the corner-style toggle. It is left orphaned in whatever
 * browsers still hold it — reading it is nobody's job now, so there is nothing to migrate.
 */
export function read<T>(key: string, check: (raw: unknown) => T): T {
  try {
    const raw = localStorage.getItem(key);
    return check(raw === null ? undefined : JSON.parse(raw));
  } catch {
    return check(undefined);
  }
}

export function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable — the session simply does not persist */
  }
}

export const KEYS = {
  theme: 'cg.theme',
  /** Read once to seed `follows`, then left alone as a backup. */
  saved: 'cg.saved',
  follows: 'cg.follows',
  paper: 'cg.paper',
  /** Read once to seed `work`, then left alone as a backup. */
  papers: 'cg.papers',
  work: 'cg.work',
  /** What an account still has to be told, and where it left off. Absent while signed out. */
  sync: 'cg.sync',
  timeline: 'cg.timeline',
  cost: 'cg.cost',
} as const;

// ── shape checks ────────────────────────────────────────────────────────────
// Storage outlives releases and can be edited by hand, so nothing read from it is trusted to
// have the right shape: what fits is kept, what does not falls back to the default.
// Follows and papers have their own, `asFollows` and `asWork`, next to the stores they read.

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

export const asTheme = (raw: unknown): 'light' | 'dark' => (raw === 'dark' ? 'dark' : 'light');
export const asSaved = (raw: unknown): string[] => [...new Set(strings(raw))];
export const asSpan = (raw: unknown): number => (typeof raw === 'number' && raw > 0 ? raw : 365);

export function asProfile(raw: unknown): PaperProfile {
  const p = isRecord(raw) ? raw : {};
  return {
    topics: strings(p.topics),
    tiers: strings(p.tiers),
    readyBy: typeof p.readyBy === 'string' && ISO.test(p.readyBy) ? p.readyBy : '',
  };
}

const COST_FIGURES = ['registrationOverride', 'nights', 'nightlyRate', 'travel', 'visa', 'perDiem', 'perDiemDays'] as const;

export function asCosts(raw: unknown): Record<string, CostInputs> {
  const usable = (c: unknown): boolean =>
    isRecord(c) &&
    COST_FIGURES.every((k) => Number.isFinite(c[k])) &&
    (c.tierIndex === null || Number.isInteger(c.tierIndex)) &&
    typeof c.currency === 'string';
  return Object.fromEntries(Object.entries(isRecord(raw) ? raw : {}).filter(([, c]) => usable(c))) as Record<string, CostInputs>;
}
