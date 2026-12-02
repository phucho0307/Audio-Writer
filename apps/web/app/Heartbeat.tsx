'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';
import { setOnline, visitorId } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

const EVERY_MS = 60_000;

/** Reading, or listening with the screen off. A forgotten background tab is neither. */
function here(): boolean {
  return document.visibilityState === 'visible' || [...document.querySelectorAll('audio')].some((a) => !a.paused);
}

/** Says "still here" once a minute while the site is in use. Draws nothing. */
export default function Heartbeat() {
  const { user, ready } = useAuth();
  const who = user?.id ?? null;

  useEffect(() => {
    if (!ready) return;
    const id = visitorId();
    if (!id) return;
    let alive = true;
    let last = 0;
    const beat = () => {
      if (!here()) return;
      last = Date.now();
      api.beat(id).then((r) => alive && r.online !== null && setOnline(r.online), () => {});
    };
    // Back on the tab after a while: do not wait for the next tick.
    const back = () => {
      if (document.visibilityState === 'visible' && Date.now() - last > EVERY_MS / 2) beat();
    };
    beat();
    const timer = setInterval(beat, EVERY_MS);
    document.addEventListener('visibilitychange', back);
    return () => {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [ready, who]);

  return null;
}
