# Series, Follows and Submissions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let people follow a conference series or a single edition, and give each paper its own submission history, all in the browser with no account.

**Architecture:** `data/series.json` becomes a fourth data file, joined onto venues at load. Two pure modules, `follows.ts` and `work.ts`, replace the saved-id list and the venue-keyed paper store. Shapes match the database tables of the spec so that sync can mirror them later.

**Tech Stack:** React 19, Vite, TypeScript, vitest, Ajv. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-10-30-accounts-and-sync-design.md` ("Data model", "Following", build step 1)

**Base:** a new branch `claude/series-and-follows` from `claude/review-fixes`, with `claude/review-report` merged in for the docs.

## Global Constraints

- No venue facts in code; every series name comes from `data/`.
- Ids are permanent: no existing venue id changes, and series ids are never renamed.
- Every colour, space and font from `var(--*)`; radius 0; check both themes.
- Storage keys: `cg.follows` and `cg.work` are new; `cg.saved` and `cg.papers` are read once and never written again or deleted.
- `src/lib/` stays free of React. Anything read from storage goes through a shape check.
- Each task ends with `npm test`, `npm run typecheck` and `npm run validate` passing.

## Review Focus

1. A browser holding old `cg.saved` and `cg.papers` opens the new version: everything appears, once, and a reload adds nothing. (Tasks 3, 4)
2. A followed or submitted-to venue has left the index: it is reported, not dropped. (Tasks 3, 4)
3. A series whose editions are all closed: it still shows, using the newest edition. (Task 3)
4. The same edition is followed directly and through its series: one row, and Remove clears both. (Task 3)
5. Two series share a short name in different letter case ("ICIS", "icis"): still a clash. (Task 1)

---

### Task 1: Series data and its validation

**Files:**
- Create: `data/series.json`, `data/series.schema.json`, `scripts/checks/series.mjs`
- Modify: `data/venues.json`, `data/venue.schema.json`, `scripts/validate.mjs`, `scripts/build-venues.mjs`, `DATA_GUIDE.md`, `docs/SCHEMA_CHANGES.md`
- Test: `src/lib/__tests__/seriesData.test.ts`

**Interfaces:**
- Produces: `data/series.json` as `{ "series": [{ "id", "name", "fullName", "distinguisher"? }] }`; required `seriesId` on every venue; `checkSeries(series: object[], venues: object[]): string[]`, returning error messages.

- [ ] **Step 1: Write the failing tests** for `checkSeries`, using small fixtures:

```ts
const icis = { id: 'icis', name: 'ICIS', fullName: 'International Conference on Information Systems' };
const other = { id: 'icis-computing', name: 'icis', fullName: 'Computer and Information Science' };
const edition = (id: string, seriesId: string) => ({ id, seriesId });

it('accepts one series with one edition a year', () =>
  expect(checkSeries([icis], [edition('icis-2026', 'icis'), edition('icis-2027', 'icis')])).toEqual([]));
it('rejects a shared short name unless both carry a distinguisher', () => {
  expect(checkSeries([icis, other], [])).toHaveLength(2);
  expect(checkSeries([{ ...icis, distinguisher: 'information systems' }, other], [])).toHaveLength(1);
});
it('rejects two shared names with the same distinguisher', () =>
  expect(checkSeries([{ ...icis, distinguisher: 'x' }, { ...other, distinguisher: 'X' }], [])).toHaveLength(1));
it('rejects a duplicate series id, an unknown seriesId and two editions in one year', () => {
  expect(checkSeries([icis, icis], [])[0]).toMatch(/duplicate/);
  expect(checkSeries([icis], [edition('iclr-2027', 'iclr')])[0]).toMatch(/iclr/);
  expect(checkSeries([icis], [edition('icis-2026', 'icis'), edition('icis-b-2026', 'icis')])[0]).toMatch(/2026/);
});
```

- [ ] **Step 2: Run** `npx vitest run src/lib/__tests__/seriesData.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `checkSeries`.** The edition year is the trailing year of the venue id. Duplicate ids are reported once and skipped by the name check. Call it from `validate.mjs`, and validate `series.json` against its schema (all fields strings, `distinguisher` optional, id matching `ID_FORMAT`).
- [ ] **Step 4: Generate the data once** with a throwaway script. `seriesId` is the venue id without its year. `name` is the venue name without its edition suffix, and `fullName` is the venue's without an ordinal ("28th "). Then review all rows by hand. These need care: `ijcai` is "IJCAI" (the 2026 edition is joint with ECAI), `aaai` and `eaai` drop "-26/-27", `hicss` drops "-60", `icpr` drops "(Virtual)", `www` is "TheWebConf".
- [ ] **Step 5: Add `seriesId`** as required in `venue.schema.json`, and make `build-venues.mjs` emit it. Document both files and the clash rule in `DATA_GUIDE.md` and `SCHEMA_CHANGES.md`.
- [ ] **Step 6: Run** `npm test && npm run validate`. Expected: PASS, `60 venues · 0 error(s)`. `git diff data/venues.json` shows only added `seriesId` lines.
- [ ] **Step 7: Commit** `Add conference series to the data`

