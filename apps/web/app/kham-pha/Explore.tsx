'use client';

import { thumbUrl } from '@/lib/thumb';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import Reveal from '../Reveal';
import dynamic from 'next/dynamic';
import Safe from '../Safe';
import ContinueShelf from './ContinueShelf';
import PodcastBar from './PodcastBar';
import PodcastCard from './PodcastCard';
import ListeningPerks from './ListeningPerks';
import SpiritText from '../SpiritText';
import Tilt, { Sheen } from '../Tilt';
import RatingBadge from '../Rating';
import { calm, gsap, lowPower, useGSAP } from '@/lib/motion';
import AuthorByline from '@/app/AuthorByline';
import Handle from '@/app/Handle';
import ShelfCard from './ShelfCard';
import { shelfFromParams, shelfParam, type Shelf, type ShelfFeature, type ShelfItem, type ShelfPage, type SortBy } from '@/lib/shelf';
import { BRAND } from '@/lib/brand';

const AiFinder = dynamic(() => import('./AiFinder'));

type SearchMode = 'plain' | 'ai';

/** Same name as the collection in chinese-catalog.json. */
const CHINESE_SHELF_NAME = 'Truyện Trung · Drama & Trùng sinh';
/** Wait for a pause in typing before asking. */
const TYPING_MS = 250;

const SORTS: { id: SortBy; label: string }[] = [
  { id: 'popular', label: 'Phổ biến nhất' },
  { id: 'latest', label: 'Mới nhất' },
  { id: 'liked', label: 'Được thích nhất' },
];

async function fetchShelf(params: URLSearchParams, signal: AbortSignal): Promise<ShelfPage> {
  const res = await fetch(`/du-lieu/kham-pha?${params}`, { signal });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.message ?? 'Chưa tải được truyện. Thử lại sau ít phút.');
  return body as ShelfPage;
}

/**
 * The library.
 *
 * Reading is the only call to action here. Forking is offered at the end of a
 * chapter instead - by then the reader has an opinion about where the story
 * should have gone, which is the moment the offer means something. On a
 * thumbnail it was only a second button competing with the first.
 */
