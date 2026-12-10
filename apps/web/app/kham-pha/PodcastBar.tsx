'use client';

import { useEffect, useRef, useState } from 'react';
import { api, type ShelfFollowState } from '@/lib/api';
import { signIn } from '@/lib/auth';
import { followsChanged } from '@/lib/follows';
import { useAuth } from '@/lib/useAuth';

/**
 * Above the "Podcast tâm sự" shelf: when new episodes come out, following the
 * shelf (the bell lights on each new one), and sending your own story.
 *
 * Opening the shelf while following it counts as having seen what is new.
 */
export default function PodcastBar() {
  const { user } = useAuth();
  const [state, setState] = useState<ShelfFollowState | null>(null);
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  /** Pressed while signed out: followed once the reader has signed in. */
  const pending = useRef(false);

  useEffect(() => {
    let live = true;
    api
      .shelfFollowState('podcast')
      .then((s) => {
        if (!live) return;
        setState(s);
        if (s.following) {
          if (s.newEpisodes > 0) void api.shelfSeen('podcast').then(followsChanged).catch(() => {});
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
  }, [user?.id]);

  async function toggle(current = state) {
    if (!current || busy) return;
    if (!user) {
      pending.current = true;
      signIn('Đăng nhập để theo dõi Podcast tâm sự và biết ngay khi có tập mới.');
      return;
    }
    setBusy(true);
    try {
      setState(current.following ? await api.unfollowShelf('podcast') : await api.followShelf('podcast'));
      followsChanged();
    } catch {
      // Left as it was; the button still says the truth.
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-[13.5px] text-[var(--color-muted)]">
          Mỗi tập vài phút. Có hẹn giờ tắt nếu bạn nghe trước lúc ngủ.
        </p>
        <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
          {state && (
            <button
              type="button"
              onClick={() => void toggle()}
              disabled={busy}
              aria-pressed={state.following}
              title={state.following ? 'Bấm để bỏ theo dõi' : 'Nhận báo khi có tập mới'}
              className={`btn btn-ghost btn-sm ${state.following ? 'border-[var(--color-accent-line)] text-[var(--color-accent)]' : ''}`}
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill={state.following ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden>
                <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9Z" />
                <path d="M10 19a2 2 0 0 0 4 0" strokeLinecap="round" />
              </svg>
              {state.following ? 'Đang theo dõi' : 'Theo dõi'}
              {state.followers > 0 && <span className="tabular-nums opacity-60">{state.followers}</span>}
            </button>
          )}
          <button type="button" onClick={() => setWriting((v) => !v)} aria-expanded={writing} className="btn btn-primary btn-sm">
            Gửi tâm sự của bạn
          </button>
        </div>
      </div>
      {writing && <ConfessionForm signedIn={Boolean(user)} onDone={() => setWriting(false)} />}
    </div>
  );
}

const MAX = 8000;

function ConfessionForm({ signedIn, onDone }: { signedIn: boolean; onDone: () => void }) {
  const [body, setBody] = useState('');
  const [contact, setContact] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent'>('idle');
  const [error, setError] = useState<string | null>(null);

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setState('sending');
    setError(null);
    try {
      await api.sendFeedback({
        kind: 'STORY',
        body: body.trim(),
        ...(!signedIn && contact.trim() ? { contact: contact.trim() } : {}),
        page: '/kham-pha?ke=podcast',
      });
      setState('sent');
      setBody('');
    } catch (err) {
      setError((err as Error).message);
      setState('idle');
    }
  }

  if (state === 'sent') {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 text-[13.5px]">
        <p>Đã nhận câu chuyện của bạn. Cảm ơn bạn đã tin và kể.</p>
        <button type="button" onClick={onDone} className="btn btn-quiet btn-sm">Đóng</button>
      </div>
    );
  }

  return (
    <form onSubmit={send} className="flex flex-col gap-2.5">
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] text-[var(--color-muted)]">
          Chuyện bạn chưa kể với ai. Không ghi tên thật, và câu chuyện có thể được chọn kể thành một tập.
        </span>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          maxLength={MAX}
          rows={6}
          required
          placeholder="Mình chưa từng kể chuyện này với ai…"
          className="field resize-y leading-relaxed"
        />
      </label>
      {!signedIn && (
        <input
          value={contact}
          onChange={(e) => setContact(e.target.value)}
          maxLength={254}
          placeholder="Email của bạn (không bắt buộc)"
          className="field"
        />
      )}
      {error && <p className="text-[13px] text-[var(--color-son)]">{error}</p>}
      <div className="flex items-center gap-3">
        <button type="submit" disabled={state === 'sending' || body.trim().length < 5} className="btn btn-primary btn-sm">
          {state === 'sending' ? 'Đang gửi…' : 'Gửi'}
        </button>
        <span className="text-[11.5px] tabular-nums text-[var(--color-faint)]">{body.length}/{MAX}</span>
      </div>
    </form>
  );
}
