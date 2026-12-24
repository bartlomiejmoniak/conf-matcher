import { useState } from 'react';
import { fmtDate } from '../lib/dates';
import { addSubmission, mergeSameTitle, paperHistory, removeSubmission, renamePaper, sameTitle, updateSubmission, type Work } from '../lib/work';
import { EmptyState, SmallLabel } from '../components/Bits';
import { PaperTitle, StageBar, SubmissionEditor } from '../components/PaperEditor';
import { Timeline, TimelineWindow, type Lane } from '../components/Timeline';
import { asSpan, KEYS, read, write } from '../lib/storage';
import { ChevronDown, ChevronUp, ICON } from '../components/Icons';
import type { ViewProps } from './shared';

interface Props extends ViewProps {
  setWork: (w: Work | ((prev: Work) => Work)) => void;
  browse: () => void;
}

/**
 * Papers, not venues.
 *
 * The Watchlist answers "what am I watching"; this answers "what am I working on, and what
 * is coming at it". One paper aimed at three venues is one row with three deadlines on the
 * timeline, and its submissions, oldest first, are its history.
 */
export default function Papers({ work, watched, byId, data, setWork, openDetail, browse }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [spanDays, setSpanDays] = useState<number>(() => read(KEYS.timeline, asSpan));
  const setSpan = (d: number) => { setSpanDays(d); write(KEYS.timeline, d); };

  const groups = paperHistory(work);

  if (groups.length === 0) {
    return (
      <EmptyState kicker="No papers tracked" title="Nothing in flight.">
        <p>
          Follow a venue, then hit <strong>Progress</strong> on it to track a paper you are sending there.
          Papers aimed at more than one venue line up here on a single timeline, so a rebuttal window
          landing on top of another deadline is visible before it happens.
        </p>
        <p><button type="button" className="btn btn-secondary" onClick={browse}>Back to browse</button></p>
      </EmptyState>
    );
  }

  /** One lane per paper; every target venue's next deadline is a mark on it. */
  const lanes: Lane[] = groups.map(({ paper, submissions }) => ({
    id: paper.id,
    name: paper.title.trim() || 'Untitled',
    emptyNote: 'No deadline inside this window',
    marks: submissions.flatMap(({ venueId }) => {
      const v = byId.get(venueId);
      if (!v?.nextDeadline) return [];
      return [{ iso: v.nextDeadline.effectiveDate, label: v.name }];
    }),
  }));

  const total = work.submissions.length;

  return (
    <div className="cg-in">
      <section className="cg-rule" style={{ display: 'flex', alignItems: 'baseline', gap: 12, flexWrap: 'wrap', padding: '20px 0 12px' }}>
        <h1 style={{ fontSize: 28, letterSpacing: '-0.02em', margin: 0 }}>Papers</h1>
        <span className="cg-muted" style={{ fontSize: 12 }}>
          {groups.length} {groups.length === 1 ? 'paper' : 'papers'} · {total}{' '}
          {total === 1 ? 'submission' : 'submissions'} · stored in this browser only
        </span>
      </section>

      <section className="cg-rule" style={{ padding: '18px 0 8px', overflowX: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
          <SmallLabel>What is coming at each paper</SmallLabel>
          <div style={{ marginLeft: 'auto' }}>
            <TimelineWindow spanDays={spanDays} setSpanDays={setSpan} />
          </div>
        </div>
        <Timeline lanes={lanes} spanDays={spanDays} gutter={190} />
      </section>

      {groups.map(({ paper, submissions }) => {
        const isOpen = open === paper.id;
        return (
          <article key={paper.id} className="cg-rule" style={{ padding: '14px 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <span style={{ fontFamily: 'var(--font-heading)', fontWeight: 800, fontSize: 17 }}>
                {paper.title.trim() || <span className="cg-muted">Untitled paper</span>}
              </span>
              <span className="cg-pill" style={{ fontWeight: 400 }}>
                {submissions.length} {submissions.length === 1 ? 'submission' : 'submissions'}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                style={{ marginLeft: 'auto', fontSize: 12 }}
                onClick={() => setOpen((o) => (o === paper.id ? null : paper.id))}
                aria-expanded={isOpen}
              >
                {isOpen ? <ChevronUp size={ICON} /> : <ChevronDown size={ICON} />}
                {isOpen ? 'Done' : 'Edit'}
              </button>
            </div>

            {/* Collapsed: one line per submission, so the state of the whole paper reads at a glance. */}
            {!isOpen && (
              <div style={{ marginTop: 10, display: 'grid', gap: 8 }}>
                {submissions.map((sub) => {
                  const v = byId.get(sub.venueId);
                  return (
                    <div
                      key={sub.id}
                      style={{ display: 'grid', gridTemplateColumns: 'minmax(150px, 240px) 1fr auto', gap: 12, alignItems: 'center' }}
                    >
                      <div style={{ minWidth: 0 }}>
                        {v ? (
                          <button type="button" className="cg-namebtn" style={{ fontSize: 13 }} onClick={() => openDetail(v.id)}>
                            {v.name}
                          </button>
                        ) : (
                          <span className="cg-muted" style={{ fontSize: 13 }}>{sub.venueId} — not in the index</span>
                        )}
                        {v && <div className="cg-muted" style={{ fontSize: 11 }}>{v.fullName}</div>}
                        <div className="cg-muted" style={{ fontSize: 11 }}>
                          {v?.nextDeadline
                            ? `${v.nextDeadline.stage} · ${fmtDate(v.nextDeadline.effectiveDate)}`
                            : v?.cycleClosed
                              ? 'Cycle closed'
                              : 'No dates published'}
                        </div>
                      </div>

                      <StageBar
                        stages={data.taxonomy.paperStages}
                        current={sub.stage}
                        onPick={(stage) => setWork((prev) => updateSubmission(prev, sub.id, { stage }))}
                        compact
                      />

                      <span className="cg-muted" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                        {sub.stage} · {sub.outcome}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}

            {isOpen && (
              <div className="cg-in" style={{ paddingTop: 14, marginTop: 12, borderTop: '1px solid var(--color-divider)' }}>
                <div style={{ display: 'flex', marginBottom: 16 }}>
                  <PaperTitle
                    title={paper.title}
                    onChange={(title) => setWork((prev) => renamePaper(prev, paper.id, title))}
                    onDone={() => {
                      // A merge can fold this paper into an earlier one, which then stays open.
                      setOpen(sameTitle(work, paper.id));
                      setWork((prev) => mergeSameTitle(prev, paper.id));
                    }}
                  />
                </div>
                {submissions.map((sub) => (
                  <SubmissionEditor
                    key={sub.id}
                    submission={sub}
                    taxonomy={data.taxonomy}
                    heading={
                      <div>
                        <strong style={{ fontSize: 13 }}>{byId.get(sub.venueId)?.name ?? `${sub.venueId} — not in the index`}</strong>
                        <div className="cg-muted" style={{ fontSize: 11 }}>{byId.get(sub.venueId)?.fullName}</div>
                      </div>
                    }
                    onChange={(patch) => setWork((prev) => updateSubmission(prev, sub.id, patch))}
                    onRemove={() => setWork((prev) => removeSubmission(prev, sub.id))}
                  />
                ))}
                {/* Aiming the same paper at another venue is the common next move, and it
                    only makes sense for venues already followed — hence the select. */}
                <AddTarget
                  exclude={submissions.map((s) => s.venueId)}
                  options={watched.rows.map(({ venue }) => ({ id: venue.id, name: `${venue.name} — ${venue.fullName}` }))}
                  onAdd={(venueId) =>
                    setWork((prev) => addSubmission(prev, venueId, data.taxonomy, paper.id))
                  }
                />
              </div>
            )}
          </article>
        );
      })}
    </div>
  );
}

function AddTarget({
  options,
  exclude,
  onAdd,
}: {
  options: { id: string; name: string }[];
  exclude: string[];
  onAdd: (venueId: string) => void;
}) {
  const available = options.filter((o) => !exclude.includes(o.id));
  if (available.length === 0) return null;

  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
      <span className="cg-muted">Also send it to</span>
      <select
        className="input"
        value=""
        aria-label="Add another target venue for this paper"
        onChange={(e) => { if (e.target.value) onAdd(e.target.value); }}
        style={{ fontSize: 12, minHeight: 30, maxWidth: 280 }}
      >
        <option value="">+ another venue</option>
        {available.map((o) => (
          <option key={o.id} value={o.id}>{o.name}</option>
        ))}
      </select>
    </label>
  );
}