### Task 2: Load series and show distinguishers

**Files:**
- Create: `src/lib/series.ts`
- Modify: `src/lib/types.ts`, `src/lib/data.ts`, `src/lib/matching.ts`, `src/App.tsx`
- Test: `src/lib/__tests__/series.test.ts`, `src/lib/__tests__/matching.test.ts`

**Interfaces:**
- Consumes: `data/series.json`, `Venue.seriesId`.
- Produces:
  - `interface Series { id: string; name: string; fullName: string; distinguisher?: string }`; `LoadedData.series: Series[]`
  - `seriesLabel(s: Series): string`
  - `editionsOf(seriesId: string, views: VenueView[]): VenueView[]`, newest year first
  - `currentEdition(editions: VenueView[]): VenueView | null`
  - `toView(venue, taxonomy, paper, hostName, now?, series?: Series)`

- [ ] **Step 1: Write the failing tests:**

```ts
expect(seriesLabel(icis)).toBe('ICIS');
expect(seriesLabel({ ...icis, distinguisher: 'information systems' })).toBe('ICIS (information systems)');
expect(editionsOf('x', [x2026, y2027, x2027]).map((v) => v.id)).toEqual(['x-2027', 'x-2026']);
expect(currentEdition([x2028Undated, x2027Open, x2026Open])!.id).toBe('x-2026'); // soonest open deadline
expect(currentEdition([x2027Closed, x2026Closed])!.id).toBe('x-2027');           // none open: newest
expect(currentEdition([])).toBeNull();
// matching.test.ts
expect(toView(venue({ name: 'ICIS 2026' }), taxonomy, paper(), null, today, distinguished).name).toBe('ICIS 2026 (information systems)');
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** `toView` puts the distinguisher into `VenueView.name`, so every view and the calendar file show it with no further change. "Newest" uses `editionYear`. `App` passes the series in, and host names use the same label.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `Load series and tell apart the ones that share a name`

### Task 3: Follows and the series page

**Files:**
- Create: `src/lib/follows.ts`, `src/views/Series.tsx`
- Modify: `src/lib/storage.ts`, `src/lib/urlState.ts`, `src/lib/types.ts` (`View` gains `'series'`), `src/App.tsx`, `src/views/shared.ts`, `src/views/Watchlist.tsx`, `src/views/Papers.tsx`, `src/views/Detail.tsx`, `src/components/ResultRow.tsx`
- Test: `src/lib/__tests__/follows.test.ts`, `src/lib/__tests__/urlState.test.ts`

**Interfaces:**
- Consumes: `editionsOf`, `currentEdition`, `seriesLabel`.
- Produces:
  - `interface Follow { kind: 'series' | 'edition'; targetId: string }`
  - `isFollowing(follows: Follow[], f: Follow): boolean`, `toggleFollow(follows: Follow[], f: Follow): Follow[]`
  - `asFollows(raw: unknown, legacySaved: string[]): Follow[]`
  - `watchRows(follows: Follow[], views: VenueView[]): { rows: { venue: VenueView; via: Follow[] }[]; missing: Follow[] }`
  - `UrlState.seriesId: string | null`, hash key `sid`; `KEYS.follows = 'cg.follows'`
  - `ViewProps`: `follows`, `toggleFollow(f)` and `openSeries(id)` replace `saved` and `toggleSaved`

- [ ] **Step 1: Write the failing tests:**

```ts
const ed = (targetId: string): Follow => ({ kind: 'edition', targetId });
const se = (targetId: string): Follow => ({ kind: 'series', targetId });

it('converts saved venues once, when nothing newer is stored', () => {
  expect(asFollows(undefined, ['a-2026'])).toEqual([ed('a-2026')]);
  expect(asFollows([], ['a-2026'])).toEqual([]); // emptied on purpose stays empty
});
it('drops malformed and repeated follows', () =>
  expect(asFollows([ed('a-2026'), ed('a-2026'), { kind: 'x', targetId: 'b' }, null], [])).toEqual([ed('a-2026')]));
it('resolves a series to its current edition, merging a direct follow', () => {
  const { rows } = watchRows([ed('x-2027'), se('x')], [x2026Closed, x2027Open]);
  expect(rows).toEqual([{ venue: x2027Open, via: [ed('x-2027'), se('x')] }]);
});
it('keeps a fully closed series on the list', () =>
  expect(watchRows([se('x')], [x2026Closed]).rows[0]!.venue.id).toBe('x-2026'));
