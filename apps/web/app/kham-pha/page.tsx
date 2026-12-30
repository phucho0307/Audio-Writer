import Explore from './Explore';
import { within } from '@/lib/home-server';
import { shelfPage } from '@/lib/shelf-server';
import { defaultSort, shelfFromParams } from '@/lib/shelf';

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The first 24 cards go out with the page; everything after is asked for by the browser. */
export default async function Page({ searchParams }: Props) {
  const q = await searchParams;
  const shelf = shelfFromParams(typeof q.ke === 'string' ? q.ke : null);
  const first = await within(shelfPage({ shelf, genres: [], query: '', sort: defaultSort(shelf), page: 1 }));
  return (
    <Explore
      key={shelf}
      first={first}
      initial={{ shelf, mode: q.tim === 'ai' ? 'ai' : 'plain' }}
    />
  );
}
