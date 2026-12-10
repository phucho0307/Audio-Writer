/**
 * When a story says it was posted.
 *
 * Stories from 1/12/2026 on: when they were really created. The catalogue
 * before that was loaded in bulk over a couple of days, so each is given a
 * display date instead, fixed by its id: three weeks to six months before
 * 4/12/2026. "Mới nhất" sorts by this same date, so order and labels agree.
 */
const REAL_FROM = Date.parse('2026-12-01T00:00:00+07:00');
const DAY = 86_400_000;
const NEWEST = Date.parse('2026-12-04T00:00:00+07:00') - 21 * DAY;
const OLDEST = Date.parse('2026-12-04T00:00:00+07:00') - 182 * DAY;

function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** An imported work by a famous author, rather than a Chinese novel, a podcast or a story written here. */
export function byFamousAuthor(story: { textSource?: unknown }): boolean {
  const source = story.textSource as { collectionId?: string } | null | undefined;
  return Boolean(source) && source!.collectionId !== 'chinese-drama' && source!.collectionId !== 'podcast-tam-su';
}

/** Null for famous authors' works: they carry no date, and come last under "Mới nhất". */
export function postedAt(story: { id: string; createdAt: string; textSource?: unknown }): number | null {
  if (byFamousAuthor(story)) return null;
  // A podcast episode is dated by when it went out, not when it was loaded.
  const release = Date.parse((story.textSource as { releaseAt?: string } | null | undefined)?.releaseAt ?? '');
  if (!Number.isNaN(release)) return release;
  const real = Date.parse(story.createdAt);
  if (real >= REAL_FROM) return real;
  return OLDEST + (hash(`posted:${story.id}`) / 2 ** 32) * (NEWEST - OLDEST);
}

/** "5 phút trước", "1 ngày trước", "3 tuần trước", "6 tháng trước". */
export function postedAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, (now - at) / 1000);
  if (s < 60) return 'vừa xong';
  if (s < 3600) return `${Math.floor(s / 60)} phút trước`;
  if (s < 86_400) return `${Math.floor(s / 3600)} giờ trước`;
  const d = Math.floor(s / 86_400);
  if (d < 7) return `${d} ngày trước`;
  if (d < 30) return `${Math.floor(d / 7)} tuần trước`;
  if (d < 365) return `${Math.floor(d / 30)} tháng trước`;
  return `${Math.floor(d / 365)} năm trước`;
}
