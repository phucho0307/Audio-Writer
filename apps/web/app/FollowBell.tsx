'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { api, type ActivityItem, type FollowedShelf, type FollowedStory } from '@/lib/api';
import { postedAgo } from '@/lib/posted';
import { onFollowsChanged } from '@/lib/follows';
import { thumbUrl } from '@/lib/thumb';
import { useAuth } from '@/lib/useAuth';

/** Checked when the tab comes back into view, and no more often than this. */
const RECHECK_MS = 5 * 60_000;

/**
 * The bell: what happened on your stories (stars, comments) and what is new
 * in the stories you follow, with a red dot when there is something unseen.
 *
 * Asked for, not pushed. Both lists are comparisons the server makes on
 * request (against when the bell was last opened, or the chapter count last
 * seen), so there is nothing to deliver and nothing to miss; they are
 * refreshed when the reader comes back to the tab, which is when they would look.
 */
export default function FollowBell() {
  const { user } = useAuth();
  const [items, setItems] = useState<FollowedStory[] | null>(null);
  const [shelves, setShelves] = useState<FollowedShelf[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [unseen, setUnseen] = useState(0);
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const last = useRef(0);

  const load = useCallback(() => {
    last.current = Date.now();
    api.myFollows().then(setItems).catch(() => {});
    api.myShelfFollows().then(setShelves).catch(() => {});
    api
      .myActivity()
      .then((a) => {
        setActivity(a.items);
        setUnseen(a.unseen);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!user) {
      setItems(null);
      setShelves([]);
      setActivity([]);
      setUnseen(0);
      return;
    }
    load();
    const off = onFollowsChanged(load);
    const onShow = () => {
      if (document.visibilityState === 'visible' && Date.now() - last.current > RECHECK_MS) load();
    };
    document.addEventListener('visibilitychange', onShow);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [user, load]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  // Opening the bell is reading it: the stars and comments in it are seen.
  // The ones that were new stay marked until it closes.
  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && unseen > 0) {
      setUnseen(0);
      api.activitySeen().catch(() => {});
    }
    if (!next) setActivity((list) => list.map((a) => (a.fresh ? { ...a, fresh: false } : a)));
  }

  if (!user || items === null) return null;
  const podcast = shelves.find((s) => s.shelf === 'podcast');
  const fresh = items.filter((f) => f.newChapters > 0).length + (podcast?.newEpisodes ? 1 : 0);
  const dot = unseen > 0 || fresh > 0;
  const nothing = activity.length === 0 && items.length === 0 && !podcast;

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-label={dot ? 'Thông báo, có tin mới' : 'Thông báo'}
        title="Thông báo"
        className="relative grid h-8 w-8 place-items-center rounded-full text-[var(--color-muted)] transition-colors hover:bg-[var(--color-accent-soft)] hover:text-[var(--color-ink)]"
      >
        <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round" aria-hidden>
          <path d="M6 9a6 6 0 1 1 12 0c0 5 2 6.5 2 6.5H4S6 14 6 9Z" />
          <path d="M10 19a2 2 0 0 0 4 0" strokeLinecap="round" />
        </svg>
        {dot && (
          <span
            aria-hidden
            className="absolute right-[5px] top-[5px] h-[9px] w-[9px] rounded-full bg-[var(--color-son)] ring-2 ring-[var(--color-ground)]"
          />
        )}
      </button>

      {open && (
        <div className="card absolute right-0 z-50 mt-2 w-[min(20rem,calc(100vw-2rem))] overflow-hidden shadow-[0_18px_40px_-12px_rgb(0_0_0/0.6)]">
          <div className="border-b border-[var(--color-line)] px-3.5 py-2.5 text-[12.5px] font-medium">Thông báo</div>
          <div className="max-h-[70vh] overflow-y-auto">
          {nothing && (
            <p className="px-3.5 py-4 text-[13px] leading-relaxed text-[var(--color-muted)]">
              Chưa có gì mới. Khi có người đánh giá hay bình luận truyện của bạn, hoặc truyện bạn <strong>theo dõi</strong> có chương mới, chuông sẽ báo ở đây.
            </p>
          )}
          {activity.length > 0 && (
            <>
              <div className="label px-3.5 pb-1 pt-3 text-[10px]">Trên truyện của bạn</div>
              <ul>
                {activity.map((a) => (
                  <li key={`${a.kind}:${a.id}`}>
                    <Link
                      href={a.kind === 'comment' && a.chapter ? `/doc/${a.storyId}/${a.chapter}` : `/doc/${a.storyId}`}
                      onClick={() => setOpen(false)}
                      className={`flex gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-[var(--color-raised)] ${a.fresh ? 'bg-[var(--color-accent-soft)]' : ''}`}
                    >
                      <span className="mt-[7px] h-[7px] w-[7px] flex-none rounded-full" style={{ background: a.fresh ? 'var(--color-son)' : 'transparent' }} aria-hidden />
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="text-[13px] leading-snug">
                          <strong className="font-semibold">{a.who.name}</strong>{' '}
                          {a.kind === 'rating' ? (
                            <>chấm <span className="text-[var(--color-accent)]">{a.stars}★</span> cho</>
                          ) : (
                            <>bình luận ở</>
                          )}{' '}
                          <span className="text-[var(--color-muted)]">{a.storyTitle}</span>
                        </span>
                        {a.body && (
                          <span className="line-clamp-2 text-[12.5px] leading-snug text-[var(--color-muted)]">“{a.body}”</span>
                        )}
                        <span className="text-[11px] text-[var(--color-faint)]">
                          {postedAgo(Date.parse(a.at))}
                          {a.fresh && <span className="sr-only">, mới</span>}
                        </span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </>
          )}
          {(podcast || items.length > 0) && (
            <div className={`label px-3.5 pb-1 pt-3 text-[10px] ${activity.length > 0 ? 'border-t border-[var(--color-line)]' : ''}`}>Truyện theo dõi</div>
          )}
          {podcast && (
            <Link
              href="/kham-pha?ke=tam-su"
              onClick={() => setOpen(false)}
              className="flex items-center gap-3 border-b border-[var(--color-line)] px-3.5 py-2.5 transition-colors hover:bg-[var(--color-raised)]"
            >
              <span className="grid h-[46px] w-[34px] flex-none place-items-center rounded-[3px] bg-[var(--color-accent-soft)] text-[var(--color-accent)]" aria-hidden>
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px]">Tâm sự</span>
                <span className={`text-[11.5px] ${podcast.newEpisodes > 0 ? 'text-[var(--color-accent)]' : 'text-[var(--color-faint)]'}`}>
                  {podcast.newEpisodes > 0 ? `${podcast.newEpisodes} tập mới` : 'Chưa có tập mới'}
                </span>
              </span>
            </Link>
          )}
          {items.length > 0 && (
            <ul>
              {items.slice(0, 30).map((f) => (
                <li key={f.storyId}>
                  <Link
                    href={f.newChapters > 0 ? `/doc/${f.storyId}/${f.firstNew}` : `/doc/${f.storyId}`}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 px-3.5 py-2.5 transition-colors hover:bg-[var(--color-raised)]"
                  >
                    <span className="cover h-[46px] w-[34px] flex-none">
                      {f.coverUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={thumbUrl(f.coverUrl)} alt="" loading="lazy" />
                      )}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13px]">{f.title}</span>
                      <span className={`text-[11.5px] ${f.newChapters > 0 ? 'text-[var(--color-accent)]' : 'text-[var(--color-faint)]'}`}>
                        {f.newChapters > 0 ? `${f.newChapters} chương mới · đọc từ chương ${f.firstNew}` : `${f.totalChapters} chương`}
                      </span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          </div>
        </div>
      )}
    </div>
  );
}
