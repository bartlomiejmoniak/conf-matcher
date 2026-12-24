import { asFollows } from './follows';
import { asPapers } from './papers';
import { asProfile, asSaved, KEYS, read, write } from './storage';
import type { PaperProfile } from './types';
import { applyRows, changedKeys, combine, EMPTY_DATA, type Answer, type UserData } from './userData';
import { asWork } from './work';

/** Present once this device has met an account, and until sign-out. */
export interface SyncState {
  userId: string;
  cursor: string;
  /** Rows the server has yet to hear about. The number tells a later edit of a row from the one sent. */
  queue: Record<string, number>;
  /** The paper profile this device had before the account's replaced it, until the reader chooses. */
  deviceProfile: PaperProfile | null;
}

/**
 * The one writer of user data. Browser storage is the truth and every tab shares it, so each
 * change starts by picking up what another tab did. While an account is attached, each change
 * also records which rows it touched, in the same step.
 */
export interface UserStore {
  get(): UserData;
  sync(): SyncState | null;
  subscribe(fn: () => void): () => void;
  /** A change by the reader. */
  edit(fn: (data: UserData) => UserData): void;
  /** Join this device's data with the account's, given in full. */
  adopt(userId: string, account: Answer): void;
  /** Take in the server's answer. `sent` is the part of the queue the request carried. */
  receive(userId: string, answer: Answer, sent: Record<string, number>): void;
  /** Settle the paper profile question, for the device's or the account's. */
  chooseProfile(device: boolean): void;
  /** Take the user's data off this device. */
  clear(): void;
  /** Pick up what another tab stored. */
  refresh(): void;
}

const OWN_KEYS = [KEYS.follows, KEYS.work, KEYS.paper, KEYS.sync];

function asSync(raw: unknown): SyncState | null {
  const s = raw as Partial<SyncState> | null | undefined;
  if (typeof s?.userId !== 'string' || typeof s.cursor !== 'string' || typeof s.queue !== 'object' || s.queue === null) return null;
  return { userId: s.userId, cursor: s.cursor, queue: s.queue, deviceProfile: s.deviceProfile ? asProfile(s.deviceProfile) : null };
}

const stored = (): string => {
  try {
    return JSON.stringify(OWN_KEYS.map((k) => localStorage.getItem(k)));
  } catch {
    return '';
  }
};

export function createUserStore(): UserStore {
  let data: UserData;
  let sync: SyncState | null;
  let seen: string;
  const listeners = new Set<() => void>();

  const load = (): void => {
    data = {
      follows: read(KEYS.follows, (raw) => asFollows(raw, read(KEYS.saved, asSaved))),
      work: read(KEYS.work, (raw) => asWork(raw, read(KEYS.papers, asPapers))),
      paper: read(KEYS.paper, asProfile),
    };
    sync = read(KEYS.sync, asSync);
    seen = stored();
  };

  const save = (nextData: UserData, nextSync: SyncState | null): void => {
    data = nextData;
    sync = nextSync;
    // The queue first: if the page dies in between, a row is sent again rather than forgotten.
    if (sync) write(KEYS.sync, sync);
    write(KEYS.follows, data.follows);
    write(KEYS.work, data.work);
    write(KEYS.paper, data.paper);
    seen = stored();
    listeners.forEach((fn) => fn());
  };

  const refresh = (): void => {
    if (stored() === seen) return;
    load();
    listeners.forEach((fn) => fn());
  };

  const enqueue = (queue: Record<string, number>, keys: string[]): Record<string, number> => {
    const next = Math.max(0, ...Object.values(queue)) + 1;
    return { ...queue, ...Object.fromEntries(keys.map((k) => [k, next])) };
  };

  const edit = (fn: (data: UserData) => UserData): void => {
    refresh();
    const after = fn(data);
    const keys = changedKeys(data, after);
    if (keys.length) save(after, sync && { ...sync, queue: enqueue(sync.queue, keys) });
  };

  load();
  // Ids made while converting older data must not be made again on the next load.
  save(data!, sync!);

  return {
    get: () => data,
    sync: () => sync,
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    edit,
    adopt(userId, answer) {
      refresh();
      const account = applyRows(EMPTY_DATA, { ...answer, full: true }, new Set());
      const both = combine(data, account);
      save(both.data, { userId, cursor: answer.cursor, queue: enqueue({}, changedKeys(account, both.data)), deviceProfile: both.deviceProfile });
    },
    receive(userId, answer, sent) {
      refresh();
      if (sync?.userId !== userId) return;
      const queue = Object.fromEntries(Object.entries(sync.queue).filter(([k, n]) => sent[k] !== n));
      save(applyRows(data, answer, new Set(Object.keys(queue))), { ...sync, cursor: answer.cursor, queue });
    },
    chooseProfile(device) {
      refresh();
      const mine = sync?.deviceProfile;
      if (!sync || !mine) return;
      save(data, { ...sync, deviceProfile: null });
      if (device) edit((d) => ({ ...d, paper: mine }));
    },
    clear() {
      try {
        // The older copies too, or the next load would convert them all over again.
        [...OWN_KEYS, KEYS.saved, KEYS.papers].forEach((k) => localStorage.removeItem(k));
      } catch {
        /* storage unavailable, so nothing was kept */
      }
      data = EMPTY_DATA;
      sync = null;
      seen = stored();
      listeners.forEach((fn) => fn());
    },
    refresh,
  };
}
