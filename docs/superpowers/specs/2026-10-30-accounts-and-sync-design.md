# Accounts and sync — design

Spec 1 of the [roadmap](2026-10-30-roadmap.md). Revised 2026-12-23. Status: approved 2026-12-23 with
three changes, now included: shared short names, what Follow follows, and lighter sync.

Lines marked **(my call)** were not decided by the maintainer; correct any that are wrong.

## Intent

Researchers track conferences and the papers they send to them. Today that work lives in one
browser. An account lets it follow them across devices, and is what the later pieces (deadline
contributions, lab sharing, calendar feeds) attach to.

**Goals**
- Sign in, and see the same followed conferences and papers on every device when the app is opened there.
- Someone who never signs in keeps today's app, unchanged.
- Follow a conference across years, not only one year's edition.
- Everything is built and tested before any outside login provider is set up.

**Later, not here:** contributing deadlines, reputation and ORCID linking (spec 2), the API and
MCP server (spec 3), sharing (spec 4), calendar feeds and payment (spec 5), public profiles,
Apple sign-in, magic links.

**It has failed if** a user's tracked work is lost or shown to someone else, or if browsing
starts to depend on the user database being up.

## Decisions taken

| Decision | Choice |
|---|---|
| Where accounts live | Supabase free tier, EU region. The VPS keeps the side services. |
| Sign-in | GitHub and Google, **configured last**. No magic link or Apple in the first version. |
| Domain | A custom domain will be used; the name is still open. |
| Following | From an edition's page, that edition. From a series' page, the series. |
| Sync | As few server requests as possible, accepting that a second open device may lag. |
| Audience | A small group first. Public launch waits for a privacy notice and tested deletion. |

## Approaches considered

1. **Supabase (chosen).** Login, Postgres and per-user access rules in one free service, with no
   server of ours in the path. Cost: an outside dependency, and free projects pause after 7 idle days.
2. **Everything on the VPS.** No outside dependency. Cost: login code, backups, patching and
   uptime become the maintainer's job, for the one kind of data users cannot afford to lose.
3. **Firebase.** Good login, but its document database suits papers, submissions and later lab
   sharing poorly, and is hard to leave.

## Data model

### Venues gain a series

A new file, `data/series.json`, lists each conference series: a permanent `id`, its short `name`
("ICLR") and its `fullName`. Every record in `venues.json` names its series in `seriesId`, and
`npm run validate` rejects an unknown series or two records with the same series and year.

**Shared short names.** Different conferences do use the same acronym: ICIS is both the
International Conference on Information Systems, already in the index, and an IEEE/ACIS
conference on computer and information science. So the name is never the identity:
- The `id` is unique and hidden from readers. The first series in takes the plain one (`icis`);
  a later one gets a longer one (`icis-computing`). Nothing is ever renamed.
- When two series share a short name, **both** must carry a `distinguisher`, and the interface shows
  it everywhere: "ICIS 2026 (information systems)". Neither gets the bare name for being first.
  Validation fails until both have one.

### User data

| Table | Columns |
|---|---|
| `profiles` | `id` → auth user, `display_name`, `avatar_url` |
| `follows` | `user_id`, `kind` (`series` or `edition`), `target_id`; key is all three |
| `papers` | `id`, `user_id`, `title`; key is user and id |
| `submissions` | `id`, `user_id`, `paper_id` → papers, `venue_id`, `stage`, `outcome`, `note` |
| `paper_profile` | `user_id`, `data` (topics, target tiers, ready-by date) |

- `follows`, `papers`, `submissions` and `paper_profile` also carry `updated_at`, set by the
  server, and all but `paper_profile`, which is never deleted, carry `deleted_at`.
- `submissions` also carries `created_at`, which orders a paper's history.
- Access rules on every table: a user reaches only their own rows. `submissions` must also point
  at a paper of the same user.
- Venue ids are plain text, because venues are not in the database. An id that leaves the index
  is kept and shown as "not in the index".
- Theme, timeline window and cost inputs stay on the device.

The browser stores the same shapes: `cg.follows`, and `cg.work` as `{ papers, submissions }`.
Data already in a browser converts on first load: saved venues become edition follows, and papers
use the permanent ids added on `claude/review-fixes`. The old keys are left untouched as a backup.

## Following

What is followed depends on where the user is:
- **An edition** (its row in Browse, or its page): Follow means that year only.
- **A series page** (new, `#view=series&sid=iclr`): Follow means every year. The page lists the
  editions in the index, newest first. The edition page links to it.

When an edition's cycle is closed, its page and watchlist row point to the series page, because
the next edition is the useful thing to follow by then.

