import { applyRows, EMPTY_DATA, type Answer, type Changes, type UserData } from '../userData';

/** A localStorage that tests can hand to several "tabs". */
export function fakeStorage(seed: Record<string, unknown> = {}) {
  const items = new Map(Object.entries(seed).map(([k, v]) => [k, JSON.stringify(v)]));
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}

/** The `sync` database function, reduced to what the client can see. The real one has its own tests. */
export function fakeServer() {
  type Row = { table: 'follows' | 'papers' | 'submissions' | 'paper_profile'; row: Record<string, unknown>; at: number };
  const rows = new Map<string, Row>();
  const batches = new Set<string>();
  let clock = 0;

  const server = {
    requests: 0,
    fail: null as Error | null,
    /** The change arrives, the answer does not. */
    loseAnswer: false,
    /** Runs while a request is on its way back. */
    during: null as (() => void) | null,
    async send(since: string | null, changes: Changes, batch: string | null = null): Promise<Answer> {
      server.requests += 1;
      if (server.fail) throw server.fail;
      const repeated = batch !== null && batches.has(batch);
      if (batch) batches.add(batch);
      for (const table of repeated ? [] : (['follows', 'papers', 'submissions'] as const)) {
        for (const row of changes[table] ?? []) {
          const r = row as unknown as Record<string, unknown>;
          rows.set(`${table}/${r.kind ?? ''}/${r.id ?? r.target_id}`, { table, row: { deleted: false, ...r }, at: ++clock });
        }
      }
      if (changes.paper_profile && !repeated) rows.set('profile', { table: 'paper_profile', row: { ...changes.paper_profile }, at: ++clock });
      const cursor = String(clock);
      const pick = (table: Row['table']) =>
        [...rows.values()].filter((r) => r.table === table && (since === null ? !r.row.deleted : r.at > +since)).map((r) => r.row);
      const answer = {
        full: since === null,
        cursor,
        follows: pick('follows'),
        papers: pick('papers'),
        submissions: pick('submissions'),
        paper_profile: pick('paper_profile')[0] ?? null,
      } as unknown as Answer;
      await Promise.resolve();
      if (server.loseAnswer) throw new Error('timeout');
      server.during?.();
      server.during = null;
      return answer;
    },
    async data(): Promise<UserData> {
      const n = server.requests;
      const answer = await server.send(null, {});
      server.requests = n;
      return applyRows(EMPTY_DATA, answer, new Set());
    },
  };
  return server;
}
