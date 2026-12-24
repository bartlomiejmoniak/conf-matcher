import { useState, type FormEvent, type ReactNode } from 'react';
import type { AccountState } from '../useAccount';
import type { PaperProfile } from '../lib/types';
import type { Provider } from '../lib/account';
import { SmallLabel } from '../components/Bits';

const PROVIDER_NAMES: Record<string, string> = { github: 'GitHub', google: 'Google', email: 'a test password' };

interface Props {
  account: AccountState;
  /** Changes from a session that ran out, still on this device. Null when it holds no account's data. */
  unsent: number | null;
}

/** Sign-in while signed out, the account itself once signed in. */
export default function Account({ account, unsent }: Props) {
  return (
    <div className="cg-in" style={{ maxWidth: '60ch', padding: '28px 0' }}>
      {account.user ? <SignedIn account={account} /> : <SignedOut account={account} unsent={unsent} />}
    </div>
  );
}

function SignedOut({ account, unsent }: Props) {
  const { presence, providers, problem } = account;
  if (presence === 'loading') return <p className="cg-muted cg-pulse">Checking whether you are signed in…</p>;
  if (presence === 'away') {
    return (
      <>
        <p>You are offline. Changes are saved on this device and will be sent when you reconnect.</p>
        <Forget account={account} unsent={unsent ?? 0} />
      </>
    );
  }

  return (
    <>
      <h1 style={{ fontSize: 34, letterSpacing: '-0.03em', margin: '0 0 12px' }}>Sign in</h1>
      <p style={{ fontSize: 14, lineHeight: 1.65 }}>
        Signing in is optional. It keeps the conferences you follow, your papers with their submissions, and your paper
        profile the same on every device. Your theme and cost estimates stay on this one.
      </p>
      {!!unsent && (
        <p style={{ fontSize: 14, lineHeight: 1.65 }}>
          Your last session ended with {unsent} {unsent === 1 ? 'change' : 'changes'} not sent. Sign in to the same
          account to send {unsent === 1 ? 'it' : 'them'}; another account replaces what is on this device.
        </p>
      )}
      {problem && <Problem>Sign-in did not complete: {problem}</Problem>}
      {presence === 'unavailable' ? (
        <Problem>Sign-in could not load. Everything else works; reload the page to try again.</Problem>
      ) : (
        <div style={{ display: 'grid', gap: 8, justifyItems: 'start' }}>
          {providers.map((p) => <SignInWith key={p} provider={p} account={account} />)}
        </div>
      )}
      {unsent !== null && <Forget account={account} unsent={unsent} />}
    </>
  );
}

/** On a shared computer, the last person's work must be removable without their login. */
function Forget({ account, unsent }: { account: AccountState; unsent: number }) {
  return (
    <Section title="This device">
      <p>
        This browser still holds the follows and papers of the last account used here.
        {unsent > 0 && ` Removing them loses ${unsent} ${unsent === 1 ? 'change' : 'changes'} not sent yet.`}
      </p>
      <button type="button" className="btn btn-secondary" onClick={() => void account.signOut(true)}>Remove them from this device</button>
    </Section>
  );
}

function SignInWith({ provider, account }: { provider: Provider; account: AccountState }) {
  if (provider === 'password') return <TestSignIn account={account} />;
  return (
    <button type="button" className="btn btn-primary" onClick={() => void account.signIn(provider)}>
      Continue with {PROVIDER_NAMES[provider]}
    </button>
  );
}

/** Local development only: `parseConfig` refuses it for any other server. */
function TestSignIn({ account }: { account: AccountState }) {
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    void account.signInWithPassword(String(form.get('email')), String(form.get('password')));
  };
  return (
    <form onSubmit={submit} style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
      <input className="input" name="email" type="email" required placeholder="Test email" aria-label="Test email" />
      <input className="input" name="password" type="password" required minLength={6} placeholder="Test password" aria-label="Test password" />
      <button type="submit" className="btn btn-primary">Use test account</button>
    </form>
  );
}

