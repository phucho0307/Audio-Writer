import catalog from './native-catalog.json';
import type { TextSource } from './api';
import type { FamousAuthor, FamousWork } from './famous-catalog';

export type NativeWork = FamousWork & {
  nativeStoryId: string;
  branchId: string;
  chapterCount: number;
  wordCount: number;
  textSource: TextSource;
  catalogAliases?: string[];
};

export const NATIVE_WORKS = catalog.works as NativeWork[];
export const NATIVE_AUTHORS = catalog.authors as FamousAuthor[];
