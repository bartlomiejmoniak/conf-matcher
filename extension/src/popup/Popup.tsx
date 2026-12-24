import { useEffect, useMemo, useState } from 'react';
import { editionLabel, seriesLabel } from '../../../src/lib/series';
import type { Series, Venue } from '../../../src/lib/types';
import type { Snapshot } from '../capture';
import { dataUpdated, series, taxonomy, venues } from '../data';
import { extract, withYear } from '../extract';
import { identify, knownPages, pageYear } from '../identify';
import { AUTHOR_STAGES } from '../labels';
import { blankVenue, buildProposal, cleanUrl, confidenceRow, coversAll, fileName, newSeries } from '../proposal';
import { canMark, isMarking, setMarking } from '../recognise';
import { rowsFor, type Row } from '../rows';
import { readPage } from './readPage';

export function Popup() {
  const [page, setPage] = useState<Snapshot | string | null>(null);
  useEffect(() => void readPage().then(setPage), []);
  return (
    <main className="px">
      <header className="px-head">
        <h1>Confgraph</h1>
        <p>Read on your device. Nothing is sent.</p>
      </header>
      {page === null && <p className="px-block" role="status">Reading the page…</p>}
      {typeof page === 'string' && <p className="px-block" role="alert">{page}</p>}
      {page && typeof page === 'object' && <Review page={page} />}
      <Marking />
    </main>
  );
}

const seriesOf = (id: string): Series | undefined => series.find((s) => s.id === id);
const byName = <T,>(list: T[], name: (t: T) => string): T[] => [...list].sort((a, b) => name(a).localeCompare(name(b)));

