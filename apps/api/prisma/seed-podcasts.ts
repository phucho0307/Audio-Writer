import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { AuthorType, PrismaClient, Role, StoryStatus, Visibility } from '@prisma/client';
import { PODCAST_COLLECTION, podcastPostedAt } from '../src/stories/podcast';

/**
 * "Tâm sự": confessions, one story of one chapter each. Ranks 1-200 are
 * translated, and were put up one a day by rank. From 201 they were written in
 * Vietnamese (`native`) and carry the day they were first posted
 * (`posted_at`). The shelf runs newest first. Those under MIN_WORDS are left out.
 *
 * The texts live in prisma/podcast-stories/ (ignored by git, like the other
 * imported texts). This script always rewrites the web catalogue
 * (apps/web/lib/podcast-catalog.json: titles and ids, no text); with --db it
 * also creates the stories, all PUBLIC at once, each dated a day before the
 * next (`releaseAt`, which the site shows as when it was posted).
 *
 *   npx tsx prisma/seed-podcasts.ts          # catalogue only
 *   dotenv -e ../../.env -- tsx prisma/seed-podcasts.ts --db
 */
type Source = {
  rank: number; id: string; title: string; content: string;
  author_display: string; source_id: keyof typeof SOURCES; source_url: string; tags: string[];
  native?: boolean;
  /** ISO time the writer first posted it; native ones only. */
  posted_at?: string;
  /** 1 = the most read and best liked on the shelf; native ones only. */
  popularity?: number;
};

const prisma = new PrismaClient();
const words = (text: string) => text.trim().split(/\s+/u).filter(Boolean).length;
/** Narration runs at about this many Vietnamese syllables a minute. */
const PER_MINUTE = 180;
/** Under about a minute of listening is too short to be an episode: left off the shelf. */
const MIN_WORDS = 200;

