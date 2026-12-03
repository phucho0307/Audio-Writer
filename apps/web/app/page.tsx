import Landing from './_landing/Landing';
import { homeShelf } from '@/lib/home-server';

// The covers go out inside the page itself: asked for by the browser, they
// waited for the code, the sign-in check and the list, one after another.
export const dynamic = 'force-dynamic';

export default async function Page() {
  return <Landing home={await homeShelf()} />;
}