function SignedIn({ account }: { account: AccountState }) {
  const user = account.user!;
  const [unsentWarning, setUnsentWarning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const attempt = (what: string, task: () => Promise<unknown>) => async () => {
    setBusy(true);
    setProblem(null);
    try {
      await task();
    } catch {
      setProblem(`${what} did not work. Check your connection and try again.`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <h1 style={{ fontSize: 34, letterSpacing: '-0.03em', margin: '0 0 8px' }}>{user.name}</h1>
      <p className="cg-muted" style={{ fontSize: 13 }}>
        Signed in with {user.providers.map((p) => PROVIDER_NAMES[p] ?? p).join(' and ') || 'an unknown provider'}
      </p>
      {problem && <Problem>{problem}</Problem>}

      <Section title="This device">
        <p>Signing out removes your follows, papers and paper profile from this browser. They stay in your account.</p>
        {unsentWarning && <Problem>Some changes could not be sent. If you sign out now, they are lost.</Problem>}
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={attempt('Signing out', async () => { if (!(await account.signOut(unsentWarning))) setUnsentWarning(true); })}
        >
          {unsentWarning ? 'Sign out and lose them' : 'Sign out'}
        </button>
      </Section>

      <Section title="Every device">
        <p>
          For a device you lost or no longer use. It ends every session, this one included. A device that is signed out this
          way keeps its copy until someone removes it there.
        </p>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={busy}
          onClick={attempt('Signing out everywhere', async () => {
            if (unsentWarning || (await account.syncNow(), account.settled())) await account.signOutEverywhere();
            else setUnsentWarning(true);
          })}
        >
          Sign out everywhere
        </button>
      </Section>

      <Section title="Your data">
        <p>Everything your account holds, as one JSON file.</p>
        <button type="button" className="btn btn-secondary" disabled={busy} onClick={attempt('The download', account.download)}>
          Download my data
        </button>
      </Section>

      <DeleteAccount name={user.name} busy={busy} onDelete={attempt('Deleting the account', account.deleteAccount)} />
    </>
  );
}

function DeleteAccount({ name, busy, onDelete }: { name: string; busy: boolean; onDelete: () => void }) {
  const [typed, setTyped] = useState('');
  return (
    <Section title="Delete account">
      <p>
        This deletes your account and everything in it, here and on the server. It cannot be undone. Type{' '}
        <strong>{name}</strong> to confirm.
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input className="input" value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Type your name to confirm" />
        <button type="button" className="btn btn-primary" disabled={busy || typed.trim() !== name.trim()} onClick={onDelete}>
          Delete account
        </button>
      </div>
    </Section>
  );
}

/** Shown on every page until answered: both sides had a paper profile when this device signed in. */
export function ProfileNotice({ profile, choose }: { profile: PaperProfile; choose: (device: boolean) => void }) {
  const mine = [...profile.topics, ...profile.tiers, ...(profile.readyBy ? [`ready by ${profile.readyBy}`] : [])].join(', ');
  return (
    <div role="status" style={{ background: 'var(--color-surface)', borderBottom: '2px solid var(--color-divider)', padding: '10px 0' }}>
      <div className="cg-shell" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12 }}>
        <span>Your account's paper profile is in use. This device had another: {mine}.</span>
        <button type="button" className="btn btn-secondary" style={{ fontSize: 12 }} onClick={() => choose(true)}>Use this device's instead</button>
        <button type="button" className="btn btn-ghost" style={{ fontSize: 12 }} onClick={() => choose(false)}>Keep the account's</button>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section style={{ borderTop: '2px solid var(--color-divider)', marginTop: 24, paddingTop: 16, fontSize: 13, lineHeight: 1.6 }}>
      <SmallLabel style={{ marginBottom: 6 }}>{title}</SmallLabel>
      {children}
    </section>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return <p role="alert" style={{ fontSize: 13, color: 'var(--color-accent-700)' }}>{children}</p>;
}
