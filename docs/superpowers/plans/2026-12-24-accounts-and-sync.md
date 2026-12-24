# Accounts and Sync Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Someone can sign in and find the same follows, papers and paper profile on every device, with nothing changed for anyone who does not.

**Architecture:** One Postgres function takes a device's queued changes and returns the rows changed since it last asked. In the browser, a React-free store is the only writer of user data and records which rows changed; a sync engine sends those rows and merges what comes back. Sign-in and account screens sit on top and exist only when a Supabase address is configured.

**Tech Stack:** Supabase (Postgres 17, Auth, PostgREST), pgTAP, `@supabase/supabase-js` 2 loaded on demand, React 19, vitest.

**Spec:** [accounts and sync](../specs/2026-10-30-accounts-and-sync-design.md), build steps 2–4. Steps 5–6 are configuration by the maintainer.

## Global Constraints

- With no configuration the build passes, makes no request to Supabase and shows no sign-in.
- Build values: `VITE_SUPABASE_URL`, `VITE_SUPABASE_KEY`, `VITE_AUTH_PROVIDERS` (comma-separated: `github`, `google`; `password` is for local use only).
- No secret key in the repository. `src/lib/` stays React-free. Design tokens only, both themes.
- Venue facts never go to the database; venue and series ids are plain text there.
- Theme, timeline window and cost inputs never leave the device.
- Header states, verbatim: "Synced", "Syncing", "Offline, changes saved on this device", "Sync failed". The button reads "Sync now".

## Review Focus

1. The tab is stale, or two tabs are open: a sync from one must not undo what the other did. (Task 2)
2. An edit is made while a sync request is in flight: it survives and is sent next time. (Tasks 2, 3)
3. Someone else signs in on a device still holding the last person's data: nothing crosses over. (Task 3)
4. The session expires while changes are queued: they stay, and go out after signing in again. (Task 3)
5. Two devices change the same paper in opposite ways, one deleting it and one sending it somewhere: the submission keeps its paper. (Task 1)

---

### Task 1: Database, access rules and the sync function

**Files:**
- Create: `supabase/config.toml`, `supabase/migrations/20261224000000_accounts.sql`, `supabase/tests/accounts.test.sql`
- Modify: `.github/workflows/ci.yml` (a `database` job: `supabase db start`, `supabase test db`)

**Interfaces, produced:**
- `sync(since timestamptz, changes jsonb) returns jsonb`. `changes`: `{follows: [{kind, target_id, deleted}], papers: [{id, title, deleted}], submissions: [{id, paper_id, venue_id, stage, outcome, note, created_at, deleted}], paper_profile: object | absent}`. Result: the same lists, plus `cursor` (an opaque string) and `full` (true when the answer is everything, so rows it lacks are gone).
- `delete_account()`. Table `profiles(id, display_name, avatar_url)`, filled when a user is created.

**Decisions:** keys are `(user_id, id)` with text ids, so one user's ids can never collide with or reveal another's, and `(user_id, paper_id)` references the same user's paper. `sync` runs with the caller's rights, so access rules apply inside it. It takes a lock per user and stamps rows with `clock_timestamp()` under it, so a cursor never skips a row. `since` null or over 90 days old gives a full answer. Each call purges the caller's marks over 90 days old. Text longer than its limit is cut, so an oversized note cannot block every later sync: titles 500, notes 10,000, other fields 200. At most 1,000 changes a call and 5,000 rows a table per user.

- [ ] **Step 1: Write the failing pgTAP tests:** for each table, B sees none of A's rows and cannot insert, update or delete them; a submission cannot name another user's paper; a signed-out caller can neither read nor call `sync` or `delete_account`; `sync` returns a sent row, then nothing for the returned cursor; a deletion is returned as `deleted` to an older cursor; a cursor 91 days old gives `full` and marks that old are gone; a live submission revives its deleted paper; removing the last submission removes the paper; a submission without its paper arriving first still saves; a 10,001-character note is cut; `delete_account` removes every row of A and none of B; a new user gets a profile without their email in it.
- [ ] **Step 2: Run** `supabase test db`. Expected: FAIL, relation does not exist.
- [ ] **Step 3: Write the migration.** Revoke everything from `anon` and `public`, then grant only what is used.
- [ ] **Step 4: Run again.** Expected: PASS. **Step 5: Commit** `Add the accounts database and its access rules`

### Task 2: One store for user data, with a queue of changes

