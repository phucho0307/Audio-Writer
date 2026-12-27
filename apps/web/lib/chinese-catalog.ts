import catalog from './chinese-catalog.json';
import type { TextSource } from './api';

export type ChineseWork = {
  id: string;
  nativeStoryId: string;
  branchId: string;
  title: string;
  authorId: string;
  authorName: string;
  genres: string[];
  sourceId: 'monkeyd' | 'metruyen';
  sourceName: string;
  sourceUrl: string;
  coverUrl: string | null;
  chapterCount: number;
  wordCount: number;
  textSource: TextSource;
  collectionId: 'chinese-drama';
  selectionRank: number;
  containedTitles?: string[];
  popularity: {
    kind: 'source-most-views' | 'source-period-ranking';
    period?: string;
    rank: number;
    url: string;
  };
};

export const CHINESE_WORKS = catalog.works as ChineseWork[];
export const CHINESE_SHELF_NAME = catalog.name;
