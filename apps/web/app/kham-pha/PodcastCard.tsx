import Link from 'next/link';
import RatingBadge from '../Rating';
import { postedAgo } from '@/lib/posted';
import type { ShelfItem } from '@/lib/shelf';

/** The same bar heights for the same episode, every time: a voice memo's waveform. */
function bars(seed: string, n: number): number[] {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 0x01000193);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
    h = Math.imul(h ^ (h >>> 12), 0x297a2d39);
    // A speaking voice: louder in the middle of a breath, quieter at its ends.
    const envelope = 0.45 + 0.55 * Math.sin((Math.PI * (i + 0.5)) / n);
    out.push(0.18 + 0.82 * envelope * (((h ^ (h >>> 15)) >>> 0) / 2 ** 32));
  }
  return out;
}

/**
 * A Podcast tâm sự episode, made of type and sound instead of a cover image:
 * an opening quote, the title, the first lines of the story, and a waveform
 * drawn from the episode's id with its length beside it.
 */
export default function PodcastCard({ item }: { item: ShelfItem }) {
  const wave = bars(item.id, 40);
  return (
    <Link
      href={item.href}
      className="group flex h-full flex-col gap-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-5 transition-colors hover:border-[var(--color-accent-line)]"
    >
      <div className="flex items-start justify-between gap-3">
        <span aria-hidden className="display -mb-4 -mt-1 select-none text-[3.4rem] leading-none text-[var(--color-accent)] opacity-70">
          “
        </span>
        <span className="pt-1 text-[11.5px] text-[var(--color-faint)]" suppressHydrationWarning>
          {item.posted !== null && postedAgo(item.posted)}
        </span>
      </div>

      <h3 className="display line-clamp-3 text-[19px] leading-[1.25] [text-wrap:balance] transition-colors group-hover:text-[var(--color-accent)]">
        {item.title}
      </h3>
      {item.synopsis && (
        <p className="line-clamp-4 text-[13.5px] leading-[1.65] text-[var(--color-muted)]">{item.synopsis}</p>
      )}

      <div className="mt-auto flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <span
            aria-hidden
            className="grid h-9 w-9 flex-none place-items-center rounded-full bg-[var(--color-accent)] text-[var(--color-on-accent)] transition-transform group-hover:scale-105"
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M7 4.5v15l13-7.5z" /></svg>
          </span>
          <svg viewBox={`0 0 ${wave.length * 4} 28`} preserveAspectRatio="none" className="h-7 min-w-0 flex-1" aria-hidden>
            {wave.map((v, i) => (
              <rect
                key={i}
                x={i * 4 + 0.75}
                y={14 - v * 13}
                width="2.5"
                height={v * 26}
                rx="1.25"
                className="fill-[var(--color-line-strong)] transition-colors group-hover:fill-[var(--color-accent)]"
              />
            ))}
          </svg>
          <span className="flex-none text-[12px] tabular-nums text-[var(--color-muted)]">{item.minutes} phút</span>
        </div>
        <p className="truncate text-[11.5px] text-[var(--color-faint)]">{item.genres.join(' · ')}</p>
        <div className="flex items-center justify-between gap-2 border-t border-[var(--color-line)] pt-2.5 text-[12px]">
          <span className="min-w-0 truncate text-[var(--color-muted)]">{item.author.name}</span>
          {item.rating && <RatingBadge rating={item.rating} className="flex-none text-[12px]" />}
        </div>
      </div>
    </Link>
  );
}
