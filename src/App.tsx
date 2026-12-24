import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { DataIssue, Filters, PaperProfile, Venue, VenueView } from './lib/types';
import { loadData } from './lib/data';
import { toView } from './lib/matching';
import { editionLabel } from './lib/series';
import { asCosts, asTheme, KEYS, read, write } from './lib/storage';
import { createUserStore } from './lib/userStore';
import { submissionsAt, type Work } from './lib/work';
import { toggleFollow, watchRows, type Follow } from './lib/follows';
import { DEFAULT_FILTERS, parseHash, toHash, type UrlState } from './lib/urlState';
import Browse from './views/Browse';
import Detail from './views/Detail';
import Series from './views/Series';
import Compare from './views/Compare';
import Watchlist from './views/Watchlist';
import Papers from './views/Papers';
import Account, { ProfileNotice } from './views/Account';
import { EmptyState } from './components/Bits';
import { AccountBar } from './components/AccountBar';
import { useAccount } from './useAccount';
import type { CostInputs } from './lib/costing';
import { Flag, ICON, Moon, Sun } from './components/Icons';

type Loaded = Awaited<ReturnType<typeof loadData>>;
type DataState = { status: 'loading' } | { status: 'ready'; data: Loaded } | { status: 'error'; message: string };

const store = createUserStore();
const setWork = (w: Work | ((prev: Work) => Work)) => store.edit((d) => ({ ...d, work: typeof w === 'function' ? w(d.work) : w }));
const setPaper = (p: PaperProfile | ((prev: PaperProfile) => PaperProfile)) => store.edit((d) => ({ ...d, paper: typeof p === 'function' ? p(d.paper) : p }));
const onToggleFollow = (f: Follow) => store.edit((d) => ({ ...d, follows: toggleFollow(d.follows, f) }));