export default function Explore({
  first,
  initial,
}: {
  /** The first page, when the server had it in time. */
  first: ShelfPage | null;
  initial: { shelf: Shelf; authorId: string | null; mode: SearchMode };
}) {
  /** The filters' first page: its cards' totals, genres and lead story. */
  const [head, setHead] = useState<ShelfPage | null>(first);
  const [items, setItems] = useState<ShelfItem[]>(first?.items ?? []);
  const [more, setMore] = useState(first?.more ?? false);
  const [loading, setLoading] = useState(!first);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Lower-cased genre keys; a work must carry every one of them. */
  const [picked, setPicked] = useState<string[]>([]);
  const [shelf, setShelf] = useState<Shelf>(initial.shelf);
  const [authorId, setAuthorId] = useState<string | null>(initial.authorId);
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  /** The server's first page, until it has been used. */
  const given = useRef(first !== null);
  const page = useRef(1);
  /** Dropped when the filters change, so a late answer is ignored. */
  const asking = useRef<AbortController | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>('popular');
  const [mode, setMode] = useState<SearchMode>(initial.mode);

  // The address leads. Choosing a shelf here writes it there (chooseShelf),
  // which lands back here and changes nothing. Anything else that moves the
  // address - the Khám phá button while a shelf is open, Back - is followed,
  // and plain /kham-pha starts over from everything.
  const search = useSearchParams();
  const urlKe = search.get('ke');
  const urlAuthor = search.get('tacgia');
  useEffect(() => {
    const want = shelfFromParams(urlKe, urlAuthor);
    const wantAuthor = want === 'famous' ? urlAuthor : null;
    if (want === shelf && wantAuthor === authorId) return;
    setShelf(want);
    setAuthorId(wantAuthor);
    setPicked([]);
    setSortBy('popular');
    if (want === 'all') {
      setTyped('');
      setMode('plain');
    }
    // Only the address moving should run this, never the state catching up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlKe, urlAuthor]);

  useEffect(() => {
    const t = setTimeout(() => setQuery(typed), typed ? TYPING_MS : 0);
    return () => clearTimeout(t);
  }, [typed]);

  const params = useCallback(
    (n: number) => {
      const p = new URLSearchParams({ ke: shelf, sap: sortBy, trang: String(n) });
      if (authorId) p.set('tacgia', authorId);
      if (query.trim()) p.set('tim', query.trim());
      for (const g of picked) p.append('loai', g);
      return p;
    },
    [shelf, sortBy, authorId, query, picked],
  );

  useEffect(() => {
    const ask = new AbortController();
    asking.current = ask;
    page.current = 1;
    if (given.current) {
      given.current = false;
      return () => ask.abort();
    }
    setLoading(true);
    setLoadingMore(false);
    fetchShelf(params(1), ask.signal)
      .then((first) => {
        setError(null);
        setHead(first);
        setItems(first.items);
        setMore(first.more);
        setLoading(false);
        // An old link to an author who is no longer here.
        if (authorId && !first.author) {
          setAuthorId(null);
          setShelf('all');
        }
      })
      .catch((e: Error) => {
        if (ask.signal.aborted) return;
        setError(e.message);
        setLoading(false);
      });
    return () => ask.abort();
  }, [params, authorId]);

  const loadMore = useCallback(() => {
    const ask = asking.current;
    if (!ask || ask.signal.aborted) return;
    setLoadingMore(true);
    fetchShelf(params(page.current + 1), ask.signal)
      .then((next) => {
        page.current += 1;
        // The shelf may have moved on between pages; no card twice.
        setItems((cur) => {
          const have = new Set(cur.map((i) => i.id));
          return [...cur, ...next.items.filter((i) => !have.has(i.id))];
        });
        setMore(next.more);
        setLoadingMore(false);
      })
      .catch((e: Error) => {
        if (ask.signal.aborted) return;
        setError(e.message);
        // The button is there to try again; scrolling does not keep asking.
        setMore(false);
        setLoadingMore(false);
      });
  }, [params]);

  // The next 24 as the end of the grid comes near.
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = end.current;
    if (!el || !more || loading || loadingMore) return;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && loadMore(), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, loading, loadingMore, loadMore, items.length]);

  // Every shelf opens on its most read: that is what someone arriving wants
  // to see first, whatever order they last chose somewhere else.
  function chooseShelf(next: Shelf) {
    setShelf(next);
    setAuthorId(null);
    setPicked([]);
    setSortBy('popular');
    const url = new URL(window.location.href);
    url.searchParams.delete('tacgia');
    const ke = shelfParam(next);
    if (ke) url.searchParams.set('ke', ke);
    else url.searchParams.delete('ke');
    window.history.replaceState(null, '', url);
  }

  function chooseAuthor(id: string | null) {
    setAuthorId(id);
    setShelf('famous');
    setPicked([]);
    const url = new URL(window.location.href);
    url.searchParams.set('ke', shelfParam('famous')!);
    if (id) url.searchParams.set('tacgia', id);
    else url.searchParams.delete('tacgia');
    window.history.replaceState(null, '', url);
  }

  const labels = head?.genreLabels ?? {};
  const labelOf = (key: string) => labels[key] ?? key;
  const genres = head?.genres ?? [];
  const toggleGenre = (g: string) =>
    setPicked((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : [...cur, g]));

  const selectedAuthor = authorId ? head?.author ?? null : null;
  const featured = !loading || head?.featured ? head?.featured ?? null : null;
  const totalShown = head?.total ?? 0;

  return (
    <main className="mx-auto flex max-w-[1180px] flex-col gap-12 px-5 py-10 sm:px-8 sm:py-14">
      {error && (
        <p className="panel text-sm text-[var(--color-son)]">{error}</p>
      )}

      {featured && <Featured story={featured} />}

      {!featured && head && (
        <Reveal as="header" className="flex max-w-[48ch] flex-col gap-3">
          <SpiritText
            text={shelf === 'chinese' ? CHINESE_SHELF_NAME : shelf === 'podcast' ? 'Tâm sự.' : shelf === 'famous' ? 'Truyện của những tác giả bạn yêu thích.' : 'Tìm câu chuyện tiếp theo của bạn.'}
            className="display text-[2.4rem] leading-[1.05] sm:text-[2.9rem]"
          />
          <p className="text-[15px] leading-relaxed text-[var(--color-muted)]">
            {shelf === 'chinese' ? 'Trà xanh, hào môn, báo thù và những lần làm lại cuộc đời. Đọc và nghe trọn bộ ngay tại đây, không quảng cáo.' : shelf === 'podcast' ? 'Những câu chuyện thật, kể chậm, để nghe lúc khuya hay trên đường về.' : <>Khám phá truyện trên {BRAND}, cùng tác phẩm và bản kể từ những tác giả bạn yêu thích.</>}
          </p>
        </Reveal>
      )}

      <ListeningPerks />

      <ContinueShelf />

      <section className="flex flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="label">
            {mode === 'ai' ? 'Tìm truyện' : selectedAuthor ? selectedAuthor.name : picked.length ? `Thể loại · ${picked.map(labelOf).join(' + ')}` : shelf === 'chinese' ? 'Truyện Trung' : shelf === 'podcast' ? 'Tâm sự' : shelf === 'famous' ? 'Tác giả nổi tiếng' : shelf === 'library' ? `Truyện trên ${BRAND}` : 'Tất cả truyện'}
          </h2>
          {mode === 'plain' && head && (
            <span className="text-[12.5px] text-[var(--color-faint)]">
              {totalShown} truyện / tác phẩm
            </span>
          )}
        </div>

        <div role="tablist" aria-label="Cách tìm truyện" className="flex gap-1 self-start rounded-full border border-[var(--color-line)] bg-[var(--color-surface)] p-1">
          {([{ id: 'plain', label: 'Tìm theo tên & bộ lọc' }, { id: 'ai', label: 'Tìm bằng AI' }] as const).map((m) => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={mode === m.id}
              onClick={() => setMode(m.id)}
              className={`rounded-full px-4 py-1.5 text-[13px] font-medium transition-colors ${
                mode === m.id
                  ? 'bg-[var(--color-accent)] text-[var(--color-on-accent)]'
                  : 'text-[var(--color-muted)] hover:text-[var(--color-ink)]'
              }`}
            >
              {m.label}
            </button>
          ))}
        </div>

        {mode === 'ai' ? <Safe what="tìm bằng AI"><AiFinder /></Safe> : (<>
        {/* The shelves are the first choice on the page, so they are drawn
            as large tabs rather than one more row of small filter chips.
            One row that scrolls on a phone, never wrapped. */}
        <div
          role="group"
          aria-label="Kệ truyện"
          className="-mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:grid sm:grid-cols-5 sm:overflow-visible sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {([{ id: 'all', label: 'Tất cả' },
            { id: 'library', label: `Truyện trên ${BRAND}` },
            { id: 'chinese', label: 'Truyện Trung' },
            { id: 'famous', label: 'Tác giả nổi tiếng' },
            { id: 'podcast', label: 'Tâm sự' }] as const)
            // Hidden until there is something on it.
            .filter((option) => option.id !== 'podcast' || (head?.counts?.podcast ?? 0) > 0 || shelf === 'podcast')
            .map((option) => {
              const on = shelf === option.id;
              const count = head?.counts?.[option.id];
              return (
                <button
                  key={option.id}
                  type="button"
                  onClick={() => chooseShelf(option.id)}
                  aria-pressed={on}
                  className={`flex min-w-[8.5rem] shrink-0 flex-col items-start gap-0.5 rounded-xl border px-4 py-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-accent)] sm:min-w-0 ${
                    on
                      ? 'border-[var(--color-accent)] bg-[var(--color-accent)] text-[var(--color-on-accent)] shadow-sm'
                      : 'border-[var(--color-line)] bg-[var(--color-surface)] text-[var(--color-ink)] hover:border-[var(--color-line-strong)]'
                  }`}
                >
                  <span className="whitespace-nowrap text-[15px] font-semibold leading-tight">{option.label}</span>
                  <span className={`text-[12px] tabular-nums ${on ? 'opacity-80' : 'text-[var(--color-faint)]'}`}>
                    {count !== undefined ? `${count} truyện` : '\u00a0'}
                  </span>
                </button>
              );
            })}
        </div>
        {shelf === 'podcast' && <PodcastBar />}
        <div className="flex flex-col gap-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
          <label className="flex flex-col gap-2">
            <span className="sr-only">Tìm truyện hoặc tác giả</span>
            <input type="search" value={typed} maxLength={100} onChange={(event) => setTyped(event.target.value)} placeholder="Tìm tên truyện, tác giả…" className="field" />
          </label>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Sắp xếp">
            <span className="label text-[10px]">Sắp xếp</span>
            {SORTS.map((o) => (
              <button key={o.id} type="button" onClick={() => setSortBy(o.id)} aria-pressed={sortBy === o.id} className={`chip ${sortBy === o.id ? 'chip-on' : ''}`}>
                {o.label}
              </button>
            ))}
          </div>
        </div>

        {selectedAuthor && <p className="max-w-[70ch] border-l-2 border-[var(--color-accent)] pl-4 text-[14px] leading-relaxed text-[var(--color-muted)]">{selectedAuthor.note}</p>}

        {/* Scrollable on a phone rather than wrapped to four lines, which
            pushed the covers below the fold before anyone had chosen
            anything. */}
        {genres.length > 0 && (
          <div
            aria-label={`Thể loại, ${genres.length} mục`}
            className="genre-rail -mx-5 flex gap-2 overflow-x-auto px-5 pb-1 sm:mx-0 sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
          >
            <button
              onClick={() => setPicked([])}
              aria-pressed={picked.length === 0}
              className={`chip shrink-0 whitespace-nowrap ${picked.length === 0 ? 'chip-on' : ''}`}
            >
              Tất cả
            </button>
            {/* Chosen genres move up front, so they stay visible while the
                rail is folded to one row. */}
            {[...genres].sort((a, b) => Number(picked.includes(b[0])) - Number(picked.includes(a[0]))).map(([g, n, label]) => (
              <button
                key={g}
                onClick={() => toggleGenre(g)}
                aria-pressed={picked.includes(g)}
                className={`chip shrink-0 whitespace-nowrap ${picked.includes(g) ? 'chip-on' : ''}`}
              >
                {label}
                <span className="text-[10.5px] opacity-55">{n}</span>
              </button>
            ))}
          </div>
        )}

        {!head && loading && <CoverSkeletons />}

        <div
          aria-busy={loading}
          // Podcast cards are words, not covers: fewer and wider.
          className={`grid transition-opacity ${shelf === 'podcast' ? 'grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4'} ${loading && head ? 'opacity-50' : ''}`}
        >
          {items.map((item, i) => (
            <div
              key={item.id}
              className="card-in flex flex-col [&>*]:flex-1"
              // Staggered within each page of 24, capped so a long page
              // does not keep the last cards waiting.
              style={{ animationDelay: `${Math.min(i % 24, 11) * 45}ms` }}
            >
              {item.minutes ? <PodcastCard item={item} /> : <ItemCard item={item} />}
            </div>
          ))}
        </div>

        <div ref={end} aria-hidden />
        {items.length > 0 && items.length < totalShown - (featured ? 1 : 0) && (
          <button type="button" onClick={() => { setError(null); loadMore(); }} disabled={loadingMore} className="btn btn-ghost self-center">
            {loadingMore ? 'Đang tải…' : <>Xem thêm <span aria-hidden>↓</span></>}
          </button>
        )}

        {head && !loading && totalShown === 0 && (
          <p className="py-10 text-center text-sm text-[var(--color-muted)]">
            Chưa có kết quả phù hợp. Thử tên truyện, tác giả hoặc thể loại khác.
          </p>
        )}
        {(typed || picked.length > 0 || authorId) && <button type="button" onClick={() => { setTyped(''); setQuery(''); setPicked([]); chooseShelf('all'); }} className="btn btn-quiet self-start">Xóa bộ lọc ×</button>}
        </>)}
      </section>
    </main>
  );
}

