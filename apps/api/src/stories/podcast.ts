/** "Podcast tâm sự": the stories that are podcast episodes carry this collection. */
export const PODCAST_COLLECTION = 'podcast-tam-su';

const DAY = 86_400_000;
/** The first load: all 200 at once, dated a day apart back from this evening. */
const NEWEST = Date.parse('2026-12-10T21:00:00+07:00');

/** Display date of episode `index` (0 = best ranked, the most recent) of the first load. */
export function podcastPostedAt(index: number): Date {
  return new Date(NEWEST - index * DAY);
}
