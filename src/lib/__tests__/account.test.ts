import { describe, expect, it } from 'vitest';
import { displayName, loginProblem, parseConfig } from '../account';

const url = 'https://abc.supabase.co';

describe('account configuration', () => {
  it('is off unless the address, the key and a provider are all set', () => {
    expect(parseConfig({})).toBeNull();
    expect(parseConfig({ VITE_SUPABASE_URL: '', VITE_SUPABASE_KEY: '', VITE_AUTH_PROVIDERS: '' })).toBeNull();
    expect(parseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: 'k' })).toBeNull();
    expect(parseConfig({ VITE_SUPABASE_URL: url, VITE_AUTH_PROVIDERS: 'github' })).toBeNull();
    expect(parseConfig({ VITE_SUPABASE_URL: 'not a url', VITE_SUPABASE_KEY: 'k', VITE_AUTH_PROVIDERS: 'github' })).toBeNull();
  });

  it('reads the providers it knows, in the order given', () => {
    expect(parseConfig({ VITE_SUPABASE_URL: url, VITE_SUPABASE_KEY: 'k', VITE_AUTH_PROVIDERS: ' google, github,myspace,google' })).toEqual({
      url, key: 'k', providers: ['google', 'github'],
    });
  });

  it('allows test passwords only against a local server', () => {
    const providers = { VITE_SUPABASE_KEY: 'k', VITE_AUTH_PROVIDERS: 'password' };
    expect(parseConfig({ ...providers, VITE_SUPABASE_URL: url })).toBeNull();
    expect(parseConfig({ ...providers, VITE_SUPABASE_URL: 'http://localhost.evil.test' })).toBeNull();
    expect(parseConfig({ ...providers, VITE_SUPABASE_URL: 'http://127.0.0.1:54321' })?.providers).toEqual(['password']);
  });
});

it('names a user the way the database does, never by email', () => {
  expect(displayName({ full_name: 'Ann', user_name: 'ann1' })).toBe('Ann');
  expect(displayName({ full_name: '', user_name: 'ann1' })).toBe('ann1');
  expect(displayName({ email: 'ann@example.test' })).toBe('Account');
});

it('never repeats what the address says about a failed login', () => {
  const said = (q: string) => loginProblem([new URLSearchParams(q)]);
  expect(said('view=papers')).toBeNull();
  expect(said('error=access_denied&error_description=Call+0800+now')).toBe('Access was not allowed.');
  expect(said('error=x&error_description=Call+0800+now')).not.toContain('0800');
});
