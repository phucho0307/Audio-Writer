'use client';

import { useEffect, useRef, useState } from 'react';
import { isNarrating, onNarrating } from '@/lib/ambience';
import { playUrl, quietUrl, useMusicChoice } from '@/lib/background-music';
import { pageVolumeIgnored } from '@/lib/page-volume';
import { silentWav } from '@/lib/silence';

/**
 * The chosen music, playing whenever a story is being read aloud.
 *
 * Mounted once in the layout rather than in each player, for two reasons:
 * there are two players (the chapter strip and the whole-story playlist) and
 * either can be the one talking; and the layout outlives a page, so moving to
 * the next chapter does not restart the song. Another story does: its music
 * starts from the top, not from where the last story left off.
 *
 * It follows narration through the same signal the fog does. When the
 * listener pauses, the music goes with the voice at once. Only when a chapter
 * runs out (and the next may be about to start) does it wait a few seconds
 * before deciding narration is really over, then fade out.
 */
const LINGER_MS = 4_000;
const FADE_IN_MS = 1_200;
const FADE_OUT_MS = 1_200;
/** Out on a pause: quick enough to feel like the same button, not a cut. */
const PAUSE_FADE_MS = 200;

/** The story this page belongs to: both players live under one of these. */
const storyHere = () => location.pathname.match(/^\/(?:doc|stories)\/([^/]+)/)?.[1] ?? null;

/** Whether a story is being read aloud, which one, and how gently to stop when it ends. */
function useLive() {
  const [live, setLive] = useState(false);
  /** The story last read aloud. Kept through pauses; changes when another one starts. */
  const [story, setStory] = useState<string | null>(null);
  const fadeOut = useRef(FADE_OUT_MS);
  useEffect(() => {
    const begin = () => {
      setStory((last) => storyHere() ?? last);
      setLive(true);
    };
    if (isNarrating()) begin();
    let linger: ReturnType<typeof setTimeout> | undefined;
    const stop = onNarrating((on, gap) => {
      clearTimeout(linger);
      if (on) begin();
      else if (gap) {
        linger = setTimeout(() => {
          fadeOut.current = FADE_OUT_MS;
          setLive(false);
        }, LINGER_MS);
      } else {
        fadeOut.current = PAUSE_FADE_MS;
        setLive(false);
      }
    });
    // Back on screen after the phone froze the page: a timer that was due
    // while it slept may not have run, so ask again rather than trust it.
    const wake = () => {
      if (document.hidden || isNarrating()) return;
      clearTimeout(linger);
      fadeOut.current = PAUSE_FADE_MS;
      setLive(false);
    };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('pageshow', wake);
    return () => {
      clearTimeout(linger);
      stop();
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('pageshow', wake);
    };
  }, []);
  return { live, story, fadeOut };
}

/**
 * Keeps the music silent whenever it is not wanted, whoever started it.
 *
 * A phone can start a media element by itself: iPhone resumes whatever was
 * playing when the page was put away, and the lock screen's play button may
 * belong to the music rather than the narrator. So the story ended, both went
 * quiet, and opening the site again brought the music back alone. Any start
 * that the page did not ask for is undone at once, and so is music found
 * playing when the page comes back.
 */
function useStayQuiet(
  ref: React.RefObject<HTMLAudioElement | null>,
  wanted: React.MutableRefObject<boolean>,
  allowed: React.MutableRefObject<boolean>,
) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => {
      if (!wanted.current && !allowed.current && !el.paused) el.pause();
    };
    const onShow = () => {
      if (!document.hidden) check();
    };
    el.addEventListener('play', check);
    el.addEventListener('playing', check);
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
    return () => {
      el.removeEventListener('play', check);
      el.removeEventListener('playing', check);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('pageshow', onShow);
    };
  });
}

