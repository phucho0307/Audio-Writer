/**
 * How well a work answers a search, for ordering the results.
 *
 * Sorting by views alone put the story whose exact name was typed after two
 * others that merely had those syllables scattered through their synopses;
 * on a phone it fell below the first row and looked like it was not found.
 */

/** Plain letters and digits, single spaces: how both sides are compared. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    // Both spellings are in use for the same genre.
    .replace(/\btrong sinh\b/g, 'trung sinh');
}

export interface SearchText {
  title: string;
  /** The title and who wrote it. */
  named: string;
  /** Those, and the synopsis and genres. */
  all: string;
}

export function searchText(title: string, author: string | null | undefined, rest: string): SearchText {
  const t = fold(title);
  const named = `${t} ${fold(author ?? '')}`;
  return { title: t, named, all: `${named} ${fold(rest)}` };
}

/** Words match from their start, so half a word finds it while typing, but "ho" is not found inside "cho". */
const starts = (text: string, part: string) => ` ${text}`.includes(` ${part}`);

/** 0 is no match. `query` is already folded. */
export function rank(text: SearchText, query: string): number {
  if (text.title === query) return 5;
  if (starts(text.title, query)) return 4;
  const words = query.split(' ');
  if (words.every((w) => starts(text.title, w))) return 3;
  if (words.every((w) => starts(text.named, w))) return 2;
  return words.every((w) => starts(text.all, w)) ? 1 : 0;
}
