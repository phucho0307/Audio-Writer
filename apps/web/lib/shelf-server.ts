import 'server-only';
import type { Story } from './api';
import { BRAND } from './brand';
import { storyAuthorHandle } from './chapter-author';
import { CHINESE_WORKS, type ChineseWork } from './chinese-catalog';
import { PODCASTS, type PodcastWork } from './podcast-catalog';
import { fold, rank, searchText, type SearchText } from './shelf-search';
import { postedAt } from './posted';
import { realRatingsOnly, storyRating } from './ratings';
import { blurb, SHELF_PAGE, type Shelf, type ShelfFeature, type ShelfItem, type ShelfPage, type SortBy } from './shelf';

/**
 * Khám phá's search, filters and sorting, run here instead of in the reader's
 * browser.
 *
 * The browser used to download every story on the site (1.7 MB) and both
 * catalogues (1.2 MB of code) to show 24 cards. Phones took twelve seconds.
 * Now it asks for the 24.
 */
const API_URL = process.env.API_URL ?? 'http://localhost:4000';
/** How long one copy of the shelf is used before asking the API again. */
const FRESH_MS = 60_000;

/**
 * The story that leads Khám phá, chosen by hand. When it is not on the shelf
 * (unpublished, or the id is cleared) the most-listened story leads instead.
 * The label says which it is: a hand-picked story is never called the most
 * listened.
 */
const PINNED_FEATURE = '883e085f-9658-4276-94f5-d6b564649904'; // Căn Hộ 704

type Entry = { story: Story; genres: string[]; keys: Set<string>; text: SearchText; item: ShelfItem } & (
  | { kind: 'story' }
  | { kind: 'chinese'; work: ChineseWork }
  | { kind: 'podcast'; work: PodcastWork }
);

interface Loaded {
  at: number;
  stories: Story[];
  own: Entry[];
  chinese: Entry[];
  /** Its own shelf only: a podcast is not a story, so "Tất cả" leaves it out. */
  podcast: Entry[];
  /** Answers already worked out from this copy. */
  answers: Map<string, ShelfPage>;
}

const lowerOf = (list: string[]) => new Set(list.map((g) => g.toLocaleLowerCase('vi')));

/** Two lines on a card; the rest of a synopsis is on the story's own page. */
function short(synopsis: string | null | undefined, title: string): string | null {
  const text = blurb(synopsis, title)?.trim();
  if (!text) return null;
  return text.length > 220 ? `${text.slice(0, 220).trimEnd()}…` : text;
}

function card(story: Story, rest: Omit<ShelfItem, 'rating' | 'posted' | 'forks' | 'synopsis'>): ShelfItem {
  return {
    forks: 0,
    ...rest,
    synopsis: short(story.synopsis, rest.title),
    rating: storyRating(story),
    posted: postedAt(story),
  };
}

function build(all: Story[]): Loaded {
  const stories = all.filter((s) => s.contributionCount > 0);
  const byId = new Map(stories.map((s) => [s.id, s]));

  const own: Entry[] = stories
    // Imported texts carry a `textSource` and have shelves of their own.
    .filter((s) => !s.textSource)
    .map((story) => ({
      kind: 'story',
      story,
      genres: story.genres,
      keys: lowerOf(story.genres),
      text: searchText(story.title, storyAuthorHandle(story), `${story.synopsis ?? ''} ${story.genres.join(' ')}`),
      item: {
        ...card(story, {
          id: story.id,
          href: `/doc/${story.id}`,
          title: story.title,
          coverUrl: story.coverUrl,
          coverLabel: BRAND,
          chapters: story.contributionCount,
          genres: story.genres,
          author: { handle: storyAuthorHandle(story) },
        }),
        forks: Math.max(0, story.branchCount - 1),
      },
    }));

  const chinese: Entry[] = CHINESE_WORKS.filter((w) => byId.has(w.nativeStoryId)).map((work) => {
    const story = byId.get(work.nativeStoryId)!;
    return {
      kind: 'chinese',
      work,
      story,
      genres: work.genres,
      keys: lowerOf(work.genres),
      text: searchText(work.title, work.authorName, `${work.genres.join(' ')} ${work.sourceName}`),
      item: card(story, {
        id: work.id,
        href: `/doc/${work.nativeStoryId}`,
        title: work.title,
        coverUrl: story.coverUrl,
        coverLabel: 'Truyện Trung',
        chapters: story.contributionCount,
        genres: work.genres.filter((g) => g !== 'Truyện Trung'),
        author: { name: work.authorName },
      }),
    };
  });

  const podcast: Entry[] = PODCASTS.filter((w) => byId.has(w.nativeStoryId)).map((work) => {
    const story = byId.get(work.nativeStoryId)!;
    return {
      kind: 'podcast',
      work,
      story,
      genres: work.genres,
      keys: lowerOf(work.genres),
      text: searchText(work.title, work.hostName, work.genres.join(' ')),
      item: card(story, {
        id: work.id,
        href: `/doc/${work.nativeStoryId}`,
        title: work.title,
        coverUrl: work.coverUrl ?? story.coverUrl,
        coverLabel: 'Tâm sự',
        chapters: story.contributionCount,
        genres: work.genres,
        author: { name: work.hostName },
        minutes: work.minutes,
      }),
    };
  });

  return { at: Date.now(), stories, own, chinese, podcast, answers: new Map() };
}

