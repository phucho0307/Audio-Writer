'use client';

import { setNarrating } from './ambience';
import { wavAt } from './quiet-music';

/**
 * The one audio element that reads chapters, kept across page changes.
 *
 * A phone with its screen locked lets a page run only while it is making
 * sound. Each chapter used to bring its own element, started after a
 * countdown and a page load, so the sound stopped, the phone froze the page
 * and the next chapter never came. Now the element outlives the page: the
 * next chapter starts on it the instant the last one ends (`handOver`), and
 * the page catches up behind it. When there is nothing to play yet it plays
 * silence (`hold`), which keeps the page running until there is.
 */
export interface Handover {
  key: string;
  path: string;
  url: string;
  voice: string;
}

const AMBIENCE = 'chapter';

let el: HTMLAudioElement | null = null;
let src: string | null = null;
let holding = false;
let silence: string | null = null;
/** The chapter whose player is on screen. */
let owner: string | null = null;
/** Where the sound is going next; the page there has not mounted yet. */
let going: { key: string; path: string; handover: Handover | null } | null = null;

export function chapterAudio(): HTMLAudioElement {
  if (el) return el;
  const a = document.createElement('audio');
  a.preload = 'metadata';
  a.style.display = 'none';
  a.addEventListener('play', () => setNarrating(AMBIENCE, !holding, true));
  a.addEventListener('pause', () => setNarrating(AMBIENCE, false, a.ended || holding || going !== null));
  a.addEventListener('timeupdate', () => {
    // Left for some other page before the next chapter's player appeared.
    if (!owner && (!going || going.path !== location.pathname)) stop();
  });
  document.body.appendChild(a);
  el = a;
  return a;
}

export const isHolding = () => holding;

/** Put a chapter on the element without playing it. */
export function load(url: string | null, rate = 1): void {
  const a = chapterAudio();
  if (src === url) return;
  src = url;
  holding = false;
  a.loop = false;
  a.defaultPlaybackRate = rate;
  if (url) a.src = url;
  else {
    a.removeAttribute('src');
    a.load();
    setNarrating(AMBIENCE, false, true);
  }
  a.playbackRate = rate;
}

export function start(url: string, rate: number): void {
  load(url, rate);
  setNarrating(AMBIENCE, true);
  void chapterAudio()
    .play()
    .catch(() => setNarrating(AMBIENCE, false));
}

/** Keep sounding, silently, until the next `start`. */
export function hold(): void {
  const a = chapterAudio();
  if (holding) return;
  silence ??= URL.createObjectURL(wavAt(new Int16Array(22_050 * 5), 0));
  holding = true;
  src = silence;
  setNarrating(AMBIENCE, false, true);
  a.loop = true;
  a.src = silence;
  void a.play().catch(() => {});
}

export function stop(): void {
  going = null;
  chapterAudio().pause();
  load(null);
}

/** Move the sound to another chapter now: its audio if known, silence until it is. */
export function handOver(to: { key: string; path: string }, ready: { url: string; voice: string } | null, rate: number): void {
  going = { ...to, handover: ready ? { ...to, ...ready } : null };
  if (ready) start(ready.url, rate);
  else hold();
}

/** A chapter's player has appeared. Returns what is already playing for it, if anything. */
export function claim(key: string): Handover | null {
  owner = key;
  const mine = going?.key === key ? going.handover : null;
  if (going?.key !== key && src) stop();
  return mine;
}

/** The player has settled in (or gone): the handover is used up. */
export function settle(key: string): void {
  if (going?.key === key) going = null;
}

export function release(key: string): void {
  if (owner !== key) return;
  owner = null;
  // After the commit, so a remount of the same player can claim it back.
  setTimeout(() => {
    if (!owner && !going) stop();
  }, 0);
}

export const owns = (key: string) => owner === key;
/** True once the sound has moved on to another chapter than this one. */
export const movedOn = (key: string) => owner !== key || (going !== null && going.key !== key);
