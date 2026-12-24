# Security

Checked against [OWASP ASVS 5.0](https://github.com/OWASP/ASVS/tree/v5.0.0) levels 1 and 2 on 2026-12-24, by the
author of the code, from the code and a local copy of Supabase. It is a self-assessment, not a certification, and the
hosted project did not exist yet. Re-check it when sign-in, the database rules or the hosting change.

Report a problem privately through **Security → Report a vulnerability** on GitHub.

## What is protected

| Data | Where | Rule |
| --- | --- | --- |
| Venue facts | Public JSON | Public. Changed only through review of this repository |
| Follows, papers, submissions, notes, paper profile | Browser storage; the database when signed in | Private to one account. Unpublished work, so the most sensitive data here |
| Name and picture from the login provider | Database | Readable by their owner only |
| Email | Supabase's own login tables | Never read by the app or shown |
| Session tokens | Browser storage | Removed on sign-out |

## Rules in force

- **Access (V8).** Row-level security in the database is the only authority; the browser is never trusted. A signed-in
  person reads and writes rows of their own `user_id`, and only reads their profile. Signed out, nothing is reachable.
  `supabase/tests` proves each of these.
- **Input (V2).** The database checks types, lengths, ownership and references. One call takes 1000 changes; one account
  holds 5000 rows and 5 MB a table. A call is one transaction, calls of one user take turns, and a repeated call is
  recognised. Venue data is checked by `npm run validate`, which allows only http(s) links.
- **Sessions (V7).** Access tokens last an hour, and the database also checks that the session behind one still exists,
  so signing out ends it at once. Sessions end after 90 days. There is no idle limit and no limit on parallel sessions:
  people return to a deadline tracker after weeks and use several devices. "Sign out everywhere" ends all of them.
- **Login (V6, V10).** Only through GitHub or Google, with PKCE. Passwords exist for local testing and the code refuses
  them against any other server.
- **Pages (V1, V3).** React escapes all text and nothing uses raw HTML. The build writes a content security policy into
  the page and response headers into `dist/_headers`. Addresses never carry private data.
- **Errors (V16).** Readers see fixed messages, never a server's or a link's text. If Supabase is down, browsing goes on.
- **Dependencies (V15).** `package-lock.json` is the inventory (`npm sbom` prints it). CI fails on a known vulnerability
  of high severity or worse. Fix critical ones within 7 days, high within 30, the rest at the next release.
- **Browser extension.** It can read only the tab whose icon was clicked, and only then. Its policy forbids every
  network request, it stores nothing, and page text is only ever shown as text. Exports drop sign-in details from the
  address and email addresses from quotes. `extension/src/__tests__/hostile.test.ts` covers pages made to break it.
- **Outside services (V13).** The site contacts its own host, Google Fonts and, with accounts on, one Supabase project.

## Required when accounts go live

The code cannot set these, and ASVS level 1 or 2 is not met without them:

1. **Host on an address of its own** (Cloudflare Pages or a custom domain). On `<user>.github.io/<repo>/` every other
   project of that user shares the browser storage, session tokens included.
2. **Use a host that sends `_headers`** (Cloudflare Pages, Netlify). GitHub Pages does not, so other sites could frame
   the page, and `nosniff` is missing.
3. In Supabase: email login **off**; the exact site address as the only redirect URL, without wildcards; refresh token
   rotation with reuse detection **on**.
4. Two-factor login on the maintainer's GitHub, Supabase and domain accounts.

## Not met, and why

| Requirement | State |
| --- | --- |
| 14.3.3 No sensitive data in browser storage | Not met by design: the site works without an account and offline. Sign-out removes it |
| 3.3.4 Session tokens out of reach of scripts | Not met: tokens are in browser storage, because there is no server of our own to set a cookie. The content security policy is the defence |
| 7.5.2 See and end each session | Partly: all can be ended at once, but they are not listed |
| 6.3.3 Two factors | Left to GitHub and Google; not enforced here |
| 16.x Logging | Supabase's logs only, kept briefly on the free plan. No alerts, no separate log store |
| 2.4.1 Limits on automation | Storage limits per account and Supabase's login limits. No request rate limit on `sync` |
| 11, 12 Cryptography, TLS | Provided by the hosts; not tested here |