let held: Loaded | null = null;
let loading: Promise<Loaded> | null = null;

/** The shelf, at most a minute old; an older copy is served while a new one loads. */
async function shelf(): Promise<Loaded> {
  if (held && Date.now() - held.at < FRESH_MS) return held;
  loading ??= (async () => {
    try {
      const res = await fetch(`${API_URL}/api/stories`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!res.ok) throw new Error(`stories ${res.status}`);
      held = build((await res.json()) as Story[]);
      return held;
    } catch (err) {
      // Try again in a while rather than on every request.
      if (held) held.at = Date.now() - FRESH_MS + 10_000;
      throw err;
    } finally {
      loading = null;
    }
  })();
  if (!held) return loading;
  loading.catch(() => {});
  return held;
}

/**
 * "Tâm sự hôm nay" on the front page: one episode per day in Vietnam, the
 * same for everyone, walking through the shelf a day at a time.
 */
export async function podcastToday(now = Date.now()): Promise<ShelfItem | null> {
  const { podcast } = await shelf();
  if (!podcast.length) return null;
  const day = Math.floor((now + 7 * 3_600_000) / 86_400_000);
  return podcast[day % podcast.length].item;
}

/** A front-page row needs something to read; stories published before the 100-word rule may not have it. */
const LATEST_OVER_WORDS = 100;

/** "Truyện mới đăng" on the front page: stories written here, newest first. */
export async function latestStories(n = 6): Promise<ShelfItem[]> {
  const { own } = await shelf();
  return own
    .filter((e) => e.story.wordCount > LATEST_OVER_WORDS)
    .map((e) => e.item)
    .sort((a, b) => (b.posted ?? 0) - (a.posted ?? 0))
    .slice(0, n);
}

/** The numbers a sort reads. Catalogue works sort by the story they are read as. */
function sortKey(story: Story, by: Exclude<SortBy, 'mixed'>): number {
  if (by === 'popular') return story.viewCount;
  if (by === 'latest') return postedAt(story) ?? 0;
  // The score the card shows, so the order matches the stars on screen;
  // the count breaks ties, so 4.8 from 300 readers leads 4.8 from 6.
  const r = storyRating(story);
  return r ? r.score * 1e6 + r.count : 0;
}

/** In "Đề xuất", the 2nd card and every 3rd after it: on a phone that is one in the first row. */
const FRESH_EVERY = 3;

/**
 * "Đề xuất": the most read, with what people wrote here lately in between.
 *
 * By views alone a new story starts at the bottom of hundreds and is never
 * seen, so it never gets the views to climb. Here it has a place of its own,
 * newest first, until newer ones take it. Returned as sort keys, so a search
 * still puts its best answers first.
 */
function mixed(entries: Entry[]): Map<Entry, number> {
  const fresh = entries
    .filter((e) => realRatingsOnly(e.story) && e.story.wordCount > LATEST_OVER_WORDS)
    .sort((a, b) => sortKey(b.story, 'latest') - sortKey(a.story, 'latest'));
  const isFresh = new Set(fresh);
  const popular = entries
    .filter((e) => !isFresh.has(e))
    .sort((a, b) => sortKey(b.story, 'popular') - sortKey(a.story, 'popular'));
  const keys = new Map<Entry, number>();
  for (let i = 0; i < entries.length; i++) {
    const next = (i % FRESH_EVERY === 1 ? fresh.shift() : undefined) ?? popular.shift() ?? fresh.shift()!;
    keys.set(next, -i);
  }
  return keys;
}

export interface ShelfAsk {
  shelf: Shelf;
  genres: string[];
  query: string;
  sort: SortBy;
  page: number;
}

