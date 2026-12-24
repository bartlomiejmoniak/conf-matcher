import type { SupabaseClient, User } from '@supabase/supabase-js';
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
/** Browsers cap what a closing page may still send. */
const KEEPALIVE_LIMIT = 60_000;

/** `away` has a saved session that could not be confirmed, which is what being offline looks like. */
export type Presence = { user: AccountUser } | 'away' | 'out';

export type Account = Awaited<ReturnType<typeof connect>>;

export async function connect(config: AccountConfig, onPresence: (p: Presence) => void) {
  const { createClient } = await import('@supabase/supabase-js');
  const client: SupabaseClient = createClient(config.url, config.key, {
    // PKCE returns in the query string. The other flow uses the hash, which holds the app's own state.
    auth: { flowType: 'pkce', storageKey: SESSION },
    global: {
      fetch: (input, init) =>
        fetch(input, {
          ...init,
          signal: init?.signal ?? AbortSignal.timeout(PATIENCE),
          keepalive: document.hidden && String(init?.body ?? '').length < KEEPALIVE_LIMIT,
        }),
    },
  });

  const describe = (u: User): AccountUser => ({
    id: u.id,
    name: displayName(u.user_metadata),
    providers: (u.app_metadata.providers as string[] | undefined) ?? [],
  });

  const hasSession = (): boolean => {
    try {
      return localStorage.getItem(SESSION) !== null;
    } catch {
      return false;
    }
  };

  // With the server unreachable the client retries for half a minute before it says anything.
  const slow = setTimeout(() => onPresence(hasSession() ? 'away' : 'out'), 3000);

  // Calling the client from inside this callback would deadlock it, hence the timeout.
  client.auth.onAuthStateChange((_event, session) => {
    clearTimeout(slow);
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
      try {
        localStorage.removeItem(SESSION);
      } catch {
        /* storage unavailable, so nothing was kept */
      }
      onPresence('out');
    },

    /** After being away: confirm the session again. The client also does so by itself, about once a minute. */
    async recover(): Promise<void> {
      const { data } = await client.auth.getSession();
      if (data.session) onPresence({ user: describe(data.session.user) });
    },

    async send(since: string | null, changes: Changes): Promise<Answer> {
      const { data, error, status } = await client.rpc('sync', { since, changes });
      // 0 is no answer at all; a paused or restarting project answers with a 5xx.
      if (error) throw status === 0 || status >= 500 ? new Offline(error.message) : new Error(error.message);
      return data as Answer;
    },

    async deleteAccount(): Promise<void> {
      const { error } = await client.rpc('delete_account');
      if (error) throw new Error(error.message);
    },
  };
}
