'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import CoverThumb, { thumbUrl } from '../CoverThumb';
import RatingBadge from '../Rating';
import { postedAgo } from '@/lib/posted';
import type { Rating } from '@/lib/ratings';

const STAR = 'M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3l-5.9 3.3 1.3-6.6-4.9-4.6 6.6-.8z';

/**
 * One card for every shelf.
 *
 * Stories written here and Chinese novels used to be different cards, so a
 * row of covers read as several products. They are one thing to a reader: a story, its length, who wrote it, how it is
 * rated. Same slots, same order, everywhere.
 */
export default function ShelfCard({
  href,
  title,
  coverUrl,
  coverLabel,
  chapters,
  minutes,
  badge,
  synopsis,
  genres,
  author,
  rating,
  posted = null,
}: {
  href: string;
  title: string;
  coverUrl: string | null;
  /** Shown on the cover when the image is missing: who or what it is. */
  coverLabel: string;
  chapters: number;
  /** Listening time, shown instead of the chapter count. */
  minutes?: number;
  /** Extra mark on the cover, e.g. how many branches. */
  badge?: ReactNode;
  synopsis?: string | null;
  genres: string[];
  author: ReactNode;
  rating: Rating | null;
  /** When it was posted, in ms. */
  posted?: number | null;
}) {
  const [failed, setFailed] = useState(false);
  return (
    <Link
      href={href}
      className="group flex flex-col gap-3"
    >
      <div className="cover aspect-[3/4]">
        {coverUrl && !failed ? (
          <CoverThumb src={coverUrl} alt="" onFail={() => setFailed(true)} />
        ) : (
          <div className="absolute inset-0 flex flex-col justify-center gap-4 bg-[var(--color-accent-soft)] px-5">
            <span className="label text-[var(--color-accent)]">{coverLabel}</span>
            <span className="display text-xl leading-tight sm:text-2xl">{title}</span>
          </div>
        )}
        <span className="scrim label flex items-center gap-2 text-white/85">
          {minutes ? `${minutes} phút nghe` : `${chapters} chương`}
          {badge}
        </span>
      </div>

      <div className="flex flex-1 flex-col gap-1.5">
        {/* Two lines, held at two lines' height, so a row of cards stays in line. */}
        <h3 className="display line-clamp-2 min-h-[2.4em] text-[17px] leading-[1.2] transition-colors group-hover:text-[var(--color-accent)]">
          {title}
        </h3>
        <p className="line-clamp-2 min-h-[2.9em] text-[13px] leading-relaxed text-[var(--color-muted)]">{synopsis}</p>
        <p className="min-h-[1.5em] truncate text-[11.5px] text-[var(--color-faint)]">{genres.join(' · ')}</p>
        {/* The line stays when there is no date, so cards line up. */}
        <p className="min-h-[1.5em] text-[11.5px] text-[var(--color-faint)]" suppressHydrationWarning>
          {posted !== null && postedAgo(posted)}
        </p>
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-[var(--color-line)] pt-2 text-[12px]">
          <span className="min-w-0 truncate text-[var(--color-muted)]">{author}</span>
          {rating ? (
            <RatingBadge rating={rating} className="flex-none text-[12px]" />
          ) : (
            // The slot stays, so cards line up; it says plainly there is no score yet.
            <span className="flex flex-none items-center gap-1 text-[11.5px] text-[var(--color-faint)]" title="Chưa đủ lượt đánh giá">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
                <path d={STAR} />
              </svg>
              Chưa có
            </span>
          )}
        </div>
      </div>
    </Link>
  );
}
