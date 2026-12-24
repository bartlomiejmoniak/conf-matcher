import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSync, Offline } from '../sync';
import { createUserStore } from '../userStore';
import type { UserData } from '../userData';
import { toggleFollow } from '../follows';
import { fakeServer, fakeStorage } from './fakes';

const MINUTE = 60_000;
const follow = (id: string) => (d: UserData): UserData => ({ ...d, follows: toggleFollow(d.follows, { kind: 'series', targetId: id }) });
const ids = (d: UserData) => d.follows.map((f) => f.targetId).sort();

let server: ReturnType<typeof fakeServer>;
beforeEach(() => { vi.useFakeTimers(); server = fakeServer(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

/** Each device has its own storage, so the global is swapped before every step on it. */
function device() {
  const storage = fakeStorage();
  const on = <T>(fn: () => T): T => { vi.stubGlobal('localStorage', storage); return fn(); };
  const store = on(createUserStore);
  const session = { user: null as string | null };
  const sync = createSync({ store, send: (_who, s, c, b) => server.send(s, c, b), isCurrent: async (who) => session.user === who });
  return {
    store,
    sync,
    edit: (id: string) => on(() => store.edit(follow(id))),
    signIn: (user: string) => on(() => { session.user = user; return sync.signedIn(user); }),
    session,
    now: () => on(() => sync.syncNow()),
    on,
  };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

describe('when it asks the server', () => {
  it('makes at most three requests for a visit of ten edits and three tab switches', async () => {
    const d = device();
    await d.signIn('ann');
    server.requests = 0;

    await d.signIn('ann'); // opening the app again
    for (let i = 0; i < 10; i++) { d.edit(`c${i}`); await vi.advanceTimersByTimeAsync(2000); }
    for (let i = 0; i < 3; i++) { d.sync.hidden(); await settle(); await vi.advanceTimersByTimeAsync(MINUTE); d.sync.visible(); await settle(); }
    expect(server.requests).toBeLessThanOrEqual(3);
    expect(ids(await server.data())).toHaveLength(10);
  });

  it('sends 30 seconds after the last edit', async () => {
    const d = device();
    await d.signIn('ann');
    server.requests = 0;
    d.edit('a');
    expect(d.sync.status()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(20_000);
    d.edit('b');
    await vi.advanceTimersByTimeAsync(29_000);
    expect(server.requests).toBe(0);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(server.requests).toBe(1);
    expect(d.sync.status()).toBe('synced');
  });

  it('checks on return only after 15 minutes', async () => {
    const d = device();
    await d.signIn('ann');
    server.requests = 0;
    await vi.advanceTimersByTimeAsync(14 * MINUTE);
    d.sync.visible();
    await settle();
    expect(server.requests).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    d.sync.visible();
    await settle();
    expect(server.requests).toBe(1);
  });

  it('does nothing before sign-in or after stopping', async () => {
    const d = device();
    d.edit('a');
    d.sync.hidden();
    await d.now();
    await d.signIn('ann');
    d.sync.stop();
    server.requests = 0;
    d.edit('b');
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(server.requests).toBe(0);
  });
});

describe('nothing is lost', () => {
  it('brings two devices together, deletions included', async () => {
    const [a, b] = [device(), device()];
    a.edit('iclr');
    b.edit('icml');
    await a.signIn('ann');
    await b.signIn('ann');
    await a.now();
    expect(ids(a.store.get())).toEqual(['iclr', 'icml']);
    a.edit('icml');
    await a.now();
    await b.now();
    expect(ids(b.store.get())).toEqual(['iclr']);
  });

  it('adds nothing on a second sign-in', async () => {
    const d = device();
    d.edit('iclr');
    await d.signIn('ann');
    server.requests = 0;
    await d.signIn('ann');
    expect(server.requests).toBe(1);
    expect(ids(await server.data())).toEqual(['iclr']);
  });

  it('keeps edits made offline and sends them on reconnecting', async () => {
    const d = device();
    await d.signIn('ann');
    server.fail = new Offline();
    d.edit('iclr');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(d.sync.status()).toBe('offline');
    server.fail = null;
    d.sync.online();
    await settle();
    expect(d.sync.status()).toBe('synced');
    expect(ids(await server.data())).toEqual(['iclr']);
  });

  it('signs in offline and catches up later', async () => {
    const d = device();
    d.edit('iclr');
    server.fail = new Offline();
    await d.signIn('ann');
    expect(d.sync.status()).toBe('offline');
    server.fail = null;
    d.sync.online();
    await settle();
    expect(ids(await server.data())).toEqual(['iclr']);
  });

  it('keeps the queue when the server refuses', async () => {
    const d = device();
    await d.signIn('ann');
    d.edit('iclr');
    server.fail = new Error('500');
    await d.now();
    expect(d.sync.status()).toBe('failed');
    server.fail = null;
    await d.now();
    expect(ids(await server.data())).toEqual(['iclr']);
  });

  it('keeps an edit made while a request is under way, and sends it next', async () => {
    const d = device();
    await d.signIn('ann');
    d.edit('iclr');
    server.during = () => d.edit('icml');
    await d.now();
    expect(ids(d.store.get())).toEqual(['iclr', 'icml']);
    expect(d.sync.status()).toBe('waiting');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(ids(await server.data())).toEqual(['iclr', 'icml']);
  });

  it('does not repeat an edit that arrived over a newer one from elsewhere', async () => {
    const [laptop, phone] = [device(), device()];
    await laptop.signIn('ann');
    await phone.signIn('ann');
    laptop.edit('iclr'); // follows it
    server.loseAnswer = true;
    await laptop.now();
    server.loseAnswer = false;
    await phone.now();
    phone.edit('iclr'); // sees it, and stops following
    await phone.now();
    await laptop.now();
    expect(ids(await server.data())).toEqual([]);
    expect(ids(laptop.store.get())).toEqual([]);
  });

  it('still sends what changed after the lost answer', async () => {
    const d = device();
    await d.signIn('ann');
    d.edit('iclr');
    server.loseAnswer = true;
    await d.now();
    server.loseAnswer = false;
    d.edit('iclr');
    d.edit('icml');
    await d.now();
    expect(ids(await server.data())).toEqual(['icml']);
    expect(d.sync.status()).toBe('synced');
  });

  it('asks before the page is gone when hidden, without waiting for anything', async () => {
    const d = device();
    await d.signIn('ann');
    d.edit('iclr');
    server.requests = 0;
    d.sync.hidden();
    expect(server.requests).toBe(1); // already, in the same turn
    await settle();
  });

  it('keeps waiting changes through an expired session', async () => {
    const d = device();
    await d.signIn('ann');
    d.edit('iclr');
    d.sync.stop();
    d.edit('icml');
    await d.signIn('ann');
    expect(ids(await server.data())).toEqual(['iclr', 'icml']);
  });

  it('sends more than a thousand changes in several calls', async () => {
    const d = device();
    d.on(() => d.store.edit((x) => ({ ...x, follows: Array.from({ length: 2500 }, (_, i) => ({ kind: 'series' as const, targetId: `c${i}` })) })));
    await d.signIn('ann');
    expect(server.requests).toBe(4); // one to read the account, three to send
    expect((await server.data()).follows).toHaveLength(2500);
  });
});

it('serves someone who signs in while the last request of another is under way', async () => {
  const d = device();
  await d.signIn('ann');
  d.edit('iclr');
  const late = d.now();
  d.sync.stop();
  d.on(() => d.store.clear());
  server = fakeServer();
  void d.signIn('bob');
  await late;
  await settle();
  expect(d.store.sync()?.userId).toBe('bob');
  expect(d.store.get().follows).toEqual([]);
});

it('leaves the store alone in a tab that missed someone else signing in', async () => {
  const d = device();
  await d.signIn('ann');
  // Another tab signs ann out and bob in; this one still believes in ann.
  d.on(() => { d.store.clear(); d.store.adopt('bob', { full: true, cursor: '0', follows: [], papers: [], submissions: [], paper_profile: null }); d.edit('icml'); });
  d.session.user = 'bob';
  server.requests = 0;
  await d.now();
  expect(server.requests).toBe(0);
  expect(d.store.sync()).toMatchObject({ userId: 'bob', queue: { 'follow:series:icml': 1 } });

  // Nor does it bring ann's data back after a sign-out.
  d.on(() => d.store.clear());
  d.session.user = null;
  await d.now();
  expect(d.store.sync()).toBeNull();
});

it('hands nothing of one user to the next', async () => {
  const d = device();
  await d.signIn('ann');
  d.edit('iclr');
  d.sync.stop();
  server = fakeServer(); // bob's account
  await d.signIn('bob');
  expect(d.store.get().follows).toEqual([]);
  expect((await server.data()).follows).toEqual([]);
});
