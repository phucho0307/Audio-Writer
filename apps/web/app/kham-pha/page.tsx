import Explore from './Explore';
import { within } from '@/lib/home-server';
import { shelfPage } from '@/lib/shelf-server';
import type { Shelf } from '@/lib/shelf';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The first 24 cards go out with the page; everything after is asked for by the browser. */
export default async function Page({ searchParams }: Props) {
  const q = await searchParams;
  const author = typeof q.tacgia === 'string' ? q.tacgia.slice(0, 80) : null;
  let shelf: Shelf = q.ke === 'truyen-trung' ? 'chinese' : q.ke === 'tam-su' || q.ke === 'podcast' ? 'podcast' : author ? 'famous' : 'all';
  let authorId = shelf === 'famous' ? author : null;
  const ask = () => within(shelfPage({ shelf, authorId, genres: [], query: '', sort: 'popular', page: 1 }));
  let first = await ask();
  // An old link to an author who is no longer here.
  if (first && authorId && !first.author) {
    shelf = 'all';
    authorId = null;
    first = await ask();
  }
  return (
    <Explore
      key={`${shelf}:${authorId ?? ''}`}
      first={first}
      initial={{ shelf, authorId, mode: q.tim === 'ai' ? 'ai' : 'plain' }}
    />
  );
}