export default function BackgroundMusic() {
  // Decided after mount: the server cannot know, and its markup has to match.
  const [quiet, setQuiet] = useState<boolean | null>(null);
  useEffect(() => setQuiet(pageVolumeIgnored()), []);
  if (quiet === null) return null;
  return quiet ? <QuietMusic /> : <Music />;
}

function Music() {
  const { track, output: level } = useMusicChoice();
  const ref = useRef<HTMLAudioElement>(null);
  const { live, story, fadeOut } = useLive();
  // How much of the music level is let through: ramps to 0 before a pause and back up after a play.
  const gain = useRef(0);
  const ramp = useRef(0);
  const wanted = useRef(false);
  /** True while fading out: still sounding, on purpose. */
  const fading = useRef(false);
  /** The story the song was last playing under. */
  const under = useRef<string | null>(null);
  useStayQuiet(ref, wanted, fading);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const want = live && track !== null;
    const target = want ? 1 : 0;
    wanted.current = want;
    fading.current = !want && !el.paused;
    clearInterval(ramp.current);
    const another = want && under.current !== story;
    if (want && (el.paused || another)) {
      gain.current = 0;
      el.volume = 0;
      if (another) el.currentTime = 0;
      under.current = story;
      void el.play().catch(() => {});
    }
    const from = gain.current;
    const start = performance.now();
    const ms = want ? FADE_IN_MS : fadeOut.current;
    // A timer, not animation frames: those stop in a hidden tab or behind a
    // locked screen, which is exactly where a listener pauses from, and the
    // music would then play on with nothing to stop it.
    const step = () => {
      const t = Math.min(1, (performance.now() - start) / ms);
      gain.current = from + (target - from) * t;
      el.volume = Math.max(0, Math.min(1, level * gain.current));
      if (t < 1) return;
      clearInterval(ramp.current);
      fading.current = false;
      if (!want) el.pause();
    };
    ramp.current = window.setInterval(step, 30);
    step();
    return () => clearInterval(ramp.current);
  }, [live, story, track, level, fadeOut]);

  if (!track) return null;
  return <audio ref={ref} src={playUrl(track)} loop preload="none" aria-hidden />;
}

/**
 * The iPhone version: a plain element playing a copy of the track that is
 * already quiet, because iPhone ignores a page's volume and a plain element is
 * what goes on playing behind a locked screen. No fades, since there is no
 * volume to move.
 *
 * iPhone lets an element start by itself only after it has once started
 * inside a tap. So the first tap on a button, on a page with a narrator,
 * plays a moment of silence through this one, and it is kept for good after.
 */
function QuietMusic() {
  const { track, output: level } = useMusicChoice();
  const ref = useRef<HTMLAudioElement>(null);
  const { live, story } = useLive();
  const wanted = useRef(false);
  /** The story the song was last playing under. */
  const under = useRef<string | null>(null);
  /** True during the moment of silence that unlocks the element. */
  const unlocking = useRef(false);
  useStayQuiet(ref, wanted, unlocking);

  useEffect(() => {
    let done = false;
    const unlock = (e: Event) => {
      const el = ref.current;
      if (done || !el || !(e.target as Element | null)?.closest?.('button')) return;
      if (!document.querySelector('audio:not([aria-hidden])')) return;
      if (!el.src) el.src = URL.createObjectURL(silentWav(0.5));
      unlocking.current = true;
      el.play().then(
        () => {
          done = true;
          unlocking.current = false;
          if (!wanted.current) el.pause();
        },
        () => {
          unlocking.current = false;
        },
      );
    };
    document.addEventListener('click', unlock, true);
    return () => document.removeEventListener('click', unlock, true);
  }, []);

  const url = live && level > 0 && track ? quietUrl(track) : null;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    wanted.current = url !== null;
    if (!url) {
      el.pause();
      return;
    }
    if (el.src !== url) el.src = url;
    else if (under.current !== story) el.currentTime = 0;
    under.current = story;
    void el.play().catch(() => {});
  }, [url, story]);

  return <audio ref={ref} loop preload="none" aria-hidden />;
}
