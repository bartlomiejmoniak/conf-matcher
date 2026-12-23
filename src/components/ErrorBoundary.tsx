import { Component, type ReactNode } from 'react';
import { EmptyState } from './Bits';

/** The last resort: a view that throws shows this instead of a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { message: string | null }> {
  state = { message: null };

  static getDerivedStateFromError(e: unknown) {
    return { message: e instanceof Error ? e.message : String(e) };
  }

  render() {
    if (this.state.message === null) return this.props.children;
    return (
      <div className="cg-shell">
        <EmptyState kicker="Something broke" title="This page could not be drawn.">
          <p><code>{this.state.message}</code></p>
          <p className="cg-muted">Your watchlist and papers are still stored in this browser.</p>
          <p>
            {/* The hash carries the filters and the open view, so clearing it is what gets out of a bad link. */}
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                history.replaceState(null, '', window.location.pathname + window.location.search);
                window.location.reload();
              }}
            >
              Start again from Browse
            </button>
          </p>
        </EmptyState>
      </div>
    );
  }
}
