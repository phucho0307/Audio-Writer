'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';
import { setOnline, visitorId } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

const EVERY_MS = 60_000;
/**
 * Present for as long as this tab lives, reloads included. Its absence means
 * the site was just opened: the first beat then counts one more visit, which
 * is how a visitor who closed the site and came back is told apart.
 */
const OPENED = 'aw-visit-open';

function justOpened(): boolean {
  try {
    return sessionStorage.getItem(OPENED) !== '1';
  } catch {
    return false;
  }
}

/** Says "still here" once a minute for as long as a tab is open, in front or not. Draws nothing. */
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
      last = Date.now();
      const fresh = justOpened();
      api.beat(id, fresh).then((r) => {
        if (fresh) {
          try {
            sessionStorage.setItem(OPENED, '1');
          } catch {}
        }
        if (alive && r.online !== null) setOnline(r.online);
      }, () => {});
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
