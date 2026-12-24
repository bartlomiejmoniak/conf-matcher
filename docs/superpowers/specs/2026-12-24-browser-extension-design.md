# Browser extension — design (roadmap item 2, first part)

**Status:** decided by the build session under the maintainer's request for autonomy, then adjusted to the
maintainer's guidance of 24 December (marked †). The calls worth checking are under "Calls made".

## Intent

Keep deadlines current without a crawler. Someone already reading a conference page clicks the
Confgraph icon. The extension reads that page on their device, compares it with the Confgraph
record, and shows each difference with the sentence it came from. They tick what is right and
copy or download a proposal.

† **Main job:** updating the dates of conferences already in the index. New conferences come mainly from the
website; the extension can propose one too, behind a quiet button.

**Success:** a maintainer can put the exported record into `data/` and `npm run validate` passes,
and a user can verify that nothing left their machine.

**Non-goals for v1:** sending proposals, accounts, reputation, an AI model, Safari, store publication,
reading PDFs or embedded frames, live sync, topics, rankings and fees.

**Would make it a failure:** a visited address leaving the device; an invented date; a tick the user did not make.

## Privacy

| Promise | What enforces it |
| --- | --- |
| Reads a page only when clicked | `activeTab` and `scripting`; no host permissions and no content scripts |
| Makes no network request | Extension CSP with `default-src 'none'` and `connect-src 'none'`; all data and fonts are bundled |
| Never sees which conference page you are on until you click | The browser does the matching (below) |
| Keeps nothing | No `storage` permission; closing the popup discards everything |

## Two ways in

1. **Click the icon** on any web page.
2. **The icon marks known conference pages.** It lights up; the user still clicks to read.
   - The list is built from `links.cfp` and `links.website` and shipped inside the extension. It updates only with the extension.
   - **Chrome, Edge:** `declarativeContent` with a `SetIcon` action. The browser compares addresses and swaps the icon; no extension code runs and no host permission is needed. It is an optional permission, off until switched on in the popup.
   - **Firefox:** has no `declarativeContent`. `page_action.show_matches` does the same job: Firefox shows an address-bar button on matching pages. It needs no permission. It is fixed in the manifest, so it cannot be switched off from the popup.

`ShowAction` is not used, because it would need the icon disabled everywhere else.

## Approaches

| | Trade-off |
| --- | --- |
| **A. Popup, browser-side matching (chosen)** | Fewest permissions. Closing the popup loses the ticks. |
| B. Side panel with a content script on known sites | Survives clicks on the page, but needs access to those sites and a separate Firefox version. |
| C. Watch tab addresses in the background | Works the same in every browser, but shows the extension all browsing. Ruled out. |

## Reading a page

- `capturePage()` runs once in the page and returns its address, title, main heading, language, JSON-LD and visible text lines. Struck-through text stays marked, because a struck date is how sites show an extension. Table rows and term/definition pairs become one line; merged cells are written out in each row and column they cover.
- **Structured data first:** a schema.org `Event` gives event dates, city, country and format.
- **Then date rules**, † for every deadline the page names, in sentences, lists, cards and tables, including tables with the stages across the top:
  - **For authors** (go into the record): abstract, paper, supplementary, reviews released, rebuttal, notification, camera-ready, author registration.
  - **Others** (saved beside the record): workshop, tutorial, demo, student, award, travel grant, early registration and similar, each under its own name.
  - Only plain wording counts as the main paper deadline. "Artifact submission" keeps the page's own words, and a section or page about workshops names the dates under it.
  - Rounds stay apart: `Paper (cycle 2)`.
  - A date labelled only "deadline" is offered once the reader says which deadline it is.
- **Never guessed:**
  - A date without a year asks the user for the year.
  - `03/04/2027` is reported as ambiguous, not used.
  - A timezone outside `taxonomy.json` becomes `see CFP`, and the page's own wording is shown.
  - The date an extension was announced is not taken for a deadline, and "extended abstract" is not an extension.
  - Anything seen but not used is listed with the reason.

## Which conference

- By address: the longest matching known page.
- By name: a series' **full name** on the page. A short name alone never matches, nor does a name after "in conjunction with", "hosted at" and the like. A name found only in the text needs the short name in the title. Without a year, a name picks no edition.
- An edition year in the title, heading (also `AAAI-28`) or, failing those, the address, that differs from the record selects that year's edition, or proposes a new one.
- The user can always change the choice, or say it is a new conference. A new one needs a full name, and a distinguisher if its short name is taken.

## Comparing

| Page versus record | Proposal |
| --- | --- |
| Same date | Shown as matching, nothing to tick |
| Later | `extendedTo`; `date` untouched |
| Later, but the record is `projected` | Replaces `date`: a guess was never an original |
| Earlier | A correction, labelled as such |
| Author stage not in the record | New entry in date order |
| Other deadline not in the record | Kept in `otherDeadlines`, outside `record` |
| Record has several rounds | Matched by round name or exact date; otherwise not used, reason shown |
| More than 120 days from the recorded date, or a new stage from another year | Not used; reason shown |
| Page still shows the original of a recorded extension | Shown as matching, but does not count as seen |

All ticks start empty. Two dates for one stage exclude each other. Once every date in a `projected` or
`provisional` record has been seen on the page, `confirmed` is offered as its own row.

## Export

`{ format: "confgraph-proposal", version: 1, kind, venueId, base, source: { url, retrievedAt }, changes: [{ target, from, to, excerpt, method }], record, otherDeadlines, series? }`

- **Update:** `record` is the complete edited venue record, valid against the schema and `validate.mjs`. The page is added to `source.urls`. `verifiedOn` moves only when every deadline was seen on this page and no conflicting date was left unticked.
- **New edition or conference:** `record` has a `_quarantine` list of what is missing and belongs in `venues.pending.json`, as CLAUDE.md requires. A new conference also carries its `series` line.
- `base` holds the record's `verifiedOn` and the data file's date, so a stale extension can be noticed.
- The address loses its fragment, credentials, session parts and every parameter that is not on a short list of page selectors (`id`, `page`, `year` …) with a short plain value. The list is an allow-list, so an unknown tracker is dropped too. If a page needs another parameter, the saved link may open a more general page.
  The user sees the result before exporting.
- † `retrievedAt` is the moment the page was read, so every saved date carries it.

## Later: sync †

There is no server yet. When the intake service exists:

- Signing in and an explicit switch turn sync on; it is off by default.
- Confirmed proposals wait in a local queue and are sent in batches, not instantly. Failed sends are retried.
- What is sent is exactly the exported object: no page content, no browsing.
- It needs one named host in the security policy, a `storage` permission and the contributor terms.
- `buildProposal()` already returns the plain object to send.

## Calls made

1. Export only, by copy or download.
2. A lit icon rather than opening by itself. Opening by itself would need access to those sites.
3. In Firefox the known-page button is always on, because it needs no permission and tells the extension nothing.
4. Other deadlines stay out of `record.deadlines`, because the site counts down to the next entry there, whatever it is. A workshop-proposal date would show as the conference's next deadline. Showing them needs a small change to the site first.
5. Tests and build are separate from the site's, with a separate CI job, so an extension fault cannot block a site deploy.
