'use client';

import { Component, type ReactNode } from 'react';

/**
 * Keeps one part's failure to that part. Comments that will not draw must not
 * take the chapter and its narration with them.
 */
export default class Safe extends Component<{ children: ReactNode; what?: string }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    if (!this.props.what) return null;
    return (
      <p className="flex flex-wrap items-center gap-2 text-[13px] text-[var(--color-muted)]">
        Chưa hiện được {this.props.what}.
        <button type="button" onClick={() => this.setState({ failed: false })} className="text-[var(--color-accent)] hover:underline">
          Thử lại
        </button>
      </p>
    );
  }
}
