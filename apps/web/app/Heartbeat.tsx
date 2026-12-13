'use client';

import { useEffect } from 'react';
import { api } from '@/lib/api';
import { COUNTED, whenPerson } from '@/lib/person';
import { setOnline, TAB, visitorId } from '@/lib/presence';
import { useAuth } from '@/lib/useAuth';

const EVERY_MS = 60_000;
const ADMIN_EVERY_MS = 10_000;
const SETTLE_MS = 3_000;
const SOUND = ['play', 'pause', 'ended'] as const;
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

/** Every sound on the site comes from an <audio> in the page. */
const playing = () => [...document.querySelectorAll('audio')].some((a) => !a.paused && !a.ended);
/** Looking at the site, or listening to it with the screen off. */
const here = () => document.visibilityState === 'visible' || playing();

/**
 * Says "still here" about once a minute while someone is looking or listening,
 * and "gone" the moment they are not. Draws nothing.
 */
export default function Heartbeat() {
  const { user, ready } = useAuth();
  const who = user?.id ?? null;
  // The owner's number is only as fresh as their own last beat.
  const every = user?.role === 'ADMIN' ? ADMIN_EVERY_MS : EVERY_MS;

  useEffect(() => {
    if (!ready) return;
    const id = visitorId();
    if (!id) return;
    let alive = true;
    /** Whether the server thinks this tab is here. */
    let told = false;
    let closed = false;
    let goodbye: Promise<unknown> = Promise.resolve();

    const send = (leaving: boolean) => {
      const fresh = justOpened();
      return api.beat(id, TAB, fresh, leaving).then((r) => {
        if (fresh) {
          try {
            sessionStorage.setItem(COUNTED, '1');
          } catch {}
        }
        if (alive && r.online !== null) setOnline(r.online);
      }, () => {});
    };
    const leave = () => {
      if (!told) return;
      told = false;
      goodbye = send(true);
    };
    const tick = () => {
      if (closed || !here()) return leave();
      told = true;
      // After a goodbye still on its way, or it would undo this one.
      void goodbye.then(() => {
        if (alive && told) void send(false);
      });
    };
    // Between two chapters the sound stops for an instant.
    let settle: ReturnType<typeof setTimeout> | undefined;
    const sound = () => {
      if (document.visibilityState === 'visible') return;
      clearTimeout(settle);
      settle = setTimeout(() => {
        if (here() !== told) tick();
      }, SETTLE_MS);
    };
    // Closed while playing: the sound ends with the page.
    const shut = () => {
      closed = true;
      leave();
    };
    // Kept in memory by the browser and brought back with the Back button.
    const shown = (e: PageTransitionEvent) => {
      closed = false;
      if (e.persisted) tick();
    };

    let early: ReturnType<typeof setTimeout>[] = [];
    let timer: ReturnType<typeof setInterval> | undefined;
    const cancel = whenPerson(() => {
      tick();
      early = EARLY_MS.map((ms) => setTimeout(tick, ms));
      timer = setInterval(tick, every);
      document.addEventListener('visibilitychange', tick);
      window.addEventListener('pagehide', shut);
      window.addEventListener('pageshow', shown);
      // Media events do not bubble, but they can be caught on the way down.
      for (const e of SOUND) document.addEventListener(e, sound, true);
    });
    return () => {
      alive = false;
      cancel();
      early.forEach(clearTimeout);
      clearTimeout(settle);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('pagehide', shut);
      window.removeEventListener('pageshow', shown);
      for (const e of SOUND) document.removeEventListener(e, sound, true);
    };
  }, [ready, who, every]);

  return null;
}
