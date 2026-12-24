import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { Offline } from './sync';
import type { Answer, Changes } from './userData';

/**
 * The one module that talks to Supabase. Its client is a separate download, fetched only when a
 * project is configured, so a build without one carries and requests nothing.
 */
const PROVIDERS = ['github', 'google', 'password'] as const;
export type Provider = (typeof PROVIDERS)[number];

export interface AccountConfig {
  url: string;
  /** The project's public key. Access rules in the database are what protect the data. */
  key: string;
  providers: Provider[];
}

export interface AccountUser {
  id: string;
  name: string;
  providers: string[];
}

export function parseConfig(env: Record<string, string | undefined>): AccountConfig | null {
  const { VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: key, VITE_AUTH_PROVIDERS: wanted } = env;
  if (!url || !key || !wanted || !URL.canParse(url)) return null;
  const local = ['localhost', '127.0.0.1'].includes(new URL(url).hostname);
  const providers = [...new Set(wanted.split(',').map((p) => p.trim()))]
    .flatMap((p) => PROVIDERS.find((known) => known === p) ?? [])
    .filter((p) => p !== 'password' || local);
  return providers.length ? { url, key, providers } : null;
}

/** Same order as `create_profile` in the database. */
export function displayName(meta: Record<string, unknown>): string {
  return [meta.full_name, meta.name, meta.user_name].find((n): n is string => typeof n === 'string' && n !== '') ?? 'Account';
}

const SESSION = 'cg.auth';
const PATIENCE = 20_000;
/** Browsers cap what a closing page may still send, in bytes. */
const KEEPALIVE_LIMIT = 60_000;

/** What went wrong with a login, in our words: the page's address carries the provider's, and anyone can write a link. */
export function loginProblem(params: URLSearchParams[]): string | null {
  const codes = params.flatMap((p) => p.getAll('error'));
  if (codes.length === 0) return null;
  return codes.includes('access_denied') ? 'Access was not allowed.' : 'Something went wrong on the way. Try again.';
}

/** `away` has a saved session that could not be confirmed, which is what being offline looks like. */
export type Presence = { user: AccountUser } | 'away' | 'out';

export type Account = Awaited<ReturnType<typeof connect>>;

export async function connect(config: AccountConfig, onPresence: (p: Presence) => void) {
  const { createClient } = await import('@supabase/supabase-js');
  const client: SupabaseClient = createClient(config.url, config.key, {
    // PKCE returns in the query string. The other flow uses the hash, which holds the app's own state.
    auth: { flowType: 'pkce', storageKey: SESSION },
    global: {
      fetch: (input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(PATIENCE) }),
    },
  });

  const describe = (u: User): AccountUser => ({
    id: u.id,
    name: displayName(u.user_metadata),
    providers: (u.app_metadata.providers as string[] | undefined) ?? [],
  });

  /** At hand, so a closing page can send without waiting for the client to look it up. */
  let held: Session | null = null;

  const hasSession = (): boolean => {
    try {
      return localStorage.getItem(SESSION) !== null;
    } catch {
      return false;
    }
  };

  const forget = (): void => {
    held = null;
    try {
      localStorage.removeItem(SESSION);
    } catch {
      /* storage unavailable, so nothing was kept */
    }
    onPresence('out');
  };

  // With the server unreachable the client retries for half a minute before it says anything.
  const slow = setTimeout(() => onPresence(hasSession() ? 'away' : 'out'), 3000);

  // Calling the client from inside this callback would deadlock it, hence the timeout.
  client.auth.onAuthStateChange((_event, session) => {
    clearTimeout(slow);
    held = session;
    setTimeout(() => onPresence(session ? { user: describe(session.user) } : hasSession() ? 'away' : 'out'), 0);
  });

  return {
    /** Leaves the page; the provider sends the reader back to it. */
    async signIn(provider: Exclude<Provider, 'password'>): Promise<void> {
      const { error } = await client.auth.signInWithOAuth({ provider, options: { redirectTo: location.origin + location.pathname } });
      if (error) throw error;
    },

    /** Local test accounts: the first use of an address creates it. */
    async signInWithPassword(email: string, password: string): Promise<void> {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (!error) return;
      const created = await client.auth.signUp({ email, password, options: { data: { full_name: email.split('@')[0] } } });
      if (created.error) throw created.error;
    },

    /** Offline, the server cannot be told, but this device still has to forget the session. */
    async signOut(): Promise<void> {
      await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
      forget();
    },

    /** Ends every session of this account, here included. Unlike `signOut`, it means nothing unless the server heard. */
    async signOutEverywhere(): Promise<void> {
      const { error } = await client.auth.signOut({ scope: 'global' });
      if (error) throw new Error(error.message);
      forget();
    },

    /** After being away: confirm the session again. The client also does so by itself, about once a minute. */
    async recover(): Promise<void> {
      const { data } = await client.auth.getSession();
      if (data.session) onPresence({ user: describe(data.session.user) });
    },

    async isCurrent(who: string): Promise<boolean> {
      const { data } = await client.auth.getSession();
      return data.session?.user.id === who;
    },

    /** The `sync` database function, called directly so that nothing comes between a closing page and its request. */
    async send(who: string, since: string | null, changes: Changes, batch: string | null): Promise<Answer> {
      const fresh = held && (held.expires_at ?? 0) * 1000 > Date.now() + 10_000;
      const session = fresh ? held : (await client.auth.getSession()).data.session;
      if (!session) throw new Offline();
      if (session.user.id !== who) throw new Error('someone else is signed in');

      const body = JSON.stringify({ since, changes, batch });
      const response = await fetch(`${config.url.replace(/\/$/, '')}/rest/v1/rpc/sync`, {
        method: 'POST',
        headers: { apikey: config.key, authorization: `Bearer ${session.access_token}`, 'content-type': 'application/json' },
        body,
        keepalive: document.hidden && new TextEncoder().encode(body).length < KEEPALIVE_LIMIT,
        signal: AbortSignal.timeout(PATIENCE),
      }).catch((e: unknown) => { throw new Offline(String(e)); });
      // A paused or restarting project answers with a 5xx.
      if (response.status >= 500) throw new Offline();
      if (!response.ok) {
        const { code } = (await response.json().catch(() => ({}))) as { code?: string };
        // Ended from another device, or 90 days old. What is waiting stays here for the next sign-in.
        if (code === 'PT401') {
          await client.auth.signOut({ scope: 'local' }).catch(() => undefined);
          forget();
        }
        throw new Error(`sync refused: ${response.status} ${code ?? ''}`);
      }
      return (await response.json()) as Answer;
    },

    async deleteAccount(): Promise<void> {
      const { error } = await client.rpc('delete_account');
      if (error) throw new Error(error.message);
    },
  };
}
