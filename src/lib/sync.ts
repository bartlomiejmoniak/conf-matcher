import { changesFor, type Answer, type Changes } from './userData';
import type { UserStore } from './userStore';

/** The request never got an answer, as opposed to a refusal. */
export class Offline extends Error {}

/** `waiting` has changes to send and will, by itself, within half a minute of the last one. */
export type SyncStatus = 'synced' | 'waiting' | 'syncing' | 'offline' | 'failed';

const AFTER_EDIT = 30_000;
const BETWEEN_CHECKS = 15 * 60_000;
/** The database takes no more in one call. */
const PER_REQUEST = 1000;

interface Options {
  store: UserStore;
  send: (since: string | null, changes: Changes) => Promise<Answer>;
  /** Tabs share one queue, so only one may be sending it. */
  exclusively?: (task: () => Promise<void>) => Promise<void>;
}

async function acrossTabs(task: () => Promise<void>): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.locks) await navigator.locks.request('cg.sync', task);
  else await task();
}

export type Sync = ReturnType<typeof createSync>;

/** Keeps the store and the account in step with as few requests as it can. Browser events are wired up by the caller. */
export function createSync({ store, send, exclusively = acrossTabs }: Options) {
  let user: string | null = null;
  let running: Promise<void> | null = null;
  let problem: 'offline' | 'failed' | null = null;
  let checkedAt = -Infinity;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = store.sync()?.queue;
  const listeners = new Set<() => void>();
  const notify = (): void => listeners.forEach((fn) => fn());

  const isWaiting = (): boolean => Object.keys(store.sync()?.queue ?? {}).length > 0;

  store.subscribe(() => {
    if (store.sync()?.queue === queue) return;
    queue = store.sync()?.queue;
    clearTimeout(timer);
    if (user && isWaiting()) timer = setTimeout(() => void run(), AFTER_EDIT);
    notify();
  });

  async function exchange(who: string): Promise<void> {
    store.refresh();
    // Signed in over someone else's leftovers, after a session ran out. They are not this user's.
    if (store.sync() && store.sync()!.userId !== who) store.clear();

    if (!store.sync()) {
      const account = await send(null, {});
      if (user !== who) return;
      store.adopt(who, account);
      if (!isWaiting()) return;
    }

    // What is waiting now. Anything edited from here on gets its own turn.
    const keys = Object.keys(store.sync()!.queue);
    do {
      const { cursor, queue: current } = store.sync()!;
      const batch = Object.fromEntries(keys.splice(0, PER_REQUEST).filter((k) => k in current).map((k) => [k, current[k]!]));
      const answer = await send(cursor, changesFor(store.get(), Object.keys(batch)));
      if (user !== who) return;
      store.receive(who, answer, batch);
    } while (keys.length && store.sync()?.userId === who);
  }

  function run(): Promise<void> {
    if (!user) return Promise.resolve();
    if (running) return running;
    const who = user;
    clearTimeout(timer);
    running = exclusively(() => exchange(who))
      .then(
        () => { problem = null; checkedAt = Date.now(); },
        (e: unknown) => { problem = e instanceof Offline ? 'offline' : 'failed'; }
      )
      .finally(() => {
        running = null;
        // Someone else signed in meanwhile and was told to wait for this one.
        if (user && user !== who) void run();
        notify();
      });
    notify();
    return running;
  }

  return {
    signedIn(userId: string): Promise<void> {
      user = userId;
      return run();
    },
    stop(): void {
      user = null;
      problem = null;
      clearTimeout(timer);
      notify();
    },
    syncNow: run,
    hidden(): void { if (isWaiting()) void run(); },
    visible(): void { if (Date.now() - checkedAt > BETWEEN_CHECKS) void run(); },
    online(): void { if (problem || isWaiting()) void run(); },
    status(): SyncStatus {
      if (running) return 'syncing';
      return problem ?? (isWaiting() ? 'waiting' : 'synced');
    },
    subscribe(fn: () => void): () => void {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
}
