# Confgraph page reader

A browser extension for Chrome, Edge and Firefox. On a conference page, click its icon: it reads the
dates on your device, shows how they differ from Confgraph's record with the sentence each came from, and exports
what you tick as JSON.

Design and reasons: [`docs/superpowers/specs/2026-12-24-browser-extension-design.md`](../docs/superpowers/specs/2026-12-24-browser-extension-design.md).

## Privacy

- It reads a page only when you click, and has no standing access to any site.
- It makes no network requests. Its content security policy forbids them, and the data and fonts are bundled.
- It stores nothing. Closing the popup discards what was read.
- An export quotes the text around each date you ticked, with email addresses removed. Read it before you pass it on, above
  all if you were signed in to the site.
- It can mark its icon on conference pages Confgraph knows. The browser does the matching, and the extension is not told which page you are on.
  - **Chrome, Edge:** off until you switch it on in the popup.
  - **Firefox:** a button in the address bar, always on, with no permission.

## Build and try

```bash
npm run ext:build      # extension/dist/chrome and extension/dist/firefox
npm run ext:test
npm run ext:typecheck
```

- **Chrome, Edge:** `chrome://extensions` → Developer mode → Load unpacked → `extension/dist/chrome`
- **Firefox 140+:** `about:debugging` → This Firefox → Load Temporary Add-on → `extension/dist/firefox/manifest.json`

`node extension/e2e/try-chrome.cjs` clicks through the Chrome build. It needs Playwright, which this repo does not install.

## Using a proposal

- **`kind: "update"`** — `record` is the whole edited record for `data/venues.json`. First compare `base` with the repo: if the record has changed since that release, apply `changes` by hand instead.
- **`kind: "new"`** — `record` goes into `data/venues.pending.json`; `_quarantine` lists what is missing. If there is a `series`, add that line to `data/series.json`; when its short name is shared, `_quarantine` also names the existing series that needs a `distinguisher`.

`otherDeadlines` holds workshop, registration and similar dates. They are not in `record`, because the site would count down to them.

Then run `npm run validate`.

## Limits

- Reads English dates only. It does not read PDFs, images or embedded frames.
- For a conference with several rounds of the same deadline, it uses a date only if the page names the round or the date is already recorded.
- Topics, rankings and fees are not read.
- Its data is as old as its release.
- The fixtures are hand-written, not real pages.

## Before publishing

The Firefox id in `build.mjs` (`page-reader@confgraph`) is permanent once published. Store publication also needs the
contributor terms from the roadmap if proposals are ever to be submitted.
