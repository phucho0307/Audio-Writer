/**
 * Story ratings: real ones, and the demo placeholders.
 *
 * Real ratings come from readers (PUT /stories/:id/rating) and take priority
 * once a story has MIN_RATINGS_SHOWN of them.
 *
 * Until then, `placeholder*` supplies the demo scores and counts. These are
 * enabled by default in both local and deployed builds so the same catalogue
 * keeps its stars after deployment. Set NEXT_PUBLIC_DEMO_RATINGS=false at
 * build time to show only real ratings.
 *
 * Placeholders are deterministic: derived from the id, so a story's number
 * does not jump between reloads or between the list and its own page.
 */

import { byFamousAuthor } from './posted';

export const MIN_RATINGS_SHOWN = 5;

export const DEMO_RATINGS = process.env.NEXT_PUBLIC_DEMO_RATINGS !== 'false';

export type Rating = {
  /** 1.0 - 5.0, one decimal. */
  score: number;
  /** How many people rated. */
  count: number;
};

/** FNV-1a: a stable 32-bit number from any string. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** A tiny seeded generator, so one id yields a fixed sequence of numbers. */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/**
 * A story's rating. Skewed the way real catalogues are: most stories sit
 * between 4.0 and 4.8, and most have a few dozen ratings while a few get
 * into the hundreds. Capped under 500 - a new site with thousands of ratings
 * per story would not be believable.
 */
function placeholderStory(storyId: string, famous: boolean): Rating {
  const r = seeded(hash(`story:${storyId}`));
  const score = round1(clamp(3.7 + r() * 1.2, 1, 5));
  // Famous authors' works: 3 to 11, below every other story's.
  if (famous) return { score, count: 3 + Math.floor(r() * 9) };
  // 12 to 492.
  const count = Math.round(12 + Math.pow(r(), 2.2) * 480);
  return { score, count };
}

/** A branch's rating: wider spread than the story's, and far fewer ratings. */
function placeholderBranch(branchId: string): Rating {
  const r = seeded(hash(`branch:${branchId}`));
  const score = round1(clamp(3.3 + r() * 1.6, 1, 5));
  const count = Math.round(4 + Math.pow(r(), 1.6) * 260);
  return { score, count };
}

/**
 * Stories people write here, from the day they began arriving: 1/12/2026 in
 * Vietnam. Only real ratings, from the first one. Imported works and anything
 * older keep what they had.
 */
const REAL_ONLY_FROM = Date.parse('2026-12-01T00:00:00+07:00');

export function realRatingsOnly(story: { createdAt?: string; textSource?: unknown }): boolean {
  return !story.textSource && Date.parse(story.createdAt ?? '') >= REAL_ONLY_FROM;
}

/**
 * What to show for a story: its real average once enough readers have
 * rated, a placeholder in demo mode, otherwise nothing.
 */
export function storyRating(story: {
  id: string;
  ratingCount?: number;
  ratingSum?: number;
  createdAt?: string;
  textSource?: unknown;
}): Rating | null {
  const count = story.ratingCount ?? 0;
  const real = realRatingsOnly(story);
  if (count >= (real ? 1 : MIN_RATINGS_SHOWN)) {
    return { score: Math.round(((story.ratingSum ?? 0) / count) * 10) / 10, count };
  }
  return DEMO_RATINGS && !real ? placeholderStory(story.id, byFamousAuthor(story)) : null;
}

/** Branches have no real ratings yet; demo mode only. */
export function branchRating(branchId: string): Rating | null {
  return DEMO_RATINGS ? placeholderBranch(branchId) : null;
}

/** "4,6" - Vietnamese uses a decimal comma. */
export function formatScore(score: number): string {
  return score.toLocaleString('vi-VN', {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

/** "1.284", or "12,4k" once it stops fitting in a cover's corner. */
export function formatCount(count: number): string {
  if (count >= 10000) {
    return `${(count / 1000).toLocaleString('vi-VN', { maximumFractionDigits: 1 })}k`;
  }
  return count.toLocaleString('vi-VN');
}