export default function App() {
  const [dataState, setDataState] = useState<DataState>({ status: 'loading' });

  // ── persisted preferences ────────────────────────────────────────────────
  const [theme, setTheme] = useState<'light' | 'dark'>(() => read(KEYS.theme, asTheme));
  const { follows, work, paper } = useSyncExternalStore(store.subscribe, store.get);
  const syncState = useSyncExternalStore(store.subscribe, store.sync);
  const account = useAccount(store);
  const [costs, setCosts] = useState<Record<string, CostInputs>>(() => read(KEYS.cost, asCosts));

  // ── shareable state, mirrored into the URL hash ──────────────────────────
  const [url, setUrl] = useState<UrlState>(() => parseHash(window.location.hash));

  useEffect(() => {
    const onHash = () => setUrl(parseHash(window.location.hash));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const patchUrl = useCallback((patch: Partial<UrlState>) => {
    setUrl((prev) => {
      const next = { ...prev, ...patch };
      const hash = toHash(next);
      // replaceState, so filter fiddling does not fill the back button with noise
      history.replaceState(null, '', hash || window.location.pathname + window.location.search);
      return next;
    });
  }, []);

  const setFilters = useCallback((f: Filters | ((prev: Filters) => Filters)) => {
    setUrl((prev) => {
      const nextF = typeof f === 'function' ? f(prev.f) : f;
      const next = { ...prev, f: nextF };
      history.replaceState(null, '', toHash(next) || window.location.pathname + window.location.search);
      return next;
    });
  }, []);

  useEffect(() => { write(KEYS.theme, theme); document.documentElement.dataset.theme = theme; }, [theme]);
  // Another tab changed something.
  useEffect(() => {
    window.addEventListener('storage', store.refresh);
    return () => window.removeEventListener('storage', store.refresh);
  }, []);
  useEffect(() => { write(KEYS.cost, costs); }, [costs]);

  useEffect(() => {
    let live = true;
    loadData()
      .then((data) => live && setDataState({ status: 'ready', data }))
      .catch((e: unknown) => live && setDataState({ status: 'error', message: e instanceof Error ? e.message : String(e) }));
    return () => { live = false; };
  }, []);

  // ── derived view model ───────────────────────────────────────────────────
  const ready = dataState.status === 'ready' ? dataState.data : null;

  // Deadlines close while the page is open, so the countdowns are re-derived every minute.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const views: VenueView[] = useMemo(() => {
    if (!ready) return [];
    const series = new Map(ready.series.map((s) => [s.id, s]));
    const names = new Map(ready.venues.map((v: Venue) => [v.id, editionLabel(v, series.get(v.seriesId))]));
    return ready.venues.map((v: Venue) =>
      toView(v, ready.taxonomy, paper, v.hostVenueId ? names.get(v.hostVenueId) ?? null : null, now, series.get(v.seriesId))
    );
  }, [ready, paper, now]);

  const byId = useMemo(() => new Map(views.map((v) => [v.id, v])), [views]);

  // ── actions shared across views ──────────────────────────────────────────
  const watched = useMemo(() => watchRows(follows, views, work.submissions.map((s) => s.venueId)), [follows, views, work.submissions]);

  /** Compare holds two to four venues; selecting a fifth drops the oldest. */
  const toggleCompare = useCallback((id: string) => {
    setUrl((prev) => {
      const has = prev.compare.includes(id);
      const compare = has ? prev.compare.filter((x) => x !== id) : [...prev.compare, id].slice(-4);
      const next = { ...prev, compare };
      history.replaceState(null, '', toHash(next) || window.location.pathname + window.location.search);
      return next;
    });
  }, []);

  const openDetail = useCallback((id: string) => {
    patchUrl({ view: 'detail', detailId: id });
    window.scrollTo({ top: 0 });
  }, [patchUrl]);

  const openSeries = useCallback((id: string) => {
    patchUrl({ view: 'series', seriesId: id });
    window.scrollTo({ top: 0 });
  }, [patchUrl]);

  const nav = (view: UrlState['view']) => () => { patchUrl({ view }); window.scrollTo({ top: 0 }); };

  const trackedCount = useCallback((id: string) => submissionsAt(work, id).length, [work]);
  const setCost = useCallback((venueId: string, next: CostInputs) => setCosts((prev) => ({ ...prev, [venueId]: next })), []);

  // ── chrome ───────────────────────────────────────────────────────────────
  const header = (
    <div className="nav cg-rule cg-header">
      <div className="cg-shell cg-header-row">
        <button
          type="button"
          onClick={nav('browse')}
          style={{ display: 'flex', alignItems: 'baseline', gap: 10, background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--color-text)' }}
        >
          <Wordmark />
          <span className="cg-label cg-tagline" style={{ color: 'var(--color-accent)' }}>AI venue index</span>
        </button>

        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          {(
            [
              ['browse', 'Browse', null],
              ['compare', 'Compare', url.compare.length],
              ['watchlist', 'Watchlist', watched.rows.length],
              ['papers', 'Papers', work.papers.length],
            ] as const
          ).map(([view, label, count]) => {
            // Detail and Series have no tab of their own; they belong to Browse, which is where Back goes.
            const active = url.view === view || (view === 'browse' && (url.view === 'detail' || url.view === 'series'));
            return (
              <button
                key={view}
                type="button"
                className="btn btn-ghost"
                onClick={nav(view)}
                aria-current={active ? 'page' : undefined}
                style={{ fontSize: 13, textDecoration: active ? 'underline' : undefined, textUnderlineOffset: 4 }}
              >
                {label}{count ? ` (${count})` : ''}
              </button>
            );
          })}
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setTheme((t) => (t === 'light' ? 'dark' : 'light'))}
            style={{ fontSize: 12, padding: '6px 10px', minWidth: 74, justifyContent: 'flex-start' }}
          >
            {theme === 'light' ? <Moon size={ICON} /> : <Sun size={ICON} />}
            {theme === 'light' ? 'Dark' : 'Light'}
          </button>
          {account && <AccountBar account={account} active={url.view === 'account'} open={nav('account')} />}
        </div>
      </div>
    </div>
  );

  if (dataState.status === 'loading') {
    return (
      <>
        {header}
        <div className="cg-shell cg-pulse" style={{ padding: '80px 20px', fontSize: 13 }}>Loading venue data…</div>
      </>
    );
  }

  if (dataState.status === 'error') {
    return (
      <>
        {header}
        <div className="cg-shell">
          <EmptyState kicker="Could not load" title="The data files did not load.">
            <p style={{ fontFamily: 'var(--font-body)' }}><code>{dataState.message}</code></p>
            <p className="cg-muted">
              The files under <code>data/</code> are fetched at runtime, so this page has to be served over HTTP —
              opening it straight off the filesystem blocks the request. Run <code>npm run dev</code>, or any static
              server from the project root.
            </p>
          </EmptyState>
        </div>
      </>
    );
  }

  const data = dataState.data;

  if (data.venues.length === 0) {
    return (
      <>
        {header}
        <div className="cg-shell">
          <EmptyState kicker="No venues yet" title="The index is empty.">
            <p>
              Every conference, deadline and ranking in this interface is read from <code>data/venues.json</code>,
              which currently holds an empty array. Add records there and they appear here — no code change.
            </p>
            <p className="cg-muted">
              <code>DATA_GUIDE.md</code> explains each field and the rules that matter more than the schema;{' '}
              <code>data/venues.example.json</code> has two filled records to copy the shape from. One record is
              enough to see the interface work.
            </p>
          </EmptyState>
        </div>
      </>
    );
  }

  const shared = {
    data,
    views,
    byId,
    follows,
    watched,
    work,
    paper,
    compare: url.compare,
    toggleFollow: onToggleFollow,
    toggleCompare,
    openDetail,
    openSeries,
    trackedCount,
    storedWhere: account?.user ? 'kept in your account' : 'stored in this browser only',
    costs,
    setCost,
  };

  return (
    <>
      {header}
      <IssueBanner issues={data.issues} />
      {account?.user && syncState?.deviceProfile && <ProfileNotice profile={syncState.deviceProfile} choose={store.chooseProfile} />}
      <div className="cg-shell">
        {url.view === 'browse' && (
          <Browse
            {...shared}
            filters={url.f}
            sort={url.sort}
            setFilters={setFilters}
            setSort={(sort) => patchUrl({ sort })}
            setPaper={setPaper}
            reset={() => { setFilters(DEFAULT_FILTERS); patchUrl({ sort: 'fit' }); }}
          />
        )}
        {url.view === 'detail' && (
          <Detail {...shared} id={url.detailId} back={() => patchUrl({ view: 'browse', detailId: null })} />
        )}
        {url.view === 'series' && <Series {...shared} id={url.seriesId} browse={nav('browse')} />}
        {url.view === 'compare' && <Compare {...shared} browse={nav('browse')} />}
        {url.view === 'watchlist' && <Watchlist {...shared} setWork={setWork} browse={nav('browse')} />}
        {url.view === 'account' && (account
          ? <Account account={account} unsent={syncState && Object.keys(syncState.queue).length} />
          : <EmptyState kicker="No accounts" title="This copy has no sign-in."><p>Everything you follow is kept in this browser.</p></EmptyState>)}
        {url.view === 'papers' && <Papers {...shared} setWork={setWork} browse={nav('browse')} />}
      </div>
      <footer className="cg-shell cg-muted" style={{ fontSize: 11, padding: '32px 20px 40px', borderTop: '2px solid var(--color-divider)', marginTop: 40 }}>
        {data.venues.length} venues · data verified per record, see each venue's provenance line · deadlines are AoE
        unless stated · absence of an integrity flag is not an endorsement.
      </footer>
    </>
  );
}