export async function shelfPage(ask: ShelfAsk): Promise<ShelfPage> {
  const from = await shelf();
  const key = JSON.stringify(ask);
  const known = from.answers.get(key);
  if (known) return known;
  const answer = work(from, ask);
  // Enough for what people really ask; made-up searches cannot fill memory.
  if (from.answers.size >= 300) from.answers.delete(from.answers.keys().next().value!);
  from.answers.set(key, answer);
  return answer;
}

function work(from: Loaded, { shelf, genres: picked, query, sort, page }: ShelfAsk): ShelfPage {
  const asked = fold(query);
  const onShelf: Entry[] = [
    ...(shelf === 'all' || shelf === 'library' ? from.own : []),
    ...(shelf === 'all' || shelf === 'chinese' ? from.chinese : []),
    ...(shelf === 'podcast' ? from.podcast : []),
  ];
  const ranks = new Map(asked ? onShelf.map((e) => [e, rank(e.text, asked)]) : []);
  // Only punctuation typed is a search that finds nothing, not everything.
  const matching = query.trim() ? onShelf.filter((e) => ranks.get(e)) : onShelf;
  // Several genres narrow: a work must carry all of them.
  const shown = matching.filter((e) => picked.every((g) => e.keys.has(g)));

  // The lead story, and only while nothing is filtered - under a filter the
  // grid is the answer to the question that was asked.
  const leads = shelf === 'all' && (sort === 'mixed' || sort === 'popular') && !query.trim() && !picked.length && from.stories.length > 2;
  const pinned = leads ? from.own.find((e) => e.story.id === PINNED_FEATURE) : undefined;
  const lead = leads
    ? (pinned ?? [...from.own].sort((a, b) => b.story.viewCount - a.story.viewCount)[0])
    : undefined;

  const entries = shown.filter((e) => e !== lead);
  const keys = sort === 'mixed' ? mixed(entries) : new Map(entries.map((e) => [e, sortKey(e.story, sort)]));
  // The best answer to a search first, then the chosen order among equals.
  // Stable sort, so equal keys keep their shelf order.
  entries.sort((x, y) => (ranks.get(y) ?? 0) - (ranks.get(x) ?? 0) || keys.get(y)! - keys.get(x)!);

  const start = (page - 1) * SHELF_PAGE;
  const answer: ShelfPage = {
    items: entries.slice(start, start + SHELF_PAGE).map((e) => e.item),
    total: shown.length,
    more: start + SHELF_PAGE < entries.length,
  };
  if (page > 1) return answer;

  // Derived from the content, so the filter never offers an empty genre or
  // omits one a writer has just used. Multi-genre stories count under each.
  // Tags are free text, so "Gia đình" and "gia đình" are one genre: grouped
  // without case, shown under whichever spelling more stories use. Each chip
  // counts what would be left if it were added.
  const counts = new Map<string, number>();
  const spellings = new Map<string, Map<string, number>>();
  for (const e of matching) {
    for (const g of e.genres) {
      const k = g.toLocaleLowerCase('vi');
      const m = spellings.get(k) ?? new Map<string, number>();
      m.set(g, (m.get(g) ?? 0) + 1);
      spellings.set(k, m);
    }
  }
  for (const e of shown) {
    for (const g of e.keys) {
      if (shelf === 'chinese' && g === 'truyện trung') continue;
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
  }
  const labelOf = (k: string) =>
    [...(spellings.get(k) ?? new Map([[k, 1]])).entries()].sort((a, b) => b[1] - a[1])[0][0];
  for (const g of picked) if (!counts.has(g)) counts.set(g, 0);

  return {
    ...answer,
    featured: lead ? feature(lead.story, lead === pinned) : null,
    counts: {
      all: from.own.length + from.chinese.length,
      library: from.own.length,
      chinese: from.chinese.length,
      podcast: from.podcast.length,
    },
    genres: [...counts.entries()]
      .map(([k, n]) => [k, n, labelOf(k)] as [string, number, string])
      .sort((a, b) => b[1] - a[1] || a[2].localeCompare(b[2], 'vi')),
    genreLabels: Object.fromEntries(picked.map((g) => [g, labelOf(g)])),
  };
}

function feature(s: Story, pinned: boolean): ShelfFeature {
  return {
    id: s.id,
    title: s.title,
    coverUrl: s.coverUrl,
    synopsis: s.synopsis,
    genres: s.genres,
    contributionCount: s.contributionCount,
    wordCount: s.wordCount,
    branchCount: s.branchCount,
    handle: storyAuthorHandle(s),
    source: s.textSource ?? null,
    rating: storyRating(s),
    pinned,
  };
}
