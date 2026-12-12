import Landing from './_landing/Landing';
import { homeShelf, within } from '@/lib/home-server';
import { latestStories, podcastToday } from '@/lib/shelf-server';

// The covers go out inside the page itself: asked for by the browser, they
// waited for the code, the sign-in check and the list, one after another.
export const dynamic = 'force-dynamic';

export default async function Page() {
  // Not worth holding the page for: a section that is late is simply left out.
  const [home, today, latest] = await Promise.all([homeShelf(), within(podcastToday()), within(latestStories())]);
  return <Landing home={home} today={today} latest={latest ?? []} />;
}
