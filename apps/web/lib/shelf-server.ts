import 'server-only';
import type { Story } from './api';
import { BRAND } from './brand';
import { storyAuthorHandle } from './chapter-author';
import { CHINESE_WORKS, matchesChineseSearch, type ChineseWork } from './chinese-catalog';
import { FAMOUS_AUTHORS, FAMOUS_WORKS, famousAuthor, foldSearch, matchesCatalogSearch, type FamousWork } from './famous-catalog';
import { PODCASTS, matchesPodcastSearch, type PodcastWork } from './podcast-catalog';
import { byFamousAuthor, postedAt } from './posted';
import { storyRating } from './ratings';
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

type Entry = { story: Story | undefined; genres: string[]; keys: Set<string>; item: ShelfItem } & (
  | { kind: 'story'; text: string }
  | { kind: 'famous'; work: FamousWork }
  | { kind: 'chinese'; work: ChineseWork }
  | { kind: 'podcast'; work: PodcastWork }
);

interface Loaded {
  at: number;
  stories: Story[];
  own: Entry[];
  famous: Entry[];
  chinese: Entry[];
  /** Its own shelf only: a podcast is not a story, so "Tất cả" leaves it out. */
  podcast: Entry[];
  authors: { id: string; name: string; n: number }[];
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

function card(story: Story | undefined, rest: Omit<ShelfItem, 'rating' | 'posted' | 'forks' | 'frame' | 'synopsis'> & { frame?: boolean; synopsis?: string | null }): ShelfItem {
  return {
    forks: 0,
    frame: false,
    ...rest,
    synopsis: short(story?.synopsis ?? rest.synopsis, rest.title),
    rating: story ? storyRating(story) : null,
    posted: story ? postedAt(story) : null,
  };
}

/** A famous author's work as a card. Also used by /tac-pham. */
export function famousCard(work: FamousWork, story?: Story): ShelfItem {
  const author = famousAuthor(work.authorId);
  const here = Boolean(work.nativeStoryId);
  return card(story, {
    id: work.id,
    href: here ? `/doc/${work.nativeStoryId}` : `/tac-pham/${work.id}`,
    title: work.title,
    coverUrl: story ? story.coverUrl : work.coverUrl,
    coverLabel: author.name,
    chapters: here ? (story?.contributionCount ?? work.chapterCount ?? null) : null,
    synopsis: work.videoId ? `Bản đọc chính thức của ${author.name} trên YouTube, nghe ngay tại đây.` : null,
    genres: work.genres,
    author: { name: author.name },
    frame: Boolean(work.videoId),
  });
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
      text: foldSearch(`${story.title} ${story.synopsis ?? ''} ${storyAuthorHandle(story) ?? ''} ${story.genres.join(' ')}`),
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

  const famous: Entry[] = FAMOUS_WORKS.filter((w) => !w.nativeStoryId || byId.has(w.nativeStoryId)).map((work) => {
    const story = work.nativeStoryId ? byId.get(work.nativeStoryId) : undefined;
    return { kind: 'famous', work, story, genres: work.genres, keys: lowerOf(work.genres), item: famousCard(work, story) };
  });

  const chinese: Entry[] = CHINESE_WORKS.filter((w) => byId.has(w.nativeStoryId)).map((work) => {
    const story = byId.get(work.nativeStoryId)!;
    return {
      kind: 'chinese',
      work,
      story,
      genres: work.genres,
      keys: lowerOf(work.genres),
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

  const perAuthor = new Map<string, number>();
  for (const e of famous) if (e.kind === 'famous') perAuthor.set(e.work.authorId, (perAuthor.get(e.work.authorId) ?? 0) + 1);
  const authors = FAMOUS_AUTHORS.filter((a) => perAuthor.has(a.id)).map((a) => ({ id: a.id, name: a.name, n: perAuthor.get(a.id)! }));

  return { at: Date.now(), stories, own, famous, chinese, podcast, authors, answers: new Map() };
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
    .filter((e) => e.story!.wordCount > LATEST_OVER_WORDS)
    .map((e) => e.item)
    .sort((a, b) => (b.posted ?? 0) - (a.posted ?? 0))
    .slice(0, n);
}

/** The numbers a sort reads. Catalogue works sort by the story they are read as. */
function sortKey(story: Story | undefined, by: SortBy): number {
  if (!story) return -1;
  if (by === 'popular') return story.viewCount;
  if (by === 'latest') return postedAt(story) ?? 0;
  // The score the card shows, so the order matches the stars on screen;
  // the count breaks ties, so 4.8 from 300 readers leads 4.8 from 6.
  const r = storyRating(story);
  // Famous authors' works come after every other story (scores end at 5e6).
  return (r ? r.score * 1e6 + r.count : 0) + (byFamousAuthor(story) ? 0 : 1e7);
}

export interface ShelfAsk {
  shelf: Shelf;
  authorId: string | null;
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

function work(from: Loaded, { shelf, authorId, genres: picked, query, sort, page }: ShelfAsk): ShelfPage {
  const words = foldSearch(query).split(/\s+/).filter(Boolean);
  const matching: Entry[] = [
    ...(shelf === 'all' || shelf === 'library'
      ? from.own.filter((e) => e.kind === 'story' && words.every((w) => e.text.includes(w)))
      : []),
    ...(shelf === 'all' || shelf === 'famous'
      ? from.famous.filter((e) => e.kind === 'famous' && (!authorId || e.work.authorId === authorId) && (!words.length || matchesCatalogSearch(e.work, query)))
      : []),
    ...(shelf === 'all' || shelf === 'chinese'
      ? from.chinese.filter((e) => e.kind === 'chinese' && (!words.length || matchesChineseSearch(e.work, query)))
      : []),
    ...(shelf === 'podcast'
      ? from.podcast.filter((e) => e.kind === 'podcast' && (!words.length || matchesPodcastSearch(e.work, query)))
      : []),
  ];
  // Several genres narrow: a work must carry all of them.
  const shown = matching.filter((e) => picked.every((g) => e.keys.has(g)));

  // The lead story, and only while nothing is filtered - under a filter the
  // grid is the answer to the question that was asked.
  const leads = shelf === 'all' && sort === 'popular' && !authorId && !words.length && !picked.length && from.stories.length > 2;
  const pinned = leads ? from.own.find((e) => e.story!.id === PINNED_FEATURE) : undefined;
  const lead = leads
    ? (pinned ?? [...from.own].sort((a, b) => b.story!.viewCount - a.story!.viewCount)[0])
    : undefined;

  const entries = shown.filter((e) => e !== lead);
  const keys = new Map(entries.map((e) => [e, sortKey(e.story, sort)]));
  // Stable sort, so equal keys keep their shelf order.
  entries.sort((x, y) => keys.get(y)! - keys.get(x)!);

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

  const chosen = authorId ? FAMOUS_AUTHORS.find((a) => a.id === authorId) : undefined;
  return {
    ...answer,
    featured: lead ? feature(lead.story!, lead === pinned) : null,
    counts: {
      all: from.own.length + from.famous.length + from.chinese.length,
      library: from.own.length,
      chinese: from.chinese.length,
      famous: from.famous.length,
      podcast: from.podcast.length,
    },
    authors: shelf === 'all' || shelf === 'famous' ? from.authors : [],
    author: chosen ? { id: chosen.id, name: chosen.name, note: chosen.note } : null,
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
