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
  /** Sends as `who` or not at all. The request must leave before anything is awaited: the page may be closing. */
  send: (who: string, since: string | null, changes: Changes, batch: string | null) => Promise<Answer>;
  /** Whether `who` is still the one signed in, by what all tabs share rather than what this one remembers. */
  isCurrent: (who: string) => Promise<boolean>;
  /** Tabs share one queue, so only one may be sending it. */
  exclusively?: (task: () => Promise<void>) => Promise<void>;
}

async function acrossTabs(task: () => Promise<void>): Promise<void> {
  if (typeof navigator !== 'undefined' && navigator.locks) await navigator.locks.request('cg.sync', task);
  else await task();
}

export type Sync = ReturnType<typeof createSync>;

/** Keeps the store and the account in step with as few requests as it can. Browser events are wired up by the caller. */
export function createSync({ store, send, isCurrent, exclusively = acrossTabs }: Options) {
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
    if (user !== who) return;
    store.refresh();

    if (store.sync()?.userId !== who) {
      // The device holds nobody's data, or someone else's. If this tab merely missed a sign-out or
      // another sign-in, that data is not its to touch. Otherwise it is left from an expired session.
      if (!(await isCurrent(who))) {
        if (user === who) user = null;
        return;
      }
      store.refresh();
      if (store.sync() && store.sync()!.userId !== who) store.clear();
      if (!store.sync()) {
        const account = await send(who, null, {}, null);
        if (user !== who) return;
        store.adopt(who, account);
        if (!isWaiting()) return;
      }
    }

    // What is waiting now. Anything edited from here on gets its own turn.
    const due = store.sync()!.queue;
    const remains = (): boolean => Object.entries(store.sync()?.queue ?? {}).some(([k, n]) => due[k] === n);
    do {
      const batch = store.prepare(due, PER_REQUEST);
      const answer = await send(who, store.sync()!.cursor, batch ? changesFor(store.get(), Object.keys(batch.rows)) : {}, batch?.id ?? null);
      if (user !== who) return;
      store.receive(who, answer, batch);
    } while (store.sync()?.userId === who && remains());
  }

  /** `closing` skips the queue between tabs: waiting for a turn could outlast the page, and a batch sent twice counts once. */
  function run(closing = false): Promise<void> {
    if (!user) return Promise.resolve();
    if (running) return running;
    const who = user;
    clearTimeout(timer);
    running = (closing ? exchange(who) : exclusively(() => exchange(who)))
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
    syncNow: () => run(),
    hidden(): void { if (isWaiting()) void run(true); },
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
