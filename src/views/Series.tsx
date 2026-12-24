import { fmtRange } from '../lib/dates';
import { isFollowing, type Follow } from '../lib/follows';
import { editionsOf, seriesLabel } from '../lib/series';
import { ConfidenceNote, CountdownRail, DeadlineLine, EmptyState, SmallLabel, place } from '../components/Bits';
import { ArrowLeft, Check, ICON, Plus } from '../components/Icons';
import type { ViewProps } from './shared';

interface Props extends ViewProps {
  id: string | null;
  browse: () => void;
}

/** A conference across its years. Following here means every edition, including ones not announced yet. */
export default function Series({ id, data, views, follows, toggleFollow, openDetail, browse }: Props) {
  const series = data.series.find((s) => s.id === id);

  if (!series) {
    return (
      <EmptyState kicker="Not found" title="No conference with that id.">
        <p>The link may be mistyped, or point at a conference that is not in the index.</p>
        <p><button type="button" className="btn btn-secondary" onClick={browse}>Back to browse</button></p>
      </EmptyState>
    );
  }

  const follow: Follow = { kind: 'series', targetId: series.id };
  const following = isFollowing(follows, follow);
  const editions = editionsOf(series.id, views);

  return (
    <div className="cg-in">
      <div style={{ padding: '14px 0' }}>
        <button type="button" className="btn btn-ghost" onClick={browse} style={{ fontSize: 12 }}>
          <ArrowLeft size={ICON} />
          Browse
        </button>
      </div>

      <section className="cg-rule" style={{ paddingBottom: 26 }}>
        <div className="cg-muted" style={{ fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.1em' }}>Every edition</div>
        <h1 style={{ fontSize: 44, letterSpacing: '-0.03em', margin: '6px 0 8px' }}>{seriesLabel(series)}</h1>
        <p style={{ fontSize: 15, maxWidth: '52ch', margin: '0 0 16px', lineHeight: 1.5 }}>{series.fullName}</p>
        <button type="button" className="btn btn-primary" onClick={() => toggleFollow(follow)} aria-pressed={following} style={{ fontSize: 13 }}>
          {following ? <Check size={ICON} /> : <Plus size={ICON} />}
          {following ? 'Following every year' : 'Follow every year'}
        </button>
      </section>

      <SmallLabel style={{ margin: '18px 0 4px' }}>
        {editions.length} {editions.length === 1 ? 'edition' : 'editions'} in the index
      </SmallLabel>
      {editions.map((v) => (
        <article key={v.id} className="cg-row" style={{ padding: '14px 0' }}>
          <CountdownRail v={v} />
          <div className="cg-stack" style={{ minWidth: 0 }}>
            <div>
              <button type="button" className="cg-namebtn" onClick={() => openDetail(v.id)}>{v.name}</button>
            </div>
            <div className="cg-muted" style={{ fontSize: 12 }}>{v.fullName}</div>
            <div style={{ fontSize: 13 }}>
              <DeadlineLine v={v} />
              <ConfidenceNote venue={v} />
            </div>
            <div className="cg-muted" style={{ fontSize: 12 }}>
              {place(v.location)} · {fmtRange(v.event.start, v.event.end)}
            </div>
          </div>
        </article>
      ))}
    </div>
  );
}