function stableId(key: string): string {
  const bytes = createHash('sha256').update(`audio-writer:podcast:v1:${key}`).digest();
  bytes[6] = (bytes[6] & 15) | 80;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.subarray(0, 16).toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** The few tags the translation left in English; the rest are already Vietnamese. */
const TAGS: Record<string, string | null> = {
  family: 'gia đình', friendship: 'tình bạn', relationships: 'tình yêu', 'self-love': 'chữa lành',
  healing: 'chữa lành', 'mental health': 'chữa lành', burnout: 'áp lực', workplace: 'áp lực', HR: 'áp lực',
  expectations: 'áp lực', identity: 'cuộc sống', life: 'cuộc sống', change: 'bắt đầu lại', courage: 'bắt đầu lại',
  shame: 'bí mật', silence: 'bí mật', immigration: 'xa nhà', london: 'xa nhà', letters: 'tiếc nuối',
  art: 'cuộc sống', accountability: 'cuộc sống', 'tâm sự': null,
};

function genresOf(tags: string[]): string[] {
  const out = tags.map((t) => (t in TAGS ? TAGS[t] : t)).filter((t): t is string => Boolean(t));
  return [...new Set(out.map((t) => t.charAt(0).toLocaleUpperCase('vi') + t.slice(1)))];
}

function synopsisOf(text: string): string {
  const first = text.trim().split(/\n+/)[0];
  return first.length > 220 ? `${first.slice(0, 220).replace(/\s+\S*$/, '')}…` : first;
}

/** Shown as "Ẩn danh": the site names neither the writer nor where it was posted. */
const SOURCES = {
  offmychest: { name: 'Ẩn danh', authorName: 'Ẩn danh' },
  unfiltered: { name: 'Ẩn danh', authorName: 'Ẩn danh' },
  vozforums: { name: 'Ẩn danh', authorName: 'Ẩn danh' },
} as const;

const TRANSLATED = 200;

/**
 * Starting numbers for the episodes chosen to lead "Phổ biến nhất" and "Được
 * thích nhất". Readers' own views and stars add to these. Ratings are 4.9 from
 * more than the demo placeholders ever show (at most 492), so they lead the
 * "liked" order; views stay under the site's own most-read stories.
 */
function standingOf(popularity: number) {
  const i = popularity - 1;
  const ratingCount = Math.max(500, 980 - i * 9);
  return { viewCount: Math.max(150, 880 - i * 14), ratingCount, ratingSum: Math.round(ratingCount * 4.9) };
}
/** When the site says it was posted. */
function releaseOf(e: Source): Date {
  if (e.rank <= TRANSLATED) return podcastPostedAt(e.rank - 1);
  const at = Date.parse(e.posted_at ?? '');
  if (Number.isNaN(at)) throw new Error(`No posting date: ${e.id}`);
  return new Date(at);
}

async function main() {
  const data: { stories: Source[] } = JSON.parse(
    await readFile(join(__dirname, 'podcast-stories', 'stories.vi.json'), 'utf8'),
  );
  const all = [...data.stories].sort((a, b) => releaseOf(b).getTime() - releaseOf(a).getTime());
  if (all.filter((e) => e.rank <= TRANSLATED).length !== TRANSLATED || new Set(all.map((e) => e.id)).size !== all.length
    || new Set(all.map((e) => e.rank)).size !== all.length) {
    throw new Error(`Expected ${TRANSLATED} translated stories and distinct ids and ranks.`);
  }
  const episodes = all.filter((e) => words(e.content) >= MIN_WORDS);
  const short = all.filter((e) => words(e.content) < MIN_WORDS);
  for (const e of all) {
    if (!e.title.trim() || !e.content.trim() || !(e.source_id in SOURCES) || !e.source_url.startsWith('https://')) {
      throw new Error(`Damaged episode ${e.id}`);
    }
  }

  const catalog = {
    name: 'Tâm sự',
    works: episodes.map((e) => ({
      id: `podcast-${e.rank}`,
      nativeStoryId: stableId(e.id),
      title: e.title,
      hostName: SOURCES[e.source_id].authorName,
      genres: genresOf(e.tags),
      minutes: Math.max(1, Math.round(words(e.content) / PER_MINUTE)),
    })),
  };
  const out = join(__dirname, '..', '..', 'web', 'lib', 'podcast-catalog.json');
  await writeFile(out, `${JSON.stringify(catalog, null, 2)}\n`);
  console.log(`catalogue: ${catalog.works.length} episodes (${short.length} too short, left out) -> ${out}`);
  if (!process.argv.includes('--db')) return;

  const owner = await prisma.user.findFirst({ where: { role: Role.ADMIN }, orderBy: { createdAt: 'asc' } });
  if (!owner) throw new Error('An existing library administrator is required.');
  const importedAt = new Date().toISOString();
  let created = 0, verified = 0, renamed = 0, retexted = 0, retitled = 0, redated = 0, standing = 0;
  for (const e of episodes) {
    const storyId = stableId(e.id);
    const branchId = stableId(`${e.id}:main`);
    const chapterId = stableId(`${e.id}:chapter:0`);
    const text = e.content.trim();
    const releaseAt = releaseOf(e);
    await prisma.$transaction(async (tx) => {
      const existing = await tx.contribution.findUnique({ where: { id: chapterId } });
      if (existing) {
        const story = await tx.story.findUniqueOrThrow({ where: { id: storyId }, select: { textSource: true, title: true, branchCount: true } });
        // A corrected episode (a mention of where it was first posted taken
        // out): the one chapter is rewritten in place. Never once someone has
        // forked it - their branch reads this chapter by reference.
        if (existing.textPlain !== text || story.title !== e.title.trim()) {
          if (story.branchCount > 1) throw new Error(`Forked, not rewriting: ${e.id}`);
          await tx.contribution.update({
            where: { id: chapterId },
            data: { title: e.title.trim(), content: { type: 'doc', text }, textPlain: text, wordCount: words(text) },
          });
          await tx.story.update({
            where: { id: storyId },
            data: { title: e.title.trim(), synopsis: synopsisOf(text), wordCount: words(text) },
          });
          await tx.storyCard.updateMany({ where: { storyId }, data: { stale: true } });
          // The narration reads the chapter, not the title: a new title alone
          // keeps it. New words: the next listener gets it made again.
          if (existing.textPlain !== text) {
            await tx.audioClip.deleteMany({ where: { contributionId: chapterId } });
            retexted++;
          } else retitled++;
        }
        let was = story.textSource as Record<string, unknown>;
        // Native ones first went up on made-up days; they now carry the real one.
        if (e.native && was.releaseAt !== releaseAt.toISOString()) {
          was = { ...was, releaseAt: releaseAt.toISOString() };
          await tx.story.update({ where: { id: storyId }, data: { textSource: was as object } });
          redated++;
        }
        const source = SOURCES[e.source_id];
        if (was.authorName !== source.authorName || was.name !== source.name || was.url !== '') {
          await tx.story.update({ where: { id: storyId }, data: { textSource: { ...was, authorName: source.authorName, name: source.name, url: '' } } });
          renamed++;
        }
        verified++;
        return;
      }
      const source = SOURCES[e.source_id];
      await tx.story.create({ data: {
        id: storyId, ownerId: owner.id, title: e.title.trim(), synopsis: synopsisOf(text),
        textSource: {
          // No link: the site does not say where a story was first posted.
          // The original address stays in prisma/podcast-stories/ only.
          authorId: PODCAST_COLLECTION, authorName: source.authorName, name: source.name, url: '',
          importedAt, collectionId: PODCAST_COLLECTION, translator: null,
          changes: e.native
            ? 'Bài viết bằng tiếng Việt, giữ nguyên lời người viết; chỉ viết đầy đủ chữ tắt.'
            : 'Dịch sang tiếng Việt, giữ ngôi kể, thứ tự và ý của bài gốc.',
          releaseAt: releaseAt.toISOString(),
        },
        genres: genresOf(e.tags), language: 'vi', status: StoryStatus.COMPLETE,
        visibility: Visibility.PUBLIC,
        allowForks: true, unlockPrice: 0, freeChapters: 1, contributionCount: 1, wordCount: words(text),
      } });
      await tx.branch.create({ data: { id: branchId, storyId, ownerId: owner.id, name: 'main', isRoot: true, lineage: [] } });
      await tx.contribution.create({ data: {
        id: chapterId, branchId, parentId: null, depth: 0, title: e.title.trim(), authorId: null,
        authorType: AuthorType.HUMAN, content: { type: 'doc', text }, textPlain: text, wordCount: words(text),
      } });
      await tx.branch.update({ where: { id: branchId }, data: { headContributionId: chapterId, depth: 0 } });
      await tx.story.update({ where: { id: storyId }, data: { mainBranchId: branchId } });
      created++;
    }, { timeout: 30_000 });
    // Raised to the starting numbers, never lowered: real views and stars stay.
    if (e.popularity) {
      const want = standingOf(e.popularity);
      const now = await prisma.story.findUniqueOrThrow({ where: { id: storyId }, select: { viewCount: true, ratingCount: true, ratingSum: true } });
      const more = want.ratingCount - now.ratingCount;
      if (now.viewCount < want.viewCount || more > 0) {
        await prisma.story.update({
          where: { id: storyId },
          data: {
            viewCount: Math.max(now.viewCount, want.viewCount),
            ...(more > 0 ? { ratingCount: { increment: more }, ratingSum: { increment: Math.round(more * 4.9) } } : {}),
          },
        });
        standing++;
      }
    }
  }
  // Too short: one already put up is taken back down (kept, not deleted).
  const hidden = await prisma.story.updateMany({
    where: { id: { in: short.map((e) => stableId(e.id)) }, visibility: { not: Visibility.PRIVATE } },
    data: { visibility: Visibility.PRIVATE },
  });
  const open = await prisma.story.count({ where: { id: { in: episodes.map((e) => stableId(e.id)) }, visibility: Visibility.PUBLIC } });
  console.log(JSON.stringify({ created, verified, renamed, retexted, retitled, redated, standing, hidden: hidden.count, public: open }));
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