A followed series shows the edition with the next open deadline, or the most recent edition when
none is open. If that edition is also followed on its own, the watchlist shows one row. An
earlier edition with a paper at it keeps its row, since its decision may still be to come. A
submission always belongs to one edition.

## Sync

The browser copy stays the one the interface reads and writes. A sync module mirrors it when
someone is signed in and does nothing otherwise.

- **One request does everything.** A single database function takes the queued changes and returns
  the rows changed since this device last asked. No open connections and no polling.
- **When it runs:** on sign-in, on opening the app, 30 s after the last edit, when the tab is
  hidden, and on reconnecting. Returning to a tab checks only if the last check was over 15
  minutes ago. A "Sync now" button in the header, beside the sync state, forces it.
- **Nothing is lost by waiting:** a change stays queued in the browser until the server confirms it,
  and a row with a queued change keeps the local version.
- **Nothing is applied twice:** each request carries an id the server remembers. One whose answer was
  lost is sent again under the same id, so it cannot undo what another device did in between.
- **The cost:** two devices open side by side can differ for up to 15 minutes.
- **The load:** about 5 small requests per visit, so 10,000 daily users come to 50,000 a day, under
  one a second on average. Venue data never touches this path; it stays static files.
- **Two devices edit the same row:** the last change to *reach the server* wins. An old offline
  edit can therefore overwrite a newer one; for one person's own rows that is accepted.
- **Deletions** are marked, not removed, so other devices learn of them. Marks are purged after
  90 days. A device away for longer refetches everything and drops local rows the server no
  longer has, except those still queued.

**First sign-in with data in the browser:** follows and papers are combined with the account's;
two papers with the same title become one. If both sides have a paper profile, the account's is
kept and a notice offers "use this device's instead".

**Sign-out** sends anything queued, then clears the user's data from the device. If sending
fails, it warns first.

## Interface

Modernist system, both themes.

- **Header:** a "Sign in" button after the theme toggle; the display name once signed in.
- **Sign-in panel:** one button per enabled provider, what gets synced, and that it is optional.
- **Names:** every conference has a full name, shown with the short one wherever it is listed.
- **Sync state,** in the header with the "Sync now" button: "Synced", "Syncing", "Not synced yet", "Offline, changes saved on this device", or "Sync failed" with a retry.
- **Account page** (`#view=account`): display name, linked providers, "Download my data" (JSON) and
  "Delete account", confirmed by typing the display name.
- "Stored in this browser only" on the Watchlist and Papers pages changes when signed in.

If Supabase is down or paused the app keeps working from the browser copy and says "Offline".

## Building before the logins exist

- Configuration is three public build values: the Supabase URL, its public key, and the list of
  enabled providers. With none set, no sign-in appears and the site is exactly today's.
- Development and tests use Supabase running locally, with email-and-password test accounts that
  exist only there.
- Going live is configuration: create the EU project, apply the migrations, then enable GitHub,
  then Google. No code changes.
- Secret keys go only into the Supabase dashboard, never into the repository or a chat.

## Build order

1. Series, follows, and papers separated from submissions. Useful without accounts, and ships
   alone. [Plan](../plans/2026-12-23-series-follows-submissions.md).
2. Database migrations and access rules, tested locally.
3. Sync module.
4. Sign-in panel, account page, export and deletion; hidden until configured.
5. Hosted Supabase project, domain, GitHub login. The small group starts here.
6. Google login, privacy notice and a deletion test on the live project, then public launch.

## Operations

- A weekly VPS job queries the project, which stops the free tier pausing it, and stores a
  database dump on the VPS, since the free tier has no restore.
- 500 MB and 50,000 monthly users are far beyond the first group's needs.

## Testing

- **Unit, written first:** conversion of old browser data, follow resolution, merging, the queue,
  deletion marks and the 90-day case.
- **Request count:** a visit with ten edits in a row and three tab switches makes no more than three requests.
- **Access rules, against local Supabase:** user A cannot read, change or delete user B's rows in
  any table, or attach a submission to B's paper; a signed-out caller gets nothing.
- **In a browser:** two sessions staying in step, offline edits, first sign-in with existing data,
  sign-out leaving nothing behind, deletion, both themes.
- The build with no Supabase configuration still passes and shows no sign-in.

## Left to the builder

File layout, the exact queue format, SQL details, and wording not quoted above.

## Afterwards: more precise deadlines

A separate small change, not part of this spec. Deadlines now close at the end of their day in
their own timezone. To go further, a deadline gains an optional `time` ("17:00") and accepts
named timezones ("America/New_York"), which handle daylight saving. It is filled only where the
CFP states it, and the contribution add-on should capture it from the start.
