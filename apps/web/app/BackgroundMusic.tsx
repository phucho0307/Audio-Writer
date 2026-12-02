'use client';

import { useEffect, useRef, useState } from 'react';
import { isNarrating, onNarrating } from '@/lib/ambience';
import { useMusicChoice } from '@/lib/background-music';
import { pageVolumeIgnored } from '@/lib/page-volume';
import { decodeTrack, wavAt } from '@/lib/quiet-music';

/**
 * The chosen music, playing whenever a story is being read aloud.
 *
 * Mounted once in the layout rather than in each player, for two reasons:
 * there are two players (the chapter strip and the whole-story playlist) and
 * either can be the one talking; and the layout outlives a page, so moving to
 * the next chapter does not restart the song.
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

/** Whether a story is being read aloud, and how gently to stop when it ends. */
function useLive() {
  const [live, setLive] = useState(false);
  const fadeOut = useRef(FADE_OUT_MS);
  useEffect(() => {
    setLive(isNarrating());
    let linger: ReturnType<typeof setTimeout> | undefined;
    const stop = onNarrating((on, gap) => {
      clearTimeout(linger);
      if (on) setLive(true);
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
    return () => {
      clearTimeout(linger);
      stop();
    };
  }, []);
  return { live, fadeOut };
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
  const { live, fadeOut } = useLive();
  // How much of the music level is let through: ramps to 0 before a pause and back up after a play.
  const gain = useRef(0);
  const ramp = useRef(0);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const want = live && track !== null;
    const target = want ? 1 : 0;
    clearInterval(ramp.current);
    if (want && el.paused) {
      gain.current = 0;
      el.volume = 0;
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
      if (!want) el.pause();
    };
    ramp.current = window.setInterval(step, 30);
    step();
    return () => clearInterval(ramp.current);
  }, [live, track, level, fadeOut]);

  if (!track) return null;
  return <audio ref={ref} src={track.url} loop preload="none" aria-hidden />;
}

/** Half a second of nothing, at the rate the real thing uses. */
const silence = () => URL.createObjectURL(wavAt(new Int16Array(11_025), 0));
const RELEVEL_MS = 200;

/**
 * The iPhone version: a plain element playing a file that is already quiet,
 * because that is what goes on playing behind a locked screen. See
 * lib/quiet-music. No fades, since there is no volume to move.
 *
 * iPhone lets an element start by itself only after it has once started
 * inside a tap. So the first tap on a button, on a page with a narrator,
 * plays a moment of silence through this one, and it is kept for good after.
 */
function QuietMusic() {
  const { track, output: level } = useMusicChoice();
  const ref = useRef<HTMLAudioElement>(null);
  const { live } = useLive();
  const wanted = useRef(false);
  /** What the element holds, as "track url|level". */
  const holds = useRef({ track: '', level: -1, src: '' });

  useEffect(() => {
    let done = false;
    const unlock = (e: Event) => {
      const el = ref.current;
      if (done || !el || !(e.target as Element | null)?.closest?.('button')) return;
      if (!document.querySelector('audio:not([aria-hidden])')) return;
      if (!el.src) el.src = silence();
      el.play().then(
        () => {
          done = true;
          if (!wanted.current) el.pause();
        },
        () => {},
      );
    };
    document.addEventListener('click', unlock, true);
    return () => document.removeEventListener('click', unlock, true);
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const url = live && level > 0 ? track?.url : undefined;
    wanted.current = Boolean(url);
    if (!url) {
      el.pause();
      return;
    }
    let dropped = false;
    const start = () => {
      decodeTrack(url).then((samples) => {
        if (dropped) return;
        const now = holds.current;
        if (now.track !== url || now.level !== level) {
          const at = now.track === url ? el.currentTime : 0;
          const src = URL.createObjectURL(wavAt(samples, level));
          el.src = src;
          el.currentTime = at;
          if (now.src) URL.revokeObjectURL(now.src);
          holds.current = { track: url, level, src };
        }
        void el.play().catch(() => {});
      }, () => {});
    };
    // A slider being dragged asks for many levels; only the last is made.
    const timer = setTimeout(start, holds.current.track === url && holds.current.level !== level ? RELEVEL_MS : 0);
    return () => {
      dropped = true;
      clearTimeout(timer);
    };
  }, [live, track, level]);

  return <audio ref={ref} loop aria-hidden />;
}
