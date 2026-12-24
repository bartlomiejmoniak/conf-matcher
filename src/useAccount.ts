import { useEffect, useMemo, useRef, useState } from 'react';
import { connect, loginProblem, parseConfig, type Account, type AccountUser, type Presence, type Provider } from './lib/account';
import { createSync, Offline, type SyncStatus } from './lib/sync';
import type { UserStore } from './lib/userStore';

const RETURN = 'cg.return';
const config = parseConfig(import.meta.env);
const redirectProblem = config && returnFromProvider();

export interface AccountState {
  providers: Provider[];
  presence: 'loading' | 'unavailable' | Presence;
  user: AccountUser | null;
  status: SyncStatus;
  /** Why the last sign-in did not complete. */
  problem: string | null;
  signIn: (provider: Exclude<Provider, 'password'>) => Promise<void>;
  signInWithPassword: (email: string, password: string) => Promise<void>;
  syncNow: () => Promise<void>;
  /** Whether everything on this device has reached the server. */
  settled: () => boolean;
  /** False when changes could not be sent, in which case nothing happened unless `anyway`. */
  signOut: (anyway?: boolean) => Promise<boolean>;
  /** Throws when the server could not be told, in which case nothing happened. */
  signOutEverywhere: () => Promise<void>;
  download: () => Promise<void>;
  deleteAccount: () => Promise<void>;
}

/** Null when no project is configured, and then nothing here runs. */
export function useAccount(store: UserStore): AccountState | null {
  const [presence, setPresence] = useState<AccountState['presence']>('loading');
  const [status, setStatus] = useState<SyncStatus>('synced');
  const [problem, setProblem] = useState<string | null>(redirectProblem);
  const account = useRef<Account | null>(null);

  const sync = useMemo(
    () =>
      createSync({
        store,
        send: (...request) => (account.current ? account.current.send(...request) : Promise.reject(new Offline())),
        isCurrent: async (who) => (await account.current?.isCurrent(who)) ?? false,
      }),
    [store]
  );

  useEffect(() => {
    if (!config) return;
    let live = true;

    // The client repeats itself whenever the tab regains focus, so only a change of user counts.
    let userId: string | null = null;
    const onPresence = (p: Presence) => {
      if (!live) return;
      const next = typeof p === 'object' ? p.user.id : null;
      if (next === null) sync.stop();
      else if (next !== userId) void sync.signedIn(next);
      userId = next;
      setPresence(p);
    };
    connect(config, onPresence).then(
      (a) => { if (live) account.current = a; },
      () => live && setPresence('unavailable')
    );

    const unsubscribe = sync.subscribe(() => setStatus(sync.status()));
    const onVisibility = () => (document.hidden ? sync.hidden() : sync.visible());
    const onOnline = () => (userId ? sync.online() : void account.current?.recover().catch(() => undefined));
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', sync.hidden);
    window.addEventListener('online', onOnline);
    return () => {
      live = false;
      sync.stop();
      unsubscribe();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', sync.hidden);
      window.removeEventListener('online', onOnline);
    };
  }, [sync]);

  if (!config) return null;
  const user = typeof presence === 'object' ? presence.user : null;

  const leave = async () => {
    sync.stop();
    // First, in case the page closes while the server is told; and again, for anything another tab put back.
    store.clear();
    await account.current?.signOut();
    store.clear();
  };

  return {
    providers: config.providers,
    presence,
    user,
    status,
    problem,
    async signIn(provider) {
      setProblem(null);
      sessionStorage.setItem(RETURN, location.hash);
      await account.current?.signIn(provider).catch(() => setProblem('The login service could not be reached. Try again.'));
    },
    async signInWithPassword(email, password) {
      setProblem(null);
      await account.current?.signInWithPassword(email, password).catch(() => setProblem('The test account was refused.'));
    },
    syncNow: () => sync.syncNow(),
    settled: () => sync.status() === 'synced',
    async signOut(anyway = false) {
      if (!anyway) {
        await sync.syncNow();
        if (sync.status() !== 'synced') return false;
      }
      await leave();
      return true;
    },
    async signOutEverywhere() {
      await account.current!.signOutEverywhere();
      await leave();
    },
    async download() {
      await sync.syncNow();
      const { cursor: _cursor, full: _full, ...rows } = await account.current!.send(user!.id, null, {}, null);
      const file = new Blob([JSON.stringify({ account: user, ...rows }, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(file);
      a.download = 'confgraph-data.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    },
    async deleteAccount() {
      await account.current!.deleteAccount();
      await leave();
    },
  };
}

/**
 * Back from a login provider: put the reader on the view they left, and say so if it refused,
 * which it marks in the query, the hash or both. Runs once, as the page
 * loads and before the app reads its hash.
 */
function returnFromProvider(): string | null {
  const url = new URL(location.href);
  const inHash = new URLSearchParams(url.hash.slice(1));
  const why = loginProblem([url.searchParams, inHash]);
  if (why) {
    for (const k of ['error', 'error_code', 'error_description']) url.searchParams.delete(k);
    if (inHash.has('error')) url.hash = '';
  }
  try {
    url.hash ||= sessionStorage.getItem(RETURN) ?? '';
    sessionStorage.removeItem(RETURN);
  } catch {
    /* storage unavailable: the reader lands on Browse */
  }
  if (url.href !== location.href) history.replaceState(null, '', url);
  return why;
}
