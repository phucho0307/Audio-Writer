'use client';

import { useState } from 'react';
import Link from 'next/link';
import { postedAgo } from '@/lib/posted';
import type { ShelfItem } from '@/lib/shelf';
import CoverThumb from '../CoverThumb';
import Reveal from '../Reveal';

/**
 * "Truyện mới đăng": the newest stories written here, so a writer who has
 * just published is seen by whoever opens the front page next.
 */
export default function LatestStories({ items }: { items: ShelfItem[] }) {
  return (
    <section className="mx-auto max-w-[1180px] px-5 pt-8 sm:px-8 sm:pt-10">
      <Reveal className="rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-6 sm:p-10">
        <h2 className="label label-accent">Truyện mới đăng</h2>
        <ul className="mt-5 grid gap-x-10 sm:grid-cols-2">
          {items.map((item) => (
            <li key={item.id} className="min-w-0 border-t border-[var(--color-line)]">
              <Row item={item} />
            </li>
          ))}
        </ul>
      </Reveal>
    </section>
  );
}

function Row({ item }: { item: ShelfItem }) {
  const [failed, setFailed] = useState(false);
  return (
    <Link href={item.href} className="group flex items-center gap-4 py-3.5">
      <span className="cover h-[64px] w-[48px] flex-none">
        {item.coverUrl && !failed ? (
          <CoverThumb src={item.coverUrl} alt="" onFail={() => setFailed(true)} />
        ) : (
          <span aria-hidden className="display absolute inset-0 grid place-items-center bg-[var(--color-accent-soft)] text-xl text-[var(--color-accent)]">
            {item.title.trim().charAt(0).toLocaleUpperCase('vi')}
          </span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="line-clamp-2 text-[15px] font-medium leading-snug transition-colors group-hover:text-[var(--color-accent)]">{item.title}</span>
        <span className="truncate text-[12.5px] text-[var(--color-muted)]">
          {[item.author.handle ? `@${item.author.handle}` : item.author.name, `${item.chapters} chương`].filter(Boolean).join(' · ')}
        </span>
      </span>
      <span className="flex-none text-[12px] text-[var(--color-faint)]" suppressHydrationWarning>
        {item.posted !== null && postedAgo(item.posted)}
      </span>
    </Link>
  );
}
