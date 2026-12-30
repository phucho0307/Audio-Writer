/**
 * Stars tapped before signing in.
 *
 * Google's sign-in leaves the site and comes back to a fresh page, so a
 * rating kept in the page was gone by the time it could be given. Kept for
 * this tab, and not for long: signing in an hour later is about something
 * else.
 */
const KEY = 'aw-star';
const GOOD_FOR_MS = 15 * 60_000;

export function holdStar(storyId: string, stars: number): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ storyId, stars, at: Date.now() }));
  } catch {}
}

/** 0 when nothing is waiting for this story. */
export function heldStar(storyId: string): number {
  try {
    const h = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as { storyId: string; stars: number; at: number } | null;
    return h?.storyId === storyId && Date.now() - h.at < GOOD_FOR_MS ? h.stars : 0;
  } catch {
    return 0;
  }
}

export function dropStar(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}
