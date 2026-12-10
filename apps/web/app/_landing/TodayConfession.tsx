import Link from 'next/link';
import type { ShelfItem } from '@/lib/shelf';
import Reveal from '../Reveal';
import Waveform from './Waveform';

/**
 * "Tâm sự hôm nay": one Podcast tâm sự episode a day, the same for everyone
 * until midnight in Vietnam. Right under the first screen, so a visitor can
 * press play on something short before deciding anything else.
 */
export default function TodayConfession({ item }: { item: ShelfItem }) {
  return (
    <section className="mx-auto max-w-[1180px] px-5 pt-16 sm:px-8 sm:pt-24">
      <Reveal className="flex flex-col gap-6 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-6 sm:flex-row sm:items-center sm:gap-10 sm:p-10">
        <div className="flex min-w-0 flex-1 flex-col items-start gap-4">
          <span className="label label-accent">Tâm sự hôm nay</span>
          <h2 className="display text-[clamp(1.6rem,3.4vw,2.5rem)] leading-[1.1] [text-wrap:balance]">{item.title}</h2>
          {item.synopsis && (
            <p className="line-clamp-3 max-w-[60ch] text-[15px] leading-[1.7] text-[var(--color-muted)]">{item.synopsis}</p>
          )}
          <p className="text-[12.5px] text-[var(--color-faint)]">
            {[item.minutes ? `${item.minutes} phút nghe` : null, ...item.genres.slice(0, 3)].filter(Boolean).join(' · ')}
          </p>
          <div className="flex flex-wrap gap-2">
            <Link href={item.href} className="btn btn-primary">Nghe ngay</Link>
            <Link href="/kham-pha?ke=podcast" className="btn btn-ghost">Thêm tâm sự</Link>
          </div>
        </div>
        <div aria-hidden className="hidden w-[260px] flex-none sm:block">
          <Waveform />
        </div>
      </Reveal>
    </section>
  );
}
