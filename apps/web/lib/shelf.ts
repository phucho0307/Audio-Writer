import type { TextSource } from './api';
import type { Rating } from './ratings';

/** What Khám phá asks its own server for, and what comes back. */
export type Shelf = 'all' | 'library' | 'famous' | 'chinese' | 'podcast';
export type SortBy = 'popular' | 'latest' | 'liked';

export interface ShelfItem {
  id: string;
  href: string;
  title: string;
  coverUrl: string | null;
  coverLabel: string;
  chapters: number | null;
  synopsis: string | null;
  genres: string[];
  /** A plain name, or the handle of an account here. */
  author: { name?: string; handle?: string | null };
  rating: Rating | null;
  /** When it was posted (lib/posted.ts); null for something not on this site. */
  posted: number | null;
  /** Branches besides the story itself. */
  forks: number;
  /** A video still, letterboxed. */
  frame: boolean;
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
  authors?: { id: string; name: string; n: number }[];
  author?: { id: string; name: string; note: string } | null;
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
