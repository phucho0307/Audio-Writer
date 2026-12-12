'use client';

import { useEffect, useState } from 'react';
import { api, type HomeShelf } from '@/lib/api';
import type { ShelfItem } from '@/lib/shelf';
import Hero from './Hero';
import { ScrollTrigger } from '@/lib/motion';
import Features from './Features';
import Journey from './Journey';
import Bento from './Bento';
import TodayConfession from './TodayConfession';
import LatestStories from './LatestStories';
import { Faq, FinalCta } from './Closing';

/** How many sections follow the first screen. */
const SECTIONS = 5;

/**
 * The front door.
 *
 * What Nhịp Bút is, in the voice of the people it is for, with the
 * product itself on the page rather than described: real covers in the hero,
 * working miniatures of each feature, and counts summed from the live
 * catalogue. The writer's own shelf, which used to live here, is at /cua-toi.
 *
 * Public and needs no account - the first visit is the one that decides
 * whether there is a second.
 */
export default function Landing({ home, today, latest }: { home: HomeShelf | null; today: ShelfItem | null; latest: ShelfItem[] }) {
  const [shown, setShown] = useState(home);

  // Normally the stories came with the page. When the API was slow or down
  // just then, the browser asks for them itself.
  useEffect(() => {
    if (home) return;
    api
      .homeShelf()
      .then(setShown)
      // The page reads fine without the catalogue: the hero loses its covers
      // and the counters stay hidden, and nothing claims a number it lacks.
      .catch(() => {});
  }, [home]);

  // The sections further down are in the page from the start, but a weak
  // phone lays them out only after the first screen is showing. Scroll
  // positions are measured again once they have their real heights.
  // One at a time, so no single step holds the page up; all at once for
  // someone already scrolling.
  const [ready, setReady] = useState(0);
  useEffect(() => {
    if (ready >= SECTIONS) {
      ScrollTrigger.refresh();
      return;
    }
    const t = setTimeout(() => setReady((n) => n + 1), ready ? 120 : 400);
    const all = () => setReady(SECTIONS);
    window.addEventListener('scroll', all, { once: true, passive: true });
    return () => {
      clearTimeout(t);
      window.removeEventListener('scroll', all);
    };
  }, [ready]);

  const stories = shown?.stories ?? [];
  const totals = shown?.totals;

  return (
    <main className="overflow-x-clip">
      <Hero stories={stories} totals={totals} />
      {today && <TodayConfession item={today} />}
      {latest.length > 0 && <LatestStories items={latest} />}
      <noscript>
        <style>{'.later{content-visibility:visible}'}</style>
      </noscript>
      <Later on={ready > 0}><Features /></Later>
      <Later on={ready > 1}><Journey /></Later>
      <Later on={ready > 2}><Bento totals={totals} /></Later>
      <Later on={ready > 3}><Faq /></Later>
      <Later on={ready > 4}><FinalCta /></Later>
    </main>
  );
}

function Later({ on, children }: { on: boolean; children: React.ReactNode }) {
  return <div className={on ? undefined : 'later'}>{children}</div>;
}
