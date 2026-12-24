import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createUserStore } from '../userStore';
import { EMPTY_DATA, type Answer, type UserData } from '../userData';
import { toggleFollow, type Follow } from '../follows';
import { fakeStorage } from './fakes';

let storage: ReturnType<typeof fakeStorage>;
const use = (seed = {}) => vi.stubGlobal('localStorage', (storage = fakeStorage(seed)));
beforeEach(() => use());
afterEach(() => vi.unstubAllGlobals());

const series = (targetId: string): Follow => ({ kind: 'series', targetId });
const follow = (id: string) => (d: UserData): UserData => ({ ...d, follows: toggleFollow(d.follows, series(id)) });
const answer = (over: Partial<Answer> = {}): Answer => ({ full: false, cursor: '1', follows: [], papers: [], submissions: [], paper_profile: null, ...over });

describe('the user data store', () => {
  it('converts what earlier versions stored, once', () => {
    const paper = { title: 'X', stage: 'Submitted', outcome: 'Pending', note: '' };
    use({ 'cg.saved': ['a-2026'], 'cg.papers': { 'a-2026': [paper] } });
    const first = createUserStore().get();
    expect(first.follows).toEqual([{ kind: 'edition', targetId: 'a-2026' }]);
    expect(first.work.papers).toHaveLength(1);
    expect(createUserStore().get()).toEqual(first);
    expect(storage.getItem('cg.saved')).toBe('["a-2026"]');
  });

  it('queues nothing while signed out', () => {
    const store = createUserStore();
    store.edit(follow('iclr'));
    expect(store.sync()).toBeNull();
    expect(storage.getItem('cg.sync')).toBeNull();
  });

  it('queues edits once signed in, and across a reload', () => {
    const store = createUserStore();
    store.adopt('ann', answer());
    store.edit(follow('iclr'));
    expect(Object.keys(createUserStore().sync()!.queue)).toEqual(['follow:series:iclr']);
  });

  it('queues what the account does not have yet when signing in', () => {
    const store = createUserStore();
    store.edit(follow('iclr'));
    store.edit(follow('icml'));
    store.adopt('ann', answer({ full: true, follows: [{ kind: 'series', target_id: 'iclr', deleted: false }] }));
    expect(Object.keys(store.sync()!.queue)).toEqual(['follow:series:icml']);
  });

  it('keeps an edit queued if it was made after the request left', () => {
    const store = createUserStore();
    store.adopt('ann', answer());
    store.edit(follow('iclr'));
    const sent = { ...store.sync()!.queue };
    store.edit(follow('iclr')); // changed their mind mid-request
    store.receive('ann', answer({ follows: [{ kind: 'series', target_id: 'iclr', deleted: false }] }), { id: 'x', rows: sent });
    expect(store.get().follows).toEqual([]);
    expect(Object.keys(store.sync()!.queue)).toEqual(['follow:series:iclr']);
    store.receive('ann', answer({ cursor: '2' }), { id: 'y', rows: { ...store.sync()!.queue } });
    expect(store.sync()).toMatchObject({ cursor: '2', queue: {} });
  });

  it('ignores an answer for someone who has left', () => {
    const store = createUserStore();
    const late = answer({ follows: [{ kind: 'series', target_id: 'iclr', deleted: false }] });
    store.adopt('ann', answer());
    store.clear();
    store.receive('ann', late, { id: 'x', rows: {} });
    store.adopt('bob', answer());
    store.receive('ann', late, { id: 'x', rows: {} });
    expect(store.get().follows).toEqual([]);
  });

  it('gives the account back a title it had lost', () => {
    const store = createUserStore();
    store.edit((d) => ({ ...d, work: { papers: [{ id: 'p', title: 'Graph' }], submissions: [] } }));
    store.adopt('ann', answer());
    store.receive('ann', answer(), { id: 'x', rows: { ...store.sync()!.queue } });
    store.receive('ann', answer({ papers: [{ id: 'p', title: '' }] }), { id: 'y', rows: {} });
    expect(store.get().work.papers).toEqual([{ id: 'p', title: 'Graph' }]);
    expect(Object.keys(store.sync()!.queue)).toEqual(['paper:p']);
  });

  it('sees what another tab did before changing anything', () => {
    const [one, two] = [createUserStore(), createUserStore()];
    one.edit(follow('iclr'));
    two.edit(follow('icml'));
    expect(two.get().follows.map((f) => f.targetId)).toEqual(['iclr', 'icml']);
    const heard = vi.fn();
    one.subscribe(heard);
    one.refresh();
    expect(one.get()).toEqual(two.get());
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('leaves nothing of the user behind, older copies included', () => {
    use({ 'cg.saved': ['a-2026'], 'cg.papers': {}, 'cg.theme': 'dark' });
    const store = createUserStore();
    store.adopt('ann', answer());
    store.clear();
    expect([...storage.items.keys()]).toEqual(['cg.theme']);
    expect(createUserStore().get()).toEqual(EMPTY_DATA);
  });

  it('does not let another tab convert the older copies again halfway through', () => {
    use({ 'cg.papers': { 'a-2026': [{ title: 'X', stage: '', outcome: '', note: '' }] } });
    const [one, two] = [createUserStore(), createUserStore()];
    one.adopt('ann', answer());
    const remove = storage.removeItem;
    storage.removeItem = (k) => { remove(k); two.refresh(); }; // the other tab hears of each key in turn
    one.clear();
    expect(two.get()).toEqual(EMPTY_DATA);
  });

  it('works without storage', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error(); }, setItem: () => { throw new Error(); }, removeItem: () => { throw new Error(); } });
    const store = createUserStore();
    store.edit(follow('iclr'));
    store.edit(follow('icml'));
    expect(store.get().follows).toHaveLength(2);
  });
});
