'use client';

import { useEffect, useRef, useState } from 'react';
import { api, type FollowState } from '@/lib/api';
import { signIn } from '@/lib/auth';
import { followsChanged } from '@/lib/follows';
import { useAuth } from '@/lib/useAuth';

/**
 * Follow and copy the link, beside the story's main button.
 *
 * Following is how a reader hears about new chapters: the bell in the header
 * lights when a followed story has grown. Opening the story counts as having
 * seen what is there, which is what clears it. The number of followers is
 * public; who they are is shown to nobody, the author included.
 */
export default function StoryActions({ storyId }: { storyId: string }) {
  const { user } = useAuth();
  const [state, setState] = useState<FollowState | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  /** Pressed while signed out: followed once the reader has signed in. */
  const pending = useRef(false);

  useEffect(() => {
    let live = true;
    api
      .followState(storyId)
      .then((s) => {
        if (!live) return;
        setState(s);
        if (s.following) {
          // Looking at the story is seeing its new chapters.
          void api.followSeen(storyId).then(followsChanged).catch(() => {});
        } else if (pending.current && user) {
          pending.current = false;
          void toggle(s);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyId, user?.id]);

  async function toggle(current = state) {
    if (!current || busy) return;
    if (!user) {
      pending.current = true;
      signIn('Đăng nhập để theo dõi truyện và biết ngay khi có chương mới.');
      return;
    }
    setBusy(true);
    try {
      setState(current.following ? await api.unfollow(storyId) : await api.follow(storyId));
      followsChanged();
    } catch {
      // Left as it was; the button still says the truth.
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    const url = `${window.location.origin}/doc/${storyId}`;
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      // Browsers inside other apps often block the clipboard API.
      const box = document.createElement('textarea');
      box.value = url;
      box.style.position = 'fixed';
      box.style.opacity = '0';
      document.body.appendChild(box);
      box.select();
      const ok = document.execCommand('copy');
      box.remove();
      if (!ok) return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2200);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {state && (
        <button
          type="button"
          onClick={() => void toggle()}
          disabled={busy}
          aria-pressed={state.following}
          title={state.following ? 'Bấm để bỏ theo dõi' : 'Nhận báo khi có chương mới'}
          className={`btn btn-ghost ${state.following ? 'border-[var(--color-accent-line)] text-[var(--color-accent)]' : ''}`}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill={state.following ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
            <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9Z" />
            <path d="M10 19a2 2 0 0 0 4 0" strokeLinecap="round" />
          </svg>
          {state.following ? 'Đang theo dõi' : 'Theo dõi'}
        </button>
      )}
      <button type="button" onClick={() => void copyLink()} className="btn btn-ghost">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M9 9h11v11H9zM5 15H4V4h11v1" />
        </svg>
        <span role="status">{copied ? 'Đã chép link' : 'Chép link'}</span>
      </button>
      {state && (
        <span className="text-[12.5px] tabular-nums text-[var(--color-muted)]">
          {state.followers.toLocaleString('vi-VN')} người theo dõi
        </span>
      )}
    </div>
  );
}
