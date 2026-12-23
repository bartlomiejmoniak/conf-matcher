import { useState } from 'react';
import type { TrackedPaper } from '../lib/types';
import { fmtRange } from '../lib/dates';
import { icsHref } from '../lib/ics';
import { ClosedCycleHint, ConfidenceNote, CountdownRail, DeadlineLine, EmptyState, place } from '../components/Bits';
import type { ViewProps } from './shared';
import { CalendarPlus, Calculator, Globe, ICON, ListChecks, Plus, X } from '../components/Icons';
import { CostEstimator } from '../components/CostEstimator';
import { PaperEditor } from '../components/PaperEditor';
import { addPaper, linkByTitle, removePaper, updatePaper } from '../lib/papers';

interface Props extends ViewProps {
  setPapers: (p: Record<string, TrackedPaper[]> | ((prev: Record<string, TrackedPaper[]>) => Record<string, TrackedPaper[]>)) => void;
  browse: () => void;
}

export default function Watchlist({ watched, data, papers, costs, setCost, setPapers, toggleFollow, openDetail, openSeries, browse }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [costOpen, setCostOpen] = useState<string | null>(null);
  const { rows, missing } = watched;

  if (rows.length === 0 && missing.length === 0) {
    return (
      <EmptyState kicker="Watchlist empty" title="Nothing followed yet.">
        <p>
          Hit <strong>Follow</strong> on any result to keep its countdown here, or follow a whole series to catch every
          year. You can also track how each paper you send
          it is going. All of it lives in this browser only — there is no account and nothing leaves the machine.
        </p>
        <p><button type="button" className="btn btn-secondary" onClick={browse}>Back to browse</button></p>
      </EmptyState>
    );
  }

  const add = (venueId: string) => {
    setPapers((prev) => addPaper(prev, venueId, data.taxonomy));
    setOpen(venueId);
  };

  return (
    <div className="cg-in">
      <section className="cg-rule" style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', padding: '20px 0 12px' }}>
        <h1 style={{ fontSize: 28, letterSpacing: '-0.02em', margin: 0 }}>Watchlist</h1>
        <span className="cg-muted" style={{ fontSize: 12 }}>{rows.length} followed · stored in this browser only</span>
      </section>

      {rows.map(({ venue: v, via }) => {
        const everyYear = via.some((f) => f.kind === 'series');
        const tracked = papers[v.id] ?? [];
        const ics = icsHref(v);
        const summary = tracked.length
          ? `${tracked.length} paper${tracked.length > 1 ? 's' : ''} · ${tracked[0]!.stage}${tracked.length > 1 ? ' +' : ''}`
          : null;

        return (
          <article key={v.id} className="cg-row" style={{ padding: '14px 0' }}>
            <CountdownRail v={v} />

            <div className="cg-stack" style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <button type="button" className="cg-namebtn" onClick={() => openDetail(v.id)}>{v.name}</button>
                {everyYear && (
                  <button type="button" className="cg-pill" style={{ fontWeight: 400 }} onClick={() => openSeries(v.seriesId)}>
                    Every year
                  </button>
                )}
                {summary && <span className="cg-pill" style={{ fontWeight: 400 }}>{summary}</span>}
              </div>
              <div className="cg-muted" style={{ fontSize: 12 }}>{v.fullName}</div>
              <div style={{ fontSize: 13 }}>
                <DeadlineLine v={v} />
                <ConfidenceNote venue={v} />
              </div>
              <div className="cg-muted" style={{ fontSize: 12 }}>
                {place(v.location)} · {fmtRange(v.event.start, v.event.end)}
              </div>
              {!everyYear && <ClosedCycleHint v={v} openSeries={openSeries} />}
            </div>

            <div className="cg-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setOpen((o) => (o === v.id ? null : v.id))} aria-expanded={open === v.id}>
                <ListChecks size={ICON} />
                Progress{tracked.length ? ` (${tracked.length})` : ''}
              </button>
              <button type="button" className="btn btn-secondary" onClick={() => setCostOpen((o) => (o === v.id ? null : v.id))} aria-expanded={costOpen === v.id}>
                <Calculator size={ICON} />
                Cost
              </button>
              {ics && (
                <a className="btn btn-secondary" href={ics} download={`${v.id}-deadline.ics`}>
                  <CalendarPlus size={ICON} />
                  Calendar
                </a>
              )}
              {v.links?.website && (
                <a className="btn btn-secondary" href={v.links.website} target="_blank" rel="noreferrer">
                  <Globe size={ICON} />
                  Website
                </a>
              )}
              <button type="button" className="btn btn-ghost" onClick={() => via.forEach(toggleFollow)}>
                <X size={ICON} />
                Remove
              </button>
            </div>

            {costOpen === v.id && (
              <div className="cg-in" style={{ gridColumn: '1 / -1', paddingTop: 14, marginTop: 12, borderTop: '1px solid var(--color-divider)' }}>
                <CostEstimator venue={v} inputs={costs[v.id]} setInputs={(next) => setCost(v.id, next)} />
              </div>
            )}

            {open === v.id && (
              <div className="cg-in" style={{ gridColumn: '1 / -1', paddingTop: 14, marginTop: 12, borderTop: '1px solid var(--color-divider)' }}>
                {tracked.length === 0 && (
                  <div className="cg-muted" style={{ fontSize: 12, marginBottom: 10 }}>
                    No papers tracked for {v.name} yet.
                  </div>
                )}

                {tracked.map((p) => (
                  <PaperEditor
                    key={p.id}
                    paper={p}
                    taxonomy={data.taxonomy}
                    onChange={(patch) => setPapers((prev) => updatePaper(prev, p.id, patch))}
                    onTitleDone={() => setPapers((prev) => linkByTitle(prev, p.id))}
                    onRemove={() => setPapers((prev) => removePaper(prev, p.id))}
                  />
                ))}

                <button type="button" className="btn btn-secondary" onClick={() => add(v.id)} style={{ fontSize: 12 }}>
                  <Plus size={ICON} />
                  Add a paper
                </button>
              </div>
            )}
          </article>
        );
      })}

      {missing.length > 0 && (
        <section style={{ padding: '20px 0', fontSize: 12 }} className="cg-muted">
          {missing.length} followed {missing.length === 1 ? 'id is' : 'ids are'} not in the current index
          ({missing.map((f) => f.targetId).join(', ')}). Follows are kept by id, so these will reappear if the records
          come back — nothing has been deleted.
        </section>
      )}
    </div>
  );
}
