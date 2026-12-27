import catalog from './podcast-catalog.json';

/**
 * One podcast on the "Podcast tâm sự" shelf. Each one is a story on the site
 * (`nativeStoryId`), so it plays, keeps its place and is rated like any story;
 * this file only says which stories are podcasts and how to show them.
 * The shelf stays hidden while the list is empty.
 */
export type PodcastWork = {
  id: string;
  nativeStoryId: string;
  title: string;
  /** Who is talking: the host or the channel. */
  hostName: string;
  genres: string[];
  /** About how long the narration runs. */
  minutes: number;
  coverUrl?: string | null;
};

export const PODCASTS = catalog.works as PodcastWork[];
export const PODCAST_SHELF_NAME = catalog.name;
