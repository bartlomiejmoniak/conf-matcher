# Browser Extension Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Chrome, Edge and Firefox extension that reads the open conference page on the device and exports user-confirmed changes.

**Architecture:** A self-contained `capturePage()` runs in the page and returns a `Snapshot`. Pure modules turn it into an `Extraction`, pick a venue, and build rows and a proposal. A React popup shows them. The only background code re-applies Chrome's icon rules after an update.

**Tech Stack:** TypeScript, React 19 and Vite from the repo root. New dev dependencies: `jsdom`, `@types/chrome`, `@fontsource/archivo`.

**Spec:** `docs/superpowers/specs/2026-12-24-browser-extension-design.md`

## Global Constraints

- Permissions: `activeTab`, `scripting`; optional `declarativeContent` (Chrome only). No host permissions.
- CSP: `default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; connect-src 'none'`.
- Everything lives in `extension/`. The site's `test`, `typecheck`, `build` and deploy never run extension code.
- No venue facts in code. Types and helpers come from `src/lib/`, data from `data/`.
- Colours, spaces and fonts from `var(--*)`; radius 0; light and dark checked.
- Fixtures are hand-written and say so.

## Review Focus

1. Struck old date beside the new one: old in `date`, new in `extendedTo`. (Tasks 2, 3)
2. A site's page now describes next year's edition: never compared with this year's record. (Task 3)
3. `Abstract: Jan 20, Paper: Jan 27, 2027` on one line: each date gets its own label. (Task 2)
4. A tab that cannot be read (browser page, PDF, file): a plain message. (Task 5)
5. A page address carrying a session token: cut before export. (Task 4)

---

### Task 1: Capture and workspace

**Files:** `extension/{tsconfig.json,vitest.config.ts}`, `extension/src/capture.ts`, `extension/src/__tests__/capture.test.ts`, `extension/fixtures/*.html`, root `package.json`

**Produces:** `capturePage(): Snapshot`; `Snapshot = { url, title, heading, lang, jsonLd: string[], lines: string[] }`. Struck text sits between `STRUCK_OPEN` (`\uE000`) and `STRUCK_CLOSE` (`\uE001`).

- [ ] Tests: a table row is one line; `dt`+`dd` is one line; `<s>`, `<del>` and CSS `line-through` are marked; scripts, styles and hidden elements are absent; the function still works after `eval('(' + capturePage + ')')`.
- [ ] Run `npm run ext:test`, see it fail, implement, see it pass, commit.

### Task 2: Dates and extraction

**Files:** `extension/src/dates.ts`, `extension/src/extract.ts`, tests beside them

**Produces:**
- `findDates(line: string): FoundDate[]`; `FoundDate = { start, end, iso: string | null, monthDay: string, endIso?: string, struck: boolean, ambiguous?: true }`
- `extract(s: Snapshot, taxonomy: Taxonomy): Extraction`; `Extraction = { deadlines: FoundDeadline[], event, city, country, format, name, unused: { excerpt, reason }[] }`
- `FoundDeadline = { stage: Stage, date: string | null, monthDay, extendedFrom: string | null, extended: boolean, timezone, statedZone: string | null, note: string | null, excerpt, method: 'rule' }`

- [ ] Date tests: `January 20, 2027`, `20 Jan 2027`, `20th January 2027`, `Sept. 5, 2027`, `2027-01-20`, `20.01.2027`, `25/01/2027`; ambiguous `03/04/2027`; year-less `Jan 20`; ranges `June 14-18, 2027`, `31 May – 4 June 2027`; impossible `Feb 30, 2027` ignored.
- [ ] Extraction tests: each stage; label order (`Abstract submission deadline` is abstract, `Paper notification` is notification); two labels on one line; label on the line above; struck and "extended from/to" forms; AoE, UTC-12, UTC, CET; page-wide timezone sentence; workshop and registration dates unused; JSON-LD Event including `@graph` and broken JSON.
- [ ] Fail, implement, pass, commit.

### Task 3: Identify and compare

**Files:** `extension/src/identify.ts`, `extension/src/propose.ts`, tests

**Produces:**
- `knownPages(venues): KnownPage[]`, `KnownPage = { venueId, host, path }`
- `identify(s: Snapshot, venues, series): Match`, `Match = { kind: 'venue', venue, by: 'address' | 'name' } | { kind: 'edition', series, year } | { kind: 'none' }`
- `rowsFor(x: Extraction, venue: Venue | null): Row[]`, `Row = { id, target, label, status: 'same' | 'change' | 'new' | 'correction', from, to, needsYear?, excerpt, method, note, edit }`

- [ ] Identify tests: longest path wins (EAAI over AAAI); www and trailing slash; a shared host does not match another site; acronym alone gives `none`; next year's heading gives `edition`.
- [ ] Row tests: every line of the spec's "Comparing" table, and idempotence: a record holding the page's dates gives only `same`.
- [ ] Fail, implement, pass, commit.

### Task 4: Proposal

**Files:** `extension/src/proposal.ts`, tests

**Produces:** `buildProposal(input): Proposal`, `cleanUrl(url): string`

- [ ] Tests: the export goes into a temp copy of `data/` and the real `scripts/validate.mjs` exits 0; `date` is intact after an extension; `verifiedOn` moves only on full coverage; new records list what is missing and match the schema otherwise; `cleanUrl` drops fragment, credentials, session parts and every parameter outside a short allow-list, and keeps `?id=5`.
- [ ] Fail, implement, pass, commit.

### Task 5: Popup, icon, build

**Files:** `extension/src/{recognise,icon,background}.ts`, `extension/src/popup/*`, `extension/build.mjs`, `extension/README.md`, CI job, root README line

- [ ] Tests: rules cover every known page with and without `www`; Firefox patterns are valid; icon pixels use the given colours; manifests carry exactly the allowed permissions; no remote address is loaded by the built files.
- [ ] Build `extension/dist/{chrome,firefox}`.
- [ ] Drive the Chrome build in Chromium against the fixtures: click through, export, light and dark screenshots, unreadable tab, no network requests.
- [ ] Lint the Firefox build with `web-ext lint`.
- [ ] Site `npm test`, `typecheck`, `validate`, `build` unchanged. Commit.

### Task 6: One independent review, one fix pass, push
