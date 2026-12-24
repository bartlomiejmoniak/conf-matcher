import type { ReactNode } from 'react';
import { fmtDate, localDate } from '../lib/dates';
import type { Taxonomy } from '../lib/types';
import { NOTE_LIMIT, TITLE_LIMIT } from '../lib/userData';
import type { Submission } from '../lib/work';
import { SmallLabel } from './Bits';
import { ICON_SM, X } from './Icons';

/**
 * The six-segment cumulative stage bar. Clicking a segment sets the stage and fills every
 * segment up to it, so the bar reads as progress rather than as a radio group.
 *
 * Stages come from taxonomy.json#/paperStages — the count is not baked in here.
 */
export function StageBar({
  stages,
  current,
  onPick,
  compact = false,
}: {
  stages: string[];
  current: string;
  onPick: (stage: string) => void;
  compact?: boolean;
}) {
  const currentIndex = stages.indexOf(current);

  return (
    <div style={{ display: 'flex', gap: 2 }} role="group" aria-label="Paper stage">
      {stages.map((stage, i) => {
        const filled = i <= currentIndex;
        return (
          <button
            key={stage}
            type="button"
            className="cg-stage"
            onClick={() => onPick(stage)}
            aria-pressed={filled}
            aria-label={stage}
            title={stage}
            style={{
              flex: 1,
              fontSize: compact ? 9 : 10,
              padding: compact ? '4px 3px' : '6px 4px',
              background: filled ? 'var(--color-accent)' : 'transparent',
              color: filled ? 'var(--color-bg)' : 'var(--color-text)',
            }}
          >
            {compact ? '' : stage}
          </button>
        );
      })}
    </div>
  );
}

/** The paper's title. It belongs to the paper, so editing it anywhere changes it everywhere. */
export function PaperTitle({
  title,
  onChange,
  onDone,
}: {
  title: string;
  onChange: (title: string) => void;
  /** The field was left, so the title is now whole. */
  onDone: () => void;
}) {
  return (
    <input
      className="input"
      value={title}
      maxLength={TITLE_LIMIT}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onDone}
      placeholder="Paper title"
      aria-label="Paper title"
      style={{ flex: '1 1 260px', minHeight: 30, fontSize: 13 }}
    />
  );
}

/** One submission, editable. Shared by the Watchlist row expansion and the Papers view. */
export function SubmissionEditor({
  submission,
  taxonomy,
  heading,
  onChange,
  onRemove,
}: {
  submission: Submission;
  taxonomy: Taxonomy;
  /** The half of the pair the surrounding view does not already show: the title, or the venue. */
  heading: ReactNode;
  onChange: (patch: Partial<Pick<Submission, 'stage' | 'outcome' | 'note'>>) => void;
  onRemove: () => void;
}) {
  return (
    <div style={{ marginBottom: 20, paddingBottom: 16, borderBottom: '1px solid var(--color-divider)' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 8, flexWrap: 'wrap' }}>
        {heading}
        <span className="cg-muted" style={{ fontSize: 11 }}>
          {submission.stage} · {submission.outcome}
          {submission.createdAt && ` · added ${fmtDate(localDate(submission.createdAt))}`}
        </span>
        <button type="button" className="btn btn-ghost" onClick={onRemove} style={{ fontSize: 11 }}>
          <X size={ICON_SM} />
          Remove
        </button>
      </div>

      <SmallLabel style={{ marginBottom: 6 }}>Stage</SmallLabel>
      <div style={{ marginBottom: 10 }}>
        <StageBar stages={taxonomy.paperStages} current={submission.stage} onPick={(stage) => onChange({ stage })} />
      </div>

      <SmallLabel style={{ marginBottom: 6 }}>Outcome</SmallLabel>
      <div style={{ display: 'flex', gap: 5, marginBottom: 10 }}>
        {taxonomy.paperOutcomes.map((outcome) => (
          <button
            key={outcome}
            type="button"
            className="cg-chip"
            aria-pressed={submission.outcome === outcome}
            onClick={() => onChange({ outcome })}
          >
            {outcome}
          </button>
        ))}
      </div>

      <input
        className="input"
        value={submission.note}
        maxLength={NOTE_LIMIT}
        onChange={(e) => onChange({ note: e.target.value })}
        placeholder="Note — reviewer scores, rebuttal plan, anything"
        aria-label="Note"
        style={{ minHeight: 30, fontSize: 12 }}
      />
      {submission.note.length > NOTE_LIMIT && (
        <p className="cg-muted" style={{ fontSize: 11, margin: '6px 0 0' }}>
          An account holds the first {NOTE_LIMIT.toLocaleString('en')} characters of a note. The rest of this one stays on this device.
        </p>
      )}
    </div>
  );
}