it('reports what has left the index', () =>
  expect(watchRows([ed('gone-2026'), se('gone')], []).missing).toEqual([ed('gone-2026'), se('gone')]));
// urlState.test.ts: view 'series' with seriesId 'iclr' survives a round trip
```

- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `follows.ts`, the storage key and the URL state.**
- [ ] **Step 4: Build `Series.tsx`:** label, full name, a primary "Follow every year" / "Following every year" button, and the editions newest first, each with `CountdownRail`, `DeadlineLine` and a link to its page. An unknown id gets an `EmptyState`.
- [ ] **Step 5: Change the existing views.**
  - Browse row and edition page: "Save" becomes "Follow" / "Following", for that edition.
  - Edition page: a ghost button "All {name} editions". When `cycleClosed`, a line under the buttons reads "This cycle is closed. Follow the series to catch the next one."
  - Watchlist: rows from `watchRows`; a "Every year" pill where `via` has a series; the same closed-cycle line on edition-only rows; Remove clears everything in `via`; `missing` feeds the existing "not in the current index" note.
  - Papers: the "Also send it to" options come from `watchRows`.
- [ ] **Step 6: Run** `npm test && npm run typecheck`, then check in Chromium in both themes: seed `cg.saved` with two venues, open, reload (two rows, not four), follow a series from its page, remove it.
- [ ] **Step 7: Commit** `Follow a series or a single edition`

### Task 4: Papers with a submission history

**Files:**
- Create: `src/lib/work.ts`
- Modify: `src/lib/types.ts`, `src/lib/storage.ts`, `src/App.tsx`, `src/views/shared.ts`, `src/views/Papers.tsx`, `src/views/Watchlist.tsx`, `src/components/PaperEditor.tsx`, `README.md`, `CLAUDE.md`, `HANDOFF.md`
- Reduce: `src/lib/papers.ts` to `asPapers` and the `PaperStore` type, which the conversion still needs
- Test: `src/lib/__tests__/work.test.ts`; keep the `asPapers` cases in `papers.test.ts`

**Interfaces:**
- Consumes: `asPapers(raw: unknown): PaperStore`.
- Produces:
  - `interface Paper { id: string; title: string }`
  - `interface Submission { id: string; paperId: string; venueId: string; stage: string; outcome: string; note: string; createdAt: string | null }`
  - `interface Work { papers: Paper[]; submissions: Submission[] }`; `KEYS.work = 'cg.work'`
  - `asWork(raw: unknown, legacy: PaperStore): Work`
  - `addSubmission(work, venueId, taxonomy, paperId?: string): Work`, which creates an untitled paper when `paperId` is omitted
  - `updateSubmission(work, id, patch: Partial<Pick<Submission, 'stage' | 'outcome' | 'note'>>): Work`
  - `renamePaper(work, paperId, title): Work`, `mergeSameTitle(work, paperId): Work`, `removeSubmission(work, id): Work`
  - `submissionsAt(work, venueId): Submission[]`
  - `history(work): { paper: Paper; submissions: Submission[] }[]`

- [ ] **Step 1: Write the failing tests,** one per behaviour:
  - `asWork(undefined, legacy)` with one paper at two venues gives 1 paper and 2 submissions, keeping their ids, with `createdAt` null.
  - `asWork({ papers: [], submissions: [] }, legacy)` stays empty.
  - `asWork` on `null`, `'x'`, `[]` and `{ papers: null }` with an empty legacy store equals `{ papers: [], submissions: [] }`.
  - `asWork` with a submission whose paper is missing keeps it, under an untitled paper with that id.
  - `addSubmission` with a `paperId` leaves `papers` unchanged; without one it adds a paper. `createdAt` is an ISO timestamp.
  - `renamePaper` changes one title and no submission.
  - `mergeSameTitle` moves submissions to the earlier paper, ignoring case and outer spaces, and never merges untitled papers.
  - `removeSubmission` of a paper's last submission removes the paper too.
  - `history` lists titled papers first, alphabetically; within one, submissions run oldest first with null `createdAt` leading.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement `work.ts`,** moving `newId` into it, and wire `App` to `cg.work`.
- [ ] **Step 4: Change the views.** `PaperEditor` takes `paper`, `submission`, `onTitle`, `onTitleDone`, `onChange` and `onRemove`. In Papers, an open paper shows its title field once, above its submissions in history order, each naming its venue and, when known, the date it was added.
- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run build`. Then check in Chromium in both themes: seed the pre-id shape of `cg.papers`, open, reload (no duplicates), type a title without losing focus, mark one Rejected, send the paper to a second venue, and see both in order.
- [ ] **Step 6: Update the docs** for the new keys, files and views.
- [ ] **Step 7: Commit** `Give each paper a submission history`
