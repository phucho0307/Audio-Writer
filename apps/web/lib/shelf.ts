import type { TextSource } from './api';
import type { Rating } from './ratings';

/** What Khám phá asks its own server for, and what comes back. */
export type Shelf = 'all' | 'library' | 'chinese' | 'podcast';
/** `mixed`: the most read, with stories people have just written here among them. */
export type SortBy = 'popular' | 'mixed' | 'latest' | 'liked';

/** Whether a shelf holds stories written here. Without any, `mixed` is only `popular` again. */
export const recommends = (shelf: Shelf): boolean => shelf === 'all' || shelf === 'library';

/** The order a shelf opens in, before the reader picks one. */
export const defaultSort = (shelf: Shelf): SortBy => (recommends(shelf) ? 'mixed' : 'popular');

/**
 * Each shelf's name in the address (?ke=), so the address alone says which
 * shelf is open: a shared link opens the same one, and the Khám phá button
 * (plain /kham-pha) can be told apart from a shelf chosen on the page.
 */
const SHELF_PARAM: Record<Exclude<Shelf, 'all'>, string> = {
  library: 'nhip-but',
  chinese: 'truyen-trung',
  podcast: 'tam-su',
};

export function shelfParam(shelf: Shelf): string | null {
  return shelf === 'all' ? null : SHELF_PARAM[shelf];
}

/** The shelf an address names; one that is gone opens everything. `podcast` is the old name for Tâm sự. */
export function shelfFromParams(ke: string | null | undefined): Shelf {
  if (ke === 'podcast') return 'podcast';
  return (Object.keys(SHELF_PARAM) as (keyof typeof SHELF_PARAM)[]).find((s) => SHELF_PARAM[s] === ke) ?? 'all';
}

export interface ShelfItem {
  id: string;
  href: string;
  title: string;
  coverUrl: string | null;
  coverLabel: string;
  chapters: number;
  synopsis: string | null;
  genres: string[];
  /** A plain name, or the handle of an account here. */
  author: { name?: string; handle?: string | null };
  rating: Rating | null;
  /** When it was posted (lib/posted.ts). */
  posted: number | null;
  /** Branches besides the story itself. */
  forks: number;
  /** Podcast episodes: listening time, shown instead of the chapter count. */
  minutes?: number;
}

export interface ShelfFeature {
  id: string;
  title: string;
  coverUrl: string | null;
  synopsis: string | null;
  genres: string[];
  contributionCount: number;
  wordCount: number;
  branchCount: number;
  handle: string | null;
  source: Pick<TextSource, 'authorId' | 'authorName' | 'collectionId'> | null;
  rating: Rating | null;
  pinned: boolean;
}

export interface ShelfPage {
  items: ShelfItem[];
  total: number;
  more: boolean;
  /** The rest comes with the first page only. */
  featured?: ShelfFeature | null;
  counts?: Record<Shelf, number>;
  /** key, how many, how it is written. */
  genres?: [string, number, string][];
  genreLabels?: Record<string, string>;
}

export const SHELF_PAGE = 24;

/** An imported synopsis often opens by repeating the title; the card shows it already. */
export function blurb(synopsis: string | null | undefined, title: string): string | null {
  if (!synopsis) return null;
  return synopsis.toLowerCase().startsWith(title.toLowerCase())
    ? synopsis.slice(title.length).replace(/^[\s:.,–—-]+/, '')
    : synopsis;
}
