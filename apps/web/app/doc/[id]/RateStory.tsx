'use client';

import { useEffect, useState } from 'react';
import { api, type RatingSummary } from '@/lib/api';
import { signIn } from '@/lib/auth';
import { useAuth } from '@/lib/useAuth';
import { progressOf } from '@/lib/progress';
import { dropStar, heldStar, holdStar } from '@/lib/held-star';

const STAR =
  'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z';
const WORDS = ['', 'Dở', 'Tạm', 'Được', 'Hay', 'Rất hay'];

/** Asking in the player, rather than waiting on the story's page. */
export interface Invite {
  /** The chapter just heard: proof of listening once a finished story has left the "đang nghe" list. */
  heard: { branchId: string | null; depth: number };
  onClose: () => void;
}

/**
 * Where a reader gives a story stars.
 *
 * Says plainly why it is not available when it is not - signed out, not read
 * yet, your own story - rather than showing stars that do nothing when
 * clicked.
 */
export default function RateStory({
  storyId,
  fromFirst = false,
  scored = false,
  invite,
}: {
  storyId: string;
  /** The score shows from the first rating, not from the fifth. */
  fromFirst?: boolean;
  /** The page already shows a score above, so "nobody has rated" is not said under it. */
  scored?: boolean;
  /** Shown as a question that can be closed; nothing at all to someone who has already rated. */
  invite?: Invite;
}) {
  const { user } = useAuth();
  const [r, setR] = useState<RatingSummary | null>(null);
  const [hover, setHover] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Had already rated when this opened. */
  const [rated, setRated] = useState(false);

  useEffect(() => {
    let live = true;
    api
      .storyRating(storyId)
      .then(async (summary) => {
        // Read on this device before signing in: the server has not heard
        // yet. Tell it, and ask again, rather than say "read it first" to
        // someone who just did.
        const local = progressOf(storyId);
        if (summary.reason === 'READ_FIRST' && user && (local || invite)) {
          await api
            .saveProgress(
              storyId,
              local
                ? { branchId: local.branchId, depth: local.chapter - 1, at: local.at, updatedAt: local.updatedAt }
                : { ...invite!.heard, at: 0, updatedAt: Date.now() },
            )
            .catch(() => {});
          // Finished, so it does not go back on the list. Having read it stays on record.
          if (!local) await api.forgetProgress(storyId).catch(() => {});
          summary = await api.storyRating(storyId);
        }
        if (!live) return;
        setRated(summary.mine !== null && !heldStar(storyId));
        setR(summary);
      })
      .catch(() => live && setR(null));
    return () => {
      live = false;
    };
    // The invitation is about the chapter on screen, which does not change under it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storyId, user?.id]);

  // Stars tapped while signed out: applied once the reader has signed in,
  // so signing in is a detour on the way to rating, not a restart.
  useEffect(() => {
    if (!r || r.reason === 'SIGN_IN') return;
    const n = heldStar(storyId);
    if (!n) return;
    dropStar();
    if (r.canRate && r.mine !== n) void rate(n);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r]);

  if (!r || r.reason === 'OWN_STORY' || (invite && rated)) return null;

  async function rate(stars: number) {
    if (r!.reason === 'SIGN_IN') {
      holdStar(storyId, stars);
      signIn('Đăng nhập để chấm sao truyện này.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      setR(stars === r!.mine ? await api.unrateStory(storyId) : await api.rateStory(storyId, stars));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const shown = hover || r.mine || 0;
  // Signed out still taps through - to the sign-in dialog.
  const disabled = (!r.canRate && r.reason !== 'SIGN_IN') || busy;

  const stars = (
    <>
      <div
        role="radiogroup"
        aria-label="Chấm sao cho truyện"
        className="flex"
        onMouseLeave={() => setHover(0)}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            role="radio"
            aria-checked={r.mine === n}
            aria-label={`${n} sao, ${WORDS[n]}`}
            title={r.mine === n ? 'Bấm lần nữa để bỏ chấm' : WORDS[n]}
            disabled={disabled}
            onMouseEnter={() => !disabled && setHover(n)}
            onFocus={() => !disabled && setHover(n)}
            onBlur={() => setHover(0)}
            onClick={() => void rate(n)}
            className={`${invite ? 'p-1' : 'p-0.5'} transition-transform enabled:hover:scale-110 disabled:cursor-not-allowed`}
          >
            <svg
              width={invite ? 24 : 20}
              height={invite ? 24 : 20}
              viewBox="0 0 24 24"
              fill={invite && n > shown ? 'none' : 'currentColor'}
              stroke={invite ? 'currentColor' : undefined}
              strokeWidth={1.5}
              strokeLinejoin="round"
              aria-hidden
              // Asked for, they are outlined in gold: faint grey ones on a dark card go unseen.
              className={invite || n <= shown ? 'text-[var(--color-accent)]' : 'text-[var(--color-line-strong)]'}
            >
              <path d={STAR} />
            </svg>
          </button>
        ))}
      </div>
      {shown > 0 && <span className="text-[12.5px] text-[var(--color-ink)]">{WORDS[shown]}</span>}
    </>
  );
  const failed = error && <p role="alert" className="text-[12px] text-[var(--color-son)]">{error}</p>;

  if (invite) {
    return (
      <div
        role="region"
        aria-label="Mời đánh giá truyện"
        className="mx-auto flex w-full max-w-[42rem] items-start gap-3 rounded-[10px] border border-[var(--color-accent-line)] bg-[color-mix(in_oklab,var(--color-surface)_96%,transparent)] px-4 py-3 shadow-[0_8px_30px_rgb(0_0_0/0.35)] backdrop-blur-xl"
      >
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-1">
          <p aria-live="polite" className="text-[13.5px] font-medium text-[var(--color-ink)]">
            {r.mine ? 'Cảm ơn bạn đã chấm!' : 'Nghe hết chương rồi. Bạn thấy truyện này thế nào?'}
          </p>
          <div className="flex items-center gap-x-3">{stars}</div>
          {failed}
        </div>
        <button type="button" onClick={invite.onClose} className="btn btn-quiet btn-sm flex-none">
          {r.mine ? 'Đóng' : 'Để sau'}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-[12.5px] text-[var(--color-muted)]">
          {r.mine ? 'Bạn chấm' : 'Chấm truyện này'}
        </span>
        {stars}
      </div>

      <p className="text-[12px] text-[var(--color-faint)]">
        {r.reason === 'READ_FIRST' ? (
          'Đọc hoặc nghe ít nhất một chương rồi hãy chấm sao.'
        ) : r.average === null ? (
          r.count > 0
            ? `${r.count} người đã chấm.${fromFirst ? '' : ' Đủ 5 lượt sẽ hiện điểm.'}`
            : scored
              ? null
              : 'Chưa ai chấm. Hãy là người đầu tiên.'
        ) : null}
      </p>
      {failed}
    </div>
  );
}
