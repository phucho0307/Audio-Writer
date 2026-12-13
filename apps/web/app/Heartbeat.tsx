'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';
import { COUNTED, whenPerson } from '@/lib/person';
import { setOnline, visitorId } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

const EVERY_MS = 60_000;
/**
 * Two early beats and one on the way out. With only one a minute, everyone
 * who left within the first minute looked as if they had stayed no time.
 */
const EARLY_MS = [10_000, 30_000];

/**
 * COUNTED is there for as long as this tab lives, reloads included. Its
 * absence means the site was just opened: the first beat then counts one more
 * visit, which is how a visitor who closed the site and came back is told apart.
 */
function justOpened(): boolean {
  try {
    return sessionStorage.getItem(COUNTED) !== '1';
  } catch {
    return false;
  }
}

/** Says "still here", about once a minute, for as long as a tab is open, in front or not. Draws nothing. */
export default function Heartbeat() {
  const { user, ready } = useAuth();
  const who = user?.id ?? null;

  useEffect(() => {
    if (!ready) return;
    const id = visitorId();
    if (!id) return;
    let alive = true;
    let last = 0;
    const beat = (leaving = false) => {
      last = Date.now();
      const fresh = justOpened();
      api.beat(id, fresh, leaving).then((r) => {
        if (fresh) {
          try {
            sessionStorage.setItem(COUNTED, '1');
          } catch {}
        }
        if (alive && r.online !== null) setOnline(r.online);
      }, () => {});
    };
    // Back on the tab after a while: do not wait for the next tick.
    // Leaving it, or closing the page: say when. While it plays in the
    // background the minute beats go on as usual.
    const back = () => {
      if (document.visibilityState === 'hidden') beat(true);
      if (document.visibilityState === 'visible' && Date.now() - last > EVERY_MS / 2) beat();
    };
    let early: ReturnType<typeof setTimeout>[] = [];
    let timer: ReturnType<typeof setInterval> | undefined;
    const cancel = whenPerson(() => {
      beat();
      early = EARLY_MS.map((ms) => setTimeout(beat, ms));
      timer = setInterval(beat, EVERY_MS);
      document.addEventListener('visibilitychange', back);
    });
    return () => {
      alive = false;
      cancel();
      early.forEach(clearTimeout);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [ready, who]);

  return null;
}