function Review({ page }: { page: Snapshot }) {
  const url = useMemo(() => cleanUrl(page.url), [page]);
  const found = useMemo(() => extract(page, taxonomy), [page]);
  const match = useMemo(() => identify(page, venues, series), [page]);

  // '', 'venue:<id>', 'edition:<series id>' or 'new'
  const [choice, setChoice] = useState(match.kind === 'venue' ? `venue:${match.venue.id}` : '');
  // Updating a record is the usual job; adding one is kept out of the way.
  const [adding, setAdding] = useState(false);
  const [year, setYear] = useState(String((match.kind === 'edition' ? match.year : pageYear(page)) ?? ''));
  const [form, setForm] = useState({ name: '', fullName: '', distinguisher: '' });
  const [years, setYears] = useState<Record<number, number>>({});
  const [kinds, setKinds] = useState<Record<number, string>>({});
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [done, setDone] = useState('');
  const [now] = useState(() => new Date());

  const [kind, id = ''] = choice.split(':');
  const made = kind === 'new' ? newSeries(form, series) : null;
  const own = kind === 'edition' ? seriesOf(id) : made?.series;
  const goodYear = /^20\d{2}$/.test(year);
  const existing = own && venues.find((v) => v.id === `${own.id}-${year}`);
  const problem = !choice
    ? 'Choose the conference this page belongs to.'
    : made?.problem ?? (kind !== 'venue' && !goodYear ? 'Add the year of this edition.' : existing ? `${existing.name} is already in the index. Choose it from the list.` : null);

  const base: Venue | null = useMemo(() => {
    if (problem) return null;
    if (kind === 'venue') return venues.find((v) => v.id === id) ?? null;
    return own ? blankVenue(own, Number(year), url, now) : null;
    // `own` is rebuilt on every render; its contents are covered by the form fields.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [problem, kind, id, year, form, url, now]);

  const dated = useMemo(() => ({ ...found, deadlines: found.deadlines.map((d, i) => ({ ...(years[i] ? withYear(d, years[i]) : d), stage: kinds[i] ?? d.stage })) }), [found, years, kinds]);
  const { rows, unused } = useMemo(() => {
    if (!base) return { rows: [] as Row[], unused: found.unused };
    const compared = rowsFor(dated, base, url, taxonomy);
    const confidence = kind === 'venue' ? confidenceRow(base, url) : null;
    return { rows: confidence ? [...compared.rows, confidence] : compared.rows, unused: compared.unused };
  }, [base, dated, found, url, kind]);

  const covered = base ? coversAll(base, rows, ticked) : false;
  const open = rows.filter((r) => r.status !== 'same');
  const settled = rows.filter((r) => r.status === 'same');
  const count = open.filter((r) => ticked.has(r.id) && (r.id !== 'confidence' || covered)).length;

  /** Ticks never carry over to another conference or a changed date. */
  const reset = () => {
    setTicked(new Set());
    setDone('');
  };
  const choose = (value: string) => {
    setChoice(value);
    setYears({});
    setKinds({});
    reset();
  };
  const toggle = (row: Row) => {
    setDone('');
    setTicked((old) => {
      const next = new Set(old);
      if (next.delete(row.id)) return next;
      for (const other of rows) if (other.target === row.target) next.delete(other.id);
      return next.add(row.id);
    });
  };
  // An answer replaces the control it came from, so focus goes to the row's checkbox.
  const [answered, setAnswered] = useState<number | null>(null);
  useEffect(() => {
    if (answered === null) return;
    const row = document.getElementById(`row-d${answered}`)?.closest('li');
    (row?.querySelector<HTMLElement>('input:enabled, select') ?? document.getElementById(`undo-${answered}`))?.focus();
    setAnswered(null);
  }, [answered]);
  const giveYear = (row: Row, value: number) => {
    setYears((old) => ({ ...old, [row.found!]: value }));
    reset();
    setAnswered(row.found!);
  };

  const giveKind = (row: Row, value: string) => {
    setKinds((old) => ({ ...old, [row.found!]: value }));
    reset();
    setAnswered(row.found!);
  };
  const answers = found.deadlines.flatMap((d, i) => {
    const said = [kinds[i], years[i]].filter(Boolean).join(', ');
    return said ? [{ i, text: `“${d.excerpt}”: you said ${said}.` }] : [];
  });
  const undo = (i: number) => {
    const without = <T,>(old: Record<number, T>) => Object.fromEntries(Object.entries(old).filter(([k]) => Number(k) !== i)) as Record<number, T>;
    setYears(without);
    setKinds(without);
    reset();
    setAnswered(i);
  };

  const proposal = () => buildProposal({ base: base!, rows, ticked, url, now, dataUpdated, isNew: kind !== 'venue', series: made?.series ?? undefined });
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(JSON.stringify(proposal(), null, 2));
      setDone('Copied.');
    } catch {
      setDone('The browser did not allow copying. Use Download instead.');
    }
  };
  const download = () => {
    const p = proposal();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([`${JSON.stringify(p, null, 2)}\n`], { type: 'application/json' }));
    link.download = fileName(p);
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
    setDone('Saved to your downloads.');
  };

  const renderRows = (list: Row[]) => (
    <ul className="px-rows">
      {list.map((r) => (
        <RowItem key={r.id} row={r} ticked={ticked.has(r.id)} disabled={r.id === 'confidence' && !covered} onToggle={() => toggle(r)} onYear={(y) => giveYear(r, y)} onKind={(k) => giveKind(r, k)} />
      ))}
    </ul>
  );

  return (
    <>
      <section className="px-block">
        <div className="field">
          <label htmlFor="conference">Conference</label>
          <select id="conference" className="input" value={kind === 'venue' ? choice : ''} onChange={(e) => { setAdding(false); choose(e.target.value); }}>
            <option value="">Choose…</option>
            {byName(venues, (v) => v.name).map((v) => (
              <option key={v.id} value={`venue:${v.id}`}>{editionLabel(v, seriesOf(v.seriesId))} — {v.fullName}</option>
            ))}
          </select>
        </div>
        {match.kind === 'venue' && choice === `venue:${match.venue.id}` && (
          <p className="px-hint">{match.by === 'address' ? 'Recognised by its address.' : 'Recognised by its full name. Check that this is the conference’s own page.'}</p>
        )}
        {match.kind === 'edition' && !adding && !choice && (
          <p className="px-hint">This looks like {seriesLabel(match.series)} {match.year}, which is not in the index yet.</p>
        )}
        {!adding && kind !== 'venue' && (
          <button type="button" className="btn btn-ghost px-add" onClick={() => { setAdding(true); choose(match.kind === 'edition' ? `edition:${match.series.id}` : 'new'); }}>Not listed? Propose it</button>
        )}
        {adding && (
          <div className="field px-form">
            <label htmlFor="addition">Propose</label>
            <select id="addition" className="input" value={choice} onChange={(e) => choose(e.target.value)}>
              <option value="new">A new conference</option>
              <optgroup label="A new edition of">
                {byName(series, seriesLabel).map((s) => (
                  <option key={s.id} value={`edition:${s.id}`}>{seriesLabel(s)} — {s.fullName}</option>
                ))}
              </optgroup>
            </select>
          </div>
        )}
        {kind === 'new' && (
          <div className="px-form">
            <Field label="Short name" value={form.name} onChange={(name) => { setForm({ ...form, name }); reset(); }} />
            <Field label="Full name" value={form.fullName} onChange={(fullName) => { setForm({ ...form, fullName }); reset(); }} />
            <Field label="What sets it apart, if the short name is shared" value={form.distinguisher} onChange={(distinguisher) => { setForm({ ...form, distinguisher }); reset(); }} />
          </div>
        )}
        {(kind === 'new' || kind === 'edition') && <Field label="Year" value={year} numeric onChange={(y) => { setYear(y); reset(); }} />}
        {problem && <p className="px-hint" role="status">{problem}</p>}
      </section>

      {base && (
        <section className="px-block" aria-label="What the page says">
          {open.length > 0 && <p className="px-hint">Tick what the page really says.</p>}
          {!rows.length && <p>No dates were found that can be compared.</p>}
          {rows.length > 0 && !open.length && <p>The record already matches this page.</p>}
          {renderRows(open.filter((r) => !r.other))}
          {open.some((r) => r.other) && (
            <>
              <h2 className="px-group">Other deadlines</h2>
              <p className="px-hint">Saved in the export beside the record, so they don’t become the conference’s next deadline on the site.</p>
              {renderRows(open.filter((r) => r.other))}
            </>
          )}
          {answers.map((a) => (
            <p key={a.i} className="px-hint">
              {a.text} <button type="button" id={`undo-${a.i}`} className="btn btn-ghost px-add" aria-label={`Undo: ${a.text}`} onClick={() => undo(a.i)}>Undo</button>
            </p>
          ))}
          {settled.length > 0 && <p className="px-hint">Already the same: {settled.map((r) => r.label).join(', ')}.</p>}
        </section>
      )}

      {unused.length > 0 && (
        <details className="px-block">
          <summary>{unused.length} {unused.length === 1 ? 'date' : 'dates'} seen but not used</summary>
          <ul className="px-unused">
            {unused.slice(0, 50).map((u, i) => (
              <li key={i}><q>{u.excerpt}</q> <span>{u.reason}.</span></li>
            ))}
          </ul>
        </details>
      )}

      {base && (
        <footer className="px-foot">
          <p className="px-hint">
            {count} {count === 1 ? 'change' : 'changes'}{covered ? ', and the record is marked as checked today' : ''}. The export holds these, the quotes above and this address: <span className="px-url">{url}</span>
          </p>
          <div className="px-actions">
            <button type="button" className="btn btn-primary" disabled={!count && !covered} onClick={() => void copy()}>Copy proposal</button>
            <button type="button" className="btn btn-secondary" disabled={!count && !covered} onClick={download}>Download</button>
          </div>
          <p className="px-hint" role="status">{done}</p>
        </footer>
      )}
    </>
  );
}

