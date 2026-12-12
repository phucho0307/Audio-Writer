'use client';

import { useEffect } from 'react';
import { getDialog, getSnapshot, signIn } from '@/lib/auth';
import { useAuth } from '@/lib/useAuth';

/** Time on the site this visit, reading or listening, before the first ask. */
const FIRST_AFTER_MS = 5 * 60_000;
/** Then not again for this long, whatever the visitor did with it. */
const AGAIN_AFTER_MS = 3 * 3_600_000;
const TICK_MS = 15_000;
const KEY = 'aw-signin-nudge';
/**
 * Set once this browser has been signed in. A dropped connection on page load
 * makes a signed-in person look signed out for a moment; they are never asked.
 */
const MEMBER_KEY = 'aw-has-signed-in';
/** Pages that are about signing in already, or are no place for it. */
const NOT_ON = /^\/(dat-lai-mat-khau|xac-minh|quan-tri|chinh-sach-rieng-tu)(\/|$)/;

const REASON = 'Đăng nhập để lưu chỗ đang nghe trên mọi máy, theo dõi truyện và bình luận.';

function wasMember(): boolean {
  try {
    return localStorage.getItem(MEMBER_KEY) === '1';
  } catch {
    return true;
  }
}

function lastShown(): number {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
  } catch {
    // Storage blocked: never ask, rather than ask on every visit.
    return Date.now();
  }
}

/**
 * Now and then, asks a signed-out visitor to sign in. Draws nothing itself.
 *
 * After five minutes on the site, listening included, at most once every three
 * hours. A story being read aloud does not hold it back and is not touched by
 * it: the box only opens over the page and the sound plays on. With the
 * screen off it waits, and is there when they look at the page again. Not
 * while they are typing, or when the sign-in box is already open. Never to
 * someone signed in, or who has ever signed in on this browser.
 */
export default function SignInNudge() {
  const { user, ready } = useAuth();

  useEffect(() => {
    if (!user) return;
    try {
      localStorage.setItem(MEMBER_KEY, '1');
    } catch {
      // Nothing to remember it in; wasMember() already says yes.
    }
  }, [user]);

  useEffect(() => {
    if (!ready || user || wasMember()) return;
    if (Date.now() - lastShown() < AGAIN_AFTER_MS) return;

    // The clock, not visible time: five minutes of listening with the screen
    // off count too. A hidden page's timers are slowed, so the page coming
    // back into view checks at once rather than at the next tick.
    const since = Date.now();
    let done = false;
    const check = () => {
      if (done || document.visibilityState !== 'visible') return;
      if (Date.now() - since < FIRST_AFTER_MS) return;
      if (getSnapshot().user || wasMember()) return stop();
      if (NOT_ON.test(location.pathname) || getDialog().open) return;
      const typing = document.activeElement;
      if (typing instanceof HTMLElement && (typing.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(typing.tagName))) return;

      try {
        localStorage.setItem(KEY, String(Date.now()));
      } catch {
        return;
      }
      stop();
      signIn(REASON);
    };
    const tick = setInterval(check, TICK_MS);
    document.addEventListener('visibilitychange', check);
    function stop() {
      done = true;
      clearInterval(tick);
      document.removeEventListener('visibilitychange', check);
    }
    return stop;
    // Moving between pages does not restart the count.
  }, [ready, user]);

  return null;
}