/**
 * The lead story.
 *
 * Its own cover is the background, blurred past the point of being an image
 * and used as a wash of the story's own colour - which means the page is
 * tinted by whatever is being featured rather than by a fixed brand gradient,
 * and a new cover redecorates it for free.
 */
function Featured({ story }: { story: ShelfFeature }) {
  const { pinned } = story;
  const backdrop = useRef<HTMLDivElement>(null);

  /**
   * The wash drifts against the scroll.
   *
   * `scrub` rather than `toggleActions`, because this is a position tied to
   * the scrollbar rather than something that plays - and `ease: 'none'`, since
   * any other easing makes the backdrop lag the page in a way that reads as
   * jank rather than as depth. Only the blurred copy moves; nothing anyone is
   * reading does.
   */
  useGSAP(
    () => {
      const el = backdrop.current;
      // Not on a phone: moving a heavily blurred layer on every scroll frame
      // is more than a phone GPU keeps up with, and it is decoration.
      if (!el?.parentElement || calm() || lowPower()) return;
      gsap.to(el, {
        yPercent: 10,
        ease: 'none',
        scrollTrigger: {
          trigger: el.parentElement,
          start: 'top bottom',
          end: 'bottom top',
          scrub: true,
        },
      });
    },
    { scope: backdrop, dependencies: [story.id], revertOnUpdate: true },
  );

  return (
    <Reveal
      as="section"
      blur={false}
      className="relative overflow-hidden rounded-[8px] border border-[var(--color-line)]"
    >
      {story.coverUrl && (
        <div
          ref={backdrop}
          aria-hidden
          className="absolute inset-0 scale-125 bg-cover bg-center opacity-35 blur-3xl"
          style={{ backgroundImage: `url(${thumbUrl(story.coverUrl)})` }}
        />
      )}
      <div
        aria-hidden
        className="absolute inset-0 bg-gradient-to-r from-[var(--color-ground)] via-[color-mix(in_oklab,var(--color-ground)_78%,transparent)] to-[color-mix(in_oklab,var(--color-ground)_55%,transparent)]"
      />

      <div className="relative flex flex-col gap-7 p-6 sm:flex-row sm:items-center sm:gap-9 sm:p-9">
        <Tilt className="w-[150px] flex-none sm:w-[196px]">
          <Link href={`/doc/${story.id}`} className="group block">
            <div className="cover aspect-[3/4]">
              {story.coverUrl && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={thumbUrl(story.coverUrl)} alt="" />
              )}
              <Sheen />
            </div>
          </Link>
        </Tilt>

        <div className="flex min-w-0 flex-col items-start gap-4">
          <span className="label label-accent flex items-center gap-2">
            <span className="dot dot-on" aria-hidden />
            {pinned ? 'Truyện nổi bật' : 'Được nghe nhiều nhất'}
          </span>

          <Link href={`/doc/${story.id}`}>
            <SpiritText
              key={story.id}
              text={story.title}
              delay={0.15}
              className="display text-[2.1rem] leading-[1.04] sm:text-[2.75rem]"
            />
          </Link>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <RatingBadge rating={story.rating} variant="full" />
            {story.handle && (
              <span className="text-[13px] text-[var(--color-muted)]">
                · <AuthorByline source={story.source} handle={story.handle} />
              </span>
            )}
          </div>

          {story.synopsis && (
            <p className="max-w-[54ch] text-[15px] leading-relaxed text-[var(--color-muted)]">
              {story.synopsis}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[12.5px] text-[var(--color-faint)]">
            <span>{story.contributionCount} chương</span>
            <Dot />
            <span>{story.wordCount.toLocaleString('vi-VN')} từ</span>
            {story.branchCount > 1 && (
              <>
                <Dot />
                <span className="text-[var(--color-accent)]">
                  ⑂ {story.branchCount - 1} nhánh rẽ
                </span>
              </>
            )}
            {story.genres.length > 0 && (
              <>
                <Dot />
                <span className="text-[var(--color-muted)]">
                  {story.genres.join(' · ')}
                </span>
              </>
            )}
          </div>

          <Link href={`/doc/${story.id}`} className="btn btn-primary btn-lg">
            Đọc & nghe
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="currentColor"
              aria-hidden
            >
              <path d="M8 5.5v13l11-6.5-11-6.5Z" />
            </svg>
          </Link>
        </div>
      </div>
    </Reveal>
  );
}

function ItemCard({ item }: { item: ShelfItem }) {
  return (
    <ShelfCard
      href={item.href}
      title={item.title}
      coverUrl={item.coverUrl}
      coverLabel={item.coverLabel}
      chapters={item.chapters}
      minutes={item.minutes}
      // On the cover because it is what sets a story here apart from the same
      // story anywhere else: other people have taken it somewhere.
      badge={
        item.forks > 0 ? (
          <span className="rounded-full bg-[var(--color-accent)] px-1.5 py-px text-[9.5px] text-[var(--color-on-accent)]">
            ⑂ {item.forks} nhánh
          </span>
        ) : null
      }
      synopsis={item.synopsis}
      genres={item.genres}
      author={item.author.handle ? <Handle handle={item.author.handle} nested title="Tác giả" /> : item.author.name}
      rating={item.rating}
      posted={item.posted}
      frame={item.frame}
    />
  );
}

/** Shaped like the grid it replaces, so the page does not jump when it lands. */
function CoverSkeletons() {
  return (
    <div className="grid grid-cols-2 gap-x-5 gap-y-9 sm:grid-cols-3 lg:grid-cols-4">
      {Array.from({ length: 8 }, (_, i) => (
        <div key={i} className="flex flex-col gap-3">
          <div className="skeleton aspect-[3/4]" />
          <div className="skeleton h-4 w-3/4" />
          <div className="skeleton h-3 w-1/2" />
        </div>
      ))}
    </div>
  );
}

function Dot() {
  return (
    <span aria-hidden className="text-[var(--color-line-strong)]">
      ·
    </span>
  );
}