function Field({ label, value, onChange, numeric }: { label: string; value: string; onChange: (v: string) => void; numeric?: boolean }) {
  return (
    <div className="field">
      <label>
        {label}
        <input className="input" value={value} inputMode={numeric ? 'numeric' : undefined} onChange={(e) => onChange(e.target.value)} />
      </label>
    </div>
  );
}

const STATUS: Record<Row['status'], string> = { same: 'Same', change: 'Change', new: 'New', correction: 'Correction', 'needs year': 'Needs a year', 'needs kind': 'Which one?' };

function RowItem({ row, ticked, disabled, onToggle, onYear, onKind }: { row: Row; ticked: boolean; disabled: boolean; onToggle: () => void; onYear: (y: number) => void; onKind: (k: string) => void }) {
  const [year, setYear] = useState('');
  const waiting = row.status === 'needs year';
  const [month, day] = row.to.split('-').map(Number);
  const shown = waiting ? `${day} ${new Date(Date.UTC(2028, month! - 1, 1)).toLocaleString('en', { month: 'short', timeZone: 'UTC' })}, year not given` : row.to;
  const [quoteId, noteId] = [`quote-${row.id}`, `note-${row.id}`];
  const described = [row.method !== 'this page' && quoteId, row.note && noteId].filter(Boolean).join(' ') || undefined;
  return (
    <li>
      <label className="px-row">
        <input id={`row-${row.id}`} type="checkbox" aria-describedby={described} checked={ticked && !disabled} disabled={disabled || waiting || row.status === 'needs kind'} onChange={onToggle} />
        <span>
          <span className="px-title"><strong>{row.label}</strong> <span className="tag tag-neutral">{STATUS[row.status]}</span></span>
          {row.from && <span className="px-from">Recorded: {row.from}</span>}
          <span className="px-to">{row.from ? (row.method === 'this page' ? 'Becomes: ' : 'Page: ') : ''}{shown}</span>
        </span>
      </label>
      {waiting && (
        <form className="px-year" onSubmit={(e) => { e.preventDefault(); if (/^20\d{2}$/.test(year)) onYear(Number(year)); }}>
          <input className="input" aria-label={`Year for ${row.label}`} inputMode="numeric" placeholder="Year" value={year} onChange={(e) => setYear(e.target.value)} />
          <button type="submit" className="btn btn-secondary" disabled={!/^20\d{2}$/.test(year)}>Use year</button>
        </form>
      )}
      {row.status === 'needs kind' && (
        <div className="px-year">
          <select className="input" aria-label={`Which deadline is ${row.to}?`} value="" onChange={(e) => onKind(e.target.value)}>
            <option value="" disabled>Choose…</option>
            {AUTHOR_STAGES.map((k) => <option key={k}>{k}</option>)}
          </select>
        </div>
      )}
      {row.method !== 'this page' && <q id={quoteId}>{row.excerpt}</q>}
      {row.note && <span id={noteId} className="px-hint">{row.note}</span>}
    </li>
  );
}

function Marking() {
  const [on, setOn] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => void (canMark() && isMarking().then(setOn)), []);
  if (!canMark()) {
    return <p className="px-block px-hint">On conference pages Confgraph knows, Firefox also shows this button in the address bar. Firefox does the matching; the extension sees nothing until you click.</p>;
  }
  const change = (next: boolean) => {
    setFailed(false);
    setMarking(next, knownPages(venues)).then(setOn, () => setFailed(true));
  };
  return (
    <section className="px-block">
      <label className="px-row">
        <input type="checkbox" checked={on ?? false} disabled={on === null} onChange={(e) => change(e.target.checked)} />
        <span>
          <strong>Mark the icon on conference pages Confgraph knows</strong>
          <span className="px-hint">Your browser compares addresses with a list on this device. The extension is not told where you are.</span>
        </span>
      </label>
      {failed && <p role="alert">The browser did not accept the change. Try again.</p>}
    </section>
  );
}
