'use client';

import { thumbUrl } from '@/lib/thumb';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import Reveal from '../Reveal';
import AiFinder from './AiFinder';
import ContinueShelf from './ContinueShelf';
import ListeningPerks from './ListeningPerks';
import SpiritText from '../SpiritText';
import Tilt, { Sheen } from '../Tilt';
import RatingBadge from '../Rating';
import { calm, gsap, lowPower, useGSAP } from '@/lib/motion';
import AuthorByline from '@/app/AuthorByline';
import Handle from '@/app/Handle';
import ShelfCard from './ShelfCard';
import type { Shelf, ShelfFeature, ShelfItem, ShelfPage, SortBy } from '@/lib/shelf';
import { BRAND } from '@/lib/brand';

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
export default function Explore() {
  /** The filters' first page: its cards' totals, genres and lead story. */
  const [head, setHead] = useState<ShelfPage | null>(null);
  const [items, setItems] = useState<ShelfItem[]>([]);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Lower-cased genre keys; a work must carry every one of them. */
  const [picked, setPicked] = useState<string[]>([]);
  const [shelf, setShelf] = useState<Shelf>('all');
  const [authorId, setAuthorId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [typed, setTyped] = useState('');
  /** Nothing is asked until the address has been read. */
  const [ready, setReady] = useState(false);
  const page = useRef(1);
  /** Dropped when the filters change, so a late answer is ignored. */
  const asking = useRef<AbortController | null>(null);
  const [sortBy, setSortBy] = useState<SortBy>('popular');
  const [mode, setMode] = useState<SearchMode>('plain');

  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    const requested = search.get('tacgia');
    // The front page's AI tile links here straight into AI search.
    if (search.get('tim') === 'ai') setMode('ai');
    if (search.get('ke') === 'truyen-trung') {
      setShelf('chinese');
    } else if (requested) {
      setShelf('famous');
      setAuthorId(requested);
    }
    setReady(true);
  }, []);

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
    if (!ready) return;
    const ask = new AbortController();
    asking.current = ask;
    page.current = 1;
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
  }, [ready, params, authorId]);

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

  function chooseShelf(next: Shelf) {
    setShelf(next);
    setAuthorId(null);
    setPicked([]);
    const url = new URL(window.location.href);
    url.searchParams.delete('tacgia');
    if (next === 'chinese') url.searchParams.set('ke', 'truyen-trung');
    else url.searchParams.delete('ke');
    window.history.replaceState(null, '', url);
  }

  function chooseAuthor(id: string | null) {
    setAuthorId(id);
    setShelf('famous');
    setPicked([]);
    const url = new URL(window.location.href);
    url.searchParams.delete('ke');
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
            text={shelf === 'chinese' ? CHINESE_SHELF_NAME : shelf === 'famous' ? 'Truyện của những tác giả bạn yêu thích.' : 'Tìm câu chuyện tiếp theo của bạn.'}
            className="display text-[2.4rem] leading-[1.05] sm:text-[2.9rem]"
          />
          <p className="text-[15px] leading-relaxed text-[var(--color-muted)]">
            {shelf === 'chinese' ? 'Trà xanh, hào môn, báo thù và những lần làm lại cuộc đời. Đọc và nghe trọn bộ ngay tại đây, không quảng cáo.' : <>Khám phá truyện trên {BRAND}, cùng tác phẩm và bản kể từ những tác giả bạn yêu thích.</>}
          </p>
        </Reveal>
      )}

      <ListeningPerks />

      <ContinueShelf />

      <section className="flex flex-col gap-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 className="label">
            {mode === 'ai' ? 'Tìm truyện' : selectedAuthor ? selectedAuthor.name : picked.length ? `Thể loại · ${picked.map(labelOf).join(' + ')}` : shelf === 'chinese' ? 'Truyện Trung' : shelf === 'famous' ? 'Tác giả nổi tiếng' : shelf === 'library' ? `Truyện trên ${BRAND}` : 'Tất cả truyện'}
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

        {mode === 'ai' ? <AiFinder /> : (<>
        <div className="flex flex-col gap-4 rounded-lg border border-[var(--color-line)] bg-[var(--color-surface)] p-4 sm:p-5">
          <div className="flex flex-wrap gap-2" role="group" aria-label="Lọc thư viện">
            {([{ id: 'all', label: 'Tất cả' },
              { id: 'library', label: `Truyện trên ${BRAND}` },
              { id: 'chinese', label: 'Truyện Trung' },
              { id: 'famous', label: 'Tác giả nổi tiếng' }] as const).map((option) => (
              <button key={option.id} type="button" onClick={() => chooseShelf(option.id)} aria-pressed={shelf === option.id} className={`chip ${shelf === option.id ? 'chip-on' : ''}`}>
                {option.label}<span className="text-[10.5px] opacity-60">{head?.counts?.[option.id] ?? ''}</span>
              </button>
            ))}
          </div>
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
          {shelf !== 'library' && shelf !== 'chinese' && <div className="flex flex-col gap-2.5">
            <span className="label text-[10px]">Tác giả</span>
            <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Lọc tác giả nổi tiếng">
              <button type="button" onClick={() => chooseAuthor(null)} aria-pressed={shelf === 'famous' && authorId === null} className={`chip shrink-0 ${shelf === 'famous' && authorId === null ? 'chip-on' : ''}`}>Tất cả tác giả</button>
              {(head?.authors ?? []).map((author) => <button key={author.id} type="button" onClick={() => chooseAuthor(author.id)} aria-pressed={authorId === author.id} className={`chip shrink-0 ${authorId === author.id ? 'chip-on' : ''}`}>
                {author.name}<span className="text-[10.5px] opacity-60">{author.n}</span>
              </button>)}
            </div>
          </div>}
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
              className={`chip ${picked.length === 0 ? 'chip-on' : ''}`}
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
                className={`chip ${picked.includes(g) ? 'chip-on' : ''}`}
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
          className={`grid grid-cols-2 gap-x-5 gap-y-9 transition-opacity sm:grid-cols-3 lg:grid-cols-4 ${loading && head ? 'opacity-50' : ''}`}
        >
          {items.map((item, i) => (
            <div
              key={item.id}
              className="card-in flex flex-col [&>*]:flex-1"
              // Staggered within each page of 24, capped so a long page
              // does not keep the last cards waiting.
              style={{ animationDelay: `${Math.min(i % 24, 11) * 45}ms` }}
            >
              <ItemCard item={item} />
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
