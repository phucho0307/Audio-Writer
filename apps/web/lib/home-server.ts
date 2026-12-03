import 'server-only';
import type { HomeShelf, HomeStory, Story } from './api';

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const FRESH_MS = 60_000;
/** A page does not wait longer than this for its stories; the browser asks instead. */
const WAIT_MS = 1_500;

/** The value if it comes in time, otherwise null. */
export function within<T>(value: Promise<T>, ms = WAIT_MS): Promise<T | null> {
  return Promise.race([
    value.catch(() => null),
    new Promise<null>((r) => setTimeout(() => r(null), ms)),
  ]);
}

let held: { at: number; home: HomeShelf } | null = null;
let loading: Promise<HomeShelf> | null = null;

async function load(): Promise<HomeShelf> {
  const res = await fetch(`${API_URL}/api/stories/home`, { cache: 'no-store', signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`home ${res.status}`);
  const all = (await res.json()) as { covers: string[]; stories: Story[]; totals: HomeShelf['totals'] };
  // Only what the front page draws: this travels inside its HTML.
  const stories: HomeStory[] = all.stories
    .filter((s) => s.coverUrl)
    .map(({ id, title, coverUrl, contributionCount, textSource }) => ({
      id,
      title,
      coverUrl,
      contributionCount,
      imported: Boolean(textSource),
    }));
  return { covers: all.covers, stories, totals: all.totals };
}

/** The front page's stories, about a minute old at most; null when the API is slow or down. */
export function homeShelf(): Promise<HomeShelf | null> {
  if (held && Date.now() - held.at < FRESH_MS) return Promise.resolve(held.home);
  loading ??= load()
    .then((home) => {
      held = { at: Date.now(), home };
      return home;
    })
    .catch((err: Error) => {
      // Try again in a while rather than on every request.
      if (held) held.at = Date.now() - FRESH_MS + 10_000;
      throw err;
    })
    .finally(() => {
      loading = null;
    });
  if (held) {
    loading.catch(() => {});
    return Promise.resolve(held.home);
  }
  return within(loading);
}