/**
 * The wordmark: CONFGRAPH: x^D — a small scientific `x` carrying an upper-index `D`.
 * Set in the heading face at 800 like the rest of the mark; the superscript is sized and
 * raised in `em`, so it tracks the wordmark at any font size.
 */
function Wordmark() {
  return (
    <span
      style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: 17, letterSpacing: '-0.01em' }}
      // the sup is decorative typography, not content — screen readers get the plain name
      aria-label="Confgraph x to the D"
    >
      <span aria-hidden="true">
        CONFGRAPH:{' '}
        <span style={{ fontStyle: 'italic' }}>x</span>
        <sup style={{ fontSize: '0.62em', verticalAlign: 'super', letterSpacing: 0, marginLeft: '0.02em' }}>D</sup>
      </span>
    </span>
  );
}

/**
 * The load-time integrity check, surfaced above the results. It is the only thing stopping
 * bad records from shipping silently, so it renders even though it is not pretty.
 */
function IssueBanner({ issues }: { issues: DataIssue[] }) {
  const [open, setOpen] = useState(false);
  if (!issues.length) return null;
  const errors = issues.filter((i) => i.level === 'error').length;
  return (
    <div style={{ background: 'var(--color-accent-100)', borderBottom: '2px solid var(--color-divider)', padding: '10px 0' }}>
      <div className="cg-shell">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: 12, color: 'var(--color-accent-800)' }}
        >
          <Flag size={ICON} /> {issues.length} data {issues.length === 1 ? 'issue' : 'issues'}
          {errors ? ` (${errors} blocking)` : ''} · {open ? 'hide' : 'show'}
        </button>
        {open && (
          <div className="cg-in" style={{ marginTop: 6 }}>
            {issues.map((i, n) => (
              <div key={n} style={{ fontSize: 12, color: 'var(--color-accent-800)' }}>{i.text}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