**Files:**
- Create: `src/lib/userData.ts`, `src/lib/userStore.ts`; tests beside the others
- Modify: `src/App.tsx`, `src/lib/storage.ts` (`KEYS.sync = 'cg.sync'`)

**Interfaces, produced:**
- `interface UserData { follows: Follow[]; work: Work; paper: PaperProfile }`
- `changedKeys(before: UserData, after: UserData): string[]`, keys being `follow:<kind>:<id>`, `paper:<id>`, `submission:<id>`, `profile`
- `changesFor(data: UserData, keys: string[]): Changes`, a key with no row meaning deleted
- `applyRows(data: UserData, answer: Answer, pending: Set<string>): UserData`
- `combine(local: UserData, account: UserData): { data: UserData; deviceProfile: PaperProfile | null }`
- `createUserStore(storage: Storage): UserStore` with `get()`, `subscribe(fn)`, `edit(fn)`, `sync()` (a `SyncState { userId, cursor, queue: Record<string, number>, deviceProfile } | null`), `setSync(s)`, `receive(answer, sent)`, `clear()`, `refresh()`

- [ ] **Step 1: Write the failing tests:** each change yields exactly its keys; a pending row keeps its local version while others take the server's; a full answer drops unlisted rows except pending ones; `combine` joins same-titled papers under the account's id, moves their submissions, drops exact duplicate submissions and keeps the account's profile when both exist; nothing is queued while signed out; an edit made after sending stays queued; an edit in a second store over the same storage is seen by the first before its next edit; legacy keys convert once; `clear` leaves no user data, including the legacy keys.
- [ ] **Steps 2–4: Run (FAIL), implement, run (PASS)**, wire `App` through `useSyncExternalStore`, full suite and typecheck.
- [ ] **Step 5: Commit** `Keep user data in one store that knows what changed`

### Task 3: Sync engine

**Files:** Create `src/lib/sync.ts`, `src/lib/account.ts` (config, lazy client, sign-in, sign-out, export, delete); tests.

**Interfaces, produced:**
- `createSync({ store, send, now, online }): Sync` with `signedIn(userId)`, `edited()`, `hidden()`, `visible()`, `online()`, `syncNow(): Promise<void>`, `stop()`, `status(): SyncStatus`, `subscribe(fn)`
- `type SyncStatus = 'synced' | 'waiting' | 'syncing' | 'offline' | 'failed'`
- `send(since: string | null, changes: Changes): Promise<Answer>`; a network failure throws `Offline`

- [ ] **Step 1: Write the failing tests** with fake timers and an in-memory server: a visit of open, ten edits and three tab switches makes at most 3 requests; an edit sends after 30 s; hiding sends queued work at once and nothing when the queue is empty; showing checks only after 15 minutes; two devices converge; an offline edit goes out on reconnecting; an edit during a request is kept and sent next; a failed send keeps the queue; first sign-in combines and a second adds nothing; another user signing in uploads none of the last one's rows; over 1,000 changes go in several calls.
- [ ] **Steps 2–4: Run (FAIL), implement, run (PASS).**
- [ ] **Step 5: Commit** `Sync user data when someone is signed in`

### Task 4: Sign-in, sync state and account page

**Files:**
- Create: `src/components/AccountBar.tsx`, `src/components/SignIn.tsx`, `src/views/Account.tsx`, `src/useAccount.ts` (a hook, so outside `src/lib/`); `.env.example`
- Modify: `src/App.tsx`, `src/lib/urlState.ts`, `src/lib/types.ts`, `src/views/Watchlist.tsx`, `src/views/Papers.tsx`, `docs/DEPLOYMENT.md`, `README.md`, `CLAUDE.md`, `.github/workflows/deploy.yml` (pass the three values from repository variables)

- [ ] **Step 1: Failing tests** for `parseConfig` (nothing set, unknown provider dropped, `password` refused unless the address is local) and the `account` view in the hash.
- [ ] **Step 2: Build the screens.** Sign-in panel: one button per provider, what syncs, that it is optional. Account page: name, linked providers, "Download my data", "Delete account" confirmed by typing the display name, "Sign out". Sign-out sends first and warns when it cannot. The profile notice offers "Use this device's instead". OAuth uses PKCE, because the hash is the app's own.
- [ ] **Step 3: Check in Chromium against a local Supabase,** both themes: two browsers in step, offline edits, first sign-in with existing data, sign-out leaving nothing behind, deletion, and the unconfigured build unchanged.
- [ ] **Step 4: Commit** `Add sign-in and the account page`
