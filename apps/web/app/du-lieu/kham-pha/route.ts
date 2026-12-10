import { shelfPage } from '@/lib/shelf-server';
import type { Shelf, SortBy } from '@/lib/shelf';

export const dynamic = 'force-dynamic';

const SHELVES: Shelf[] = ['all', 'library', 'famous', 'chinese', 'podcast'];
const SORTS: SortBy[] = ['popular', 'latest', 'liked'];

/** Requests per address per minute. Far above a person typing, far below a script. */
const LIMIT = 120;
let minute = 0;
let seen = new Map<string, number>();

function tooMany(req: Request): boolean {
  const now = Math.floor(Date.now() / 60_000);
  if (now !== minute) {
    minute = now;
    seen = new Map();
  }
  // Caddy puts the real address last; anything before it the caller may have made up.
  const ip = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim() || 'local';
  const n = (seen.get(ip) ?? 0) + 1;
  seen.set(ip, n);
  return n > LIMIT;
}

export async function GET(req: Request) {
  if (tooMany(req)) return Response.json({ message: 'Bạn thao tác nhanh quá. Đợi một phút rồi thử lại.' }, { status: 429 });
  const q = new URL(req.url).searchParams;
  const shelf = q.get('ke') as Shelf;
  const sort = q.get('sap') as SortBy;
  const author = q.get('tacgia');
  try {
    const page = await shelfPage({
      shelf: SHELVES.includes(shelf) ? shelf : 'all',
      sort: SORTS.includes(sort) ? sort : 'popular',
      authorId: author ? author.slice(0, 80) : null,
      query: (q.get('tim') ?? '').trim().slice(0, 100),
      genres: q.getAll('loai').slice(0, 10).map((g) => g.slice(0, 60).toLocaleLowerCase('vi')),
      page: Math.min(200, Math.max(1, Math.floor(Number(q.get('trang'))) || 1)),
    });
    return Response.json(page, { headers: { 'Cache-Control': 'public, max-age=30' } });
  } catch {
    return Response.json({ message: 'Chưa tải được truyện. Thử lại sau ít phút.' }, { status: 503 });
  }
}
