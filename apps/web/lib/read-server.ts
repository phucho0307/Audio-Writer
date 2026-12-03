import 'server-only';
import { headers } from 'next/headers';
import { mainBranch, type BranchRead, type Story } from './api';
import { within } from './home-server';

/**
 * A chapter (or a story's contents) sent inside the page, so the words are
 * there before any code has run.
 *
 * Asked for with no identity at all, so it can only ever hold what a stranger
 * may read. And only for a PUBLIC story with nothing locked: private and
 * unlisted stories, drafts and paid chapters are left to the browser, which
 * asks as whoever is signed in.
 */
export interface FirstRead {
  story: Story;
  read: BranchRead;
}

const API_URL = process.env.API_URL ?? 'http://localhost:4000';
const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** Long enough to share between readers, short enough that an edit or a story made private is not left up. */
const FRESH_MS = 15_000;
const KEEP = 150;
/** Asking again from the browser costs more than this, so the words are worth the wait. */
const WAIT_MS = 6_000;
const held = new Map<string, { at: number; value: Promise<FirstRead | null> }>();

async function get<T>(path: string, ip: string | undefined): Promise<T | null> {
  const res = await fetch(`${API_URL}/api${path}`, {
    cache: 'no-store',
    // The reader's address, so the API's limits count them and not this server.
    headers: ip ? { 'X-Forwarded-For': ip } : {},
    signal: AbortSignal.timeout(8_000),
  });
  return res.ok ? ((await res.json()) as T) : null;
}

async function load(id: string, wanted: string | null, only: string, ip: string | undefined): Promise<FirstRead | null> {
  const story = await get<Story>(`/stories/${id}`, ip);
  if (!story || story.visibility !== 'PUBLIC') return null;
  const branch = wanted ? story.branches.find((b) => b.id === wanted) : mainBranch(story);
  if (!branch || branch.isDraft) return null;
  const read = await get<BranchRead>(`/branches/${branch.id}?only=${only}`, ip);
  if (!read || !read.access.unlocked) return null;
  // Not needed to draw the page, and it would travel inside the HTML twice.
  return { story, read: { ...read, text: '', branch: { ...read.branch, story: undefined as never } } };
}

/** `depth` null: the contents, with no chapter text. */
export async function firstRead(id: string, wanted: unknown, depth: number | null): Promise<FirstRead | null> {
  const branch = typeof wanted === 'string' ? wanted : null;
  if (!ID.test(id) || (branch && !ID.test(branch))) return null;
  if (depth !== null && !(Number.isInteger(depth) && depth >= 0 && depth < 100_000)) return null;
  const only = depth === null ? 'none' : String(depth);
  const key = `${id}|${branch ?? ''}|${only}`;
  const hit = held.get(key);
  if (hit && Date.now() - hit.at < FRESH_MS) return within(hit.value, WAIT_MS);

  const ip = (await headers()).get('x-forwarded-for')?.split(',').pop()?.trim();
  const value = load(id, branch, only, ip).catch(() => null);
  if (held.size >= KEEP) held.delete(held.keys().next().value!);
  held.delete(key);
  held.set(key, { at: Date.now(), value });
  // A miss may be one reader's rate limit: not everyone's answer.
  void value.then((v) => {
    if (!v && held.get(key)?.value === value) held.delete(key);
  });
  return within(value, WAIT_MS);
}
