'use client';

import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useGSAP } from '@gsap/react';

/**
 * One place where the plugins are registered.
 *
 * Registering in each component means registering on every mount, and
 * `useGSAP` has to be registered too or its automatic cleanup does not run -
 * which is how ScrollTriggers survive a route change, pile up, and start
 * firing against elements that are no longer on the page.
 */
if (typeof window !== 'undefined') {
  gsap.registerPlugin(useGSAP, ScrollTrigger);

  // Positions are measured in pixels, and a web font landing after that
  // measurement moves everything below it. Re-measuring once the fonts are in
  // is the documented fix and the difference between triggers that fire where
  // they should and triggers that fire half a screen early.
  document.fonts?.ready.then(() => ScrollTrigger.refresh());
}

export const MOTION_KEY = 'aw-motion';
export const MOTION_EVENT = 'aw-motion-change';

export type MotionPref = 'full' | 'calm' | 'system';

/**
 * Three states, like the theme.
 *
 * The operating system's setting is the default and is honoured, because
 * animation genuinely makes some people ill. But it is a blunt switch - a
 * machine with Windows' "show animations" turned off asks every site for
 * stillness, including from someone who came here for the atmosphere - so the
 * reader can also say so explicitly, in either direction, and that answer wins
 * over the system's.
 */
export function motionPref(): MotionPref {
  try {
    const v = localStorage.getItem(MOTION_KEY);
    if (v === 'full' || v === 'calm') return v;
  } catch {
    // Storage blocked. Fall through to the system setting.
  }
  return 'system';
}

/**
 * True when this reader should be left in stillness: only when they have
 * switched effects off here.
 *
 * The operating system's reduced-motion setting used to decide the default.
 * It was dropped because that switch is mostly flipped for other reasons -
 * Windows' "best performance" preset turns it on - and it left a large share
 * of visitors on a still page without ever knowing there was more. The
 * header toggle (MotionToggle) is the way to ask for stillness here.
 */
export function calm(): boolean {
  if (typeof window === 'undefined') return true;
  const pref = motionPref();
  return pref === 'calm' || (pref === 'system' && weak());
}

/**
 * A machine that struggles: little memory, few cores, data saver on, or one
 * already caught drawing the fog too slowly (`markWeak`). It starts still; the
 * header toggle turns effects on and that answer wins. Apple devices report
 * made-up core counts, so there only the last test counts.
 * The same test runs before first paint in app/layout.tsx.
 */
function weak(): boolean {
  return document.documentElement.hasAttribute('data-weak');
}

let settled = false;

/**
 * The page was on screen long before its code arrived. Entrance effects hide
 * what they reveal, so playing them now would make text already being read
 * vanish and come back. Only the first page: later ones have the code.
 */
export function lateStart(): boolean {
  if (settled) return false;
  setTimeout(() => {
    settled = true;
  }, 1500);
  return performance.now() > 2000;
}

const WEAK_KEY = 'aw-weak';

/** Found out by drawing: too slow. Remembered for this browser. */
export function markWeak(): void {
  try {
    localStorage.setItem(WEAK_KEY, '1');
  } catch {}
  const root = document.documentElement;
  root.setAttribute('data-weak', '');
  if (motionPref() === 'system') root.setAttribute('data-motion', 'calm');
  window.dispatchEvent(new Event(MOTION_EVENT));
}

/**
 * A phone or tablet: a touch screen, where the GPU is a fraction of a
 * laptop's and every full-screen effect is paid for again on each scroll
 * frame. Effects stay on there, in cheaper versions.
 */
export function lowPower(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(hover: none), (pointer: coarse), (max-width: 640px)').matches;
}

/** Write the choice, mirror it onto <html>, and tell the page. */
export function setMotionPref(pref: MotionPref): void {
  try {
    if (pref === 'system') localStorage.removeItem(MOTION_KEY);
    else localStorage.setItem(MOTION_KEY, pref);
  } catch {
    // The choice still applies for this page view, which is the useful half.
  }
  const root = document.documentElement;
  if (pref === 'system') root.removeAttribute('data-motion');
  else root.setAttribute('data-motion', pref);
  window.dispatchEvent(new Event(MOTION_EVENT));
}

export { gsap, ScrollTrigger, useGSAP };
