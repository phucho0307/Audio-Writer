'use client';

import { useEffect } from 'react';
import { getDialog, getSnapshot, signIn } from '@/lib/auth';
import { isNarrating, onNarrating } from '@/lib/ambience';
import { useAuth } from '@/lib/useAuth';

/** Time spent looking at the site, this visit, before the first ask. */
const FIRST_AFTER_MS = 3 * 60_000;
/** Then not again for this long, whatever the visitor did with it. */
const AGAIN_AFTER_MS = 2 * 86_400_000;
/** After narration stops: the gap between chapters, or a short pause. */
const QUIET_AFTER_LISTENING_MS = 2 * 60_000;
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
 * Only after a few minutes of actually looking at the site, at most once every
 * two days, and never over a story being read aloud: not while it plays, and
 * not in the couple of minutes after it stops, which is when the next chapter
 * is on its way or the listener has paused for a moment. Nor while they are
 * typing, or when the sign-in box is already open. Never to someone signed in,
 * or who has ever signed in on this browser.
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

    let seen = 0;
    let quietUntil = isNarrating() ? Infinity : 0;
    const off = onNarrating((live) => {
      quietUntil = live ? Infinity : Date.now() + QUIET_AFTER_LISTENING_MS;
    });

    const tick = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      seen += TICK_MS;
      if (seen < FIRST_AFTER_MS) return;
      if (isNarrating() || Date.now() < quietUntil) return;
      if (getSnapshot().user || wasMember()) return clearInterval(tick);
      if (NOT_ON.test(location.pathname) || getDialog().open) return;
      const typing = document.activeElement;
      if (typing instanceof HTMLElement && (typing.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(typing.tagName))) return;

      try {
        localStorage.setItem(KEY, String(Date.now()));
      } catch {
        return;
      }
      clearInterval(tick);
      signIn(REASON);
    }, TICK_MS);

    return () => {
      clearInterval(tick);
      off();
    };
    // Moving between pages does not restart the count.
  }, [ready, user]);

  return null;
}
