import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Role, Visibility } from '@prisma/client';
import { CurrentUserService } from '../auth/current-user.service';
import { PrismaService } from '../prisma/prisma.service';

const DAY = 86_400_000;
/** Rows per list on the writing section. */
const LATEST = 30;

/** A person, not the owner and not a seeded account. */
const REAL = { role: { not: Role.ADMIN }, NOT: { email: { endsWith: '.local' } } };

/**
 * The numbers that decide whether the trial run becomes a paid deployment:
 * the plan is to pay for real hosting once a hundred people use the site.
 *
 * "Use" means came back, not signed up: anyone, signed in or not, seen on a
 * later Vietnam day than their first visit. Signed-out people are counted by
 * their browser, as in PresenceService; a browser that later signed in counts
 * once, as its account.
 *
 * Admins are left out of every count, and so are the seeded accounts
 * (`@audiowriter.local`, from prisma/seed-stories.ts): the owner testing the
 * site is not a user.
 */
@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
  ) {}

  private async assertAdmin(): Promise<void> {
    const me = await this.currentUser.current();
    // 404, not 403: the page should not announce that it exists.
    if (me.role !== Role.ADMIN) throw new NotFoundException();
  }

  /**
   * Who is writing: the stories people started, the chapters in them, and the
   * branches they made. Titles, names and counts only, never the text.
   * Imported works (`textSource`) are not somebody writing.
   */
  async writing() {
    await this.assertAdmin();
    const week = new Date(Date.now() - 7 * DAY);
    const storyWhere = { owner: REAL, textSource: { equals: Prisma.DbNull } };
    const forkWhere = { owner: REAL, forkedFromBranchId: { not: null }, contributions: { some: {} } };
    const author = { select: { handle: true, displayName: true } };

    const [stories, newStories, published, forks, newForks, [chapters], recent, recentForks] = await Promise.all([
      this.prisma.story.count({ where: storyWhere }),
      this.prisma.story.count({ where: { ...storyWhere, createdAt: { gt: week } } }),
      this.prisma.story.count({ where: { ...storyWhere, visibility: { not: Visibility.PRIVATE } } }),
      this.prisma.branch.count({ where: forkWhere }),
      this.prisma.branch.count({ where: { ...forkWhere, createdAt: { gt: week } } }),
      // A revision copies every chapter of the story it revises. The same
      // depth of the same story (or fork) is one chapter, dated from its first.
      this.prisma.$queryRaw<{ all: number; week: number; writers: number }[]>`
        SELECT COUNT(*)::int AS all, COUNT(*) FILTER (WHERE first > ${week})::int AS week,
               COUNT(DISTINCT "authorId")::int AS writers
        FROM (
          SELECT c."authorId", MIN(c."createdAt") AS first
          FROM contributions c
          JOIN branches b ON b.id = c."branchId"
          JOIN stories s ON s.id = b."storyId"
          JOIN users u ON u.id = c."authorId"
          WHERE u.role <> 'ADMIN' AND u.email NOT LIKE '%.local'
            AND (s."textSource" IS NULL OR b."forkedFromBranchId" IS NOT NULL)
          GROUP BY c."authorId", s.id, CASE WHEN b."forkedFromBranchId" IS NULL THEN s.id ELSE b.id END, c.depth
        ) k`,
      this.prisma.story.findMany({
        where: storyWhere,
        orderBy: { updatedAt: 'desc' },
        take: LATEST,
        select: {
          id: true, title: true, visibility: true, contributionCount: true, wordCount: true,
          createdAt: true, updatedAt: true, owner: author,
        },
      }),
      this.prisma.branch.findMany({
        where: forkWhere,
        orderBy: { createdAt: 'desc' },
        take: LATEST,
        select: {
          id: true, name: true, forkedAtDepth: true, isDraft: true, createdAt: true, owner: author,
          _count: { select: { contributions: true } },
          story: { select: { id: true, title: true, visibility: true } },
        },
      }),
    ]);

    return {
      stories, newStories, published, forks, newForks,
      chapters: chapters.all, newChapters: chapters.week, writers: chapters.writers,
      recent: recent.map(({ visibility, ...s }) => ({ ...s, visible: visibility !== Visibility.PRIVATE })),
      recentForks: recentForks.map(({ _count, story, isDraft, ...b }) => ({
        ...b,
        chapters: _count.contributions,
        story: { id: story.id, title: story.title },
        visible: !isDraft && story.visibility !== Visibility.PRIVATE,
      })),
    };
  }

  async stats() {
    await this.assertAdmin();

    const now = Date.now();
    const since = (days: number) => new Date(now - days * DAY);
    const notAdmin = { user: REAL };

    // Distinct (user, day) pairs over the last 30 days, in Vietnam's days.
    // Columns hold UTC without a zone, and Vietnam is UTC+7 all year.
    const days = await this.prisma.$queryRaw<{ userId: string; days: bigint; last: Date }[]>`
      SELECT s."userId", COUNT(DISTINCT (s."createdAt" + interval '7 hours')::date) AS days,
             MAX(s."createdAt") AS last
      FROM sessions s JOIN users u ON u.id = s."userId"
      WHERE u.role <> 'ADMIN' AND u.email NOT LIKE '%.local' AND s."createdAt" > ${since(30)}
      GROUP BY s."userId"`;
    const activeWithin = (d: number) => days.filter((r) => r.last > since(d)).length;

    // Columns hold UTC without a zone, and Vietnam is UTC+7 all year.
    const [{ returning }] = await this.prisma.$queryRaw<{ returning: number }[]>`
      SELECT COUNT(*)::int AS returning
      FROM visitors v
      LEFT JOIN users u ON v.kind = 'USER' AND u.id = v.id
        AND u.role::text <> 'ADMIN' AND u.email NOT LIKE '%.local'
      WHERE ("lastSeen" + interval '7 hours')::date > ("firstSeen" + interval '7 hours')::date
        AND ((v.kind = 'ANON' AND NOT v.claimed) OR (v.kind = 'USER' AND u.id IS NOT NULL))`;

    const [users, newWeek, verified, listeners, comments, follows, ratings, signups] = await Promise.all([
      this.prisma.user.count({ where: REAL }),
      this.prisma.user.count({ where: { ...REAL, createdAt: { gt: since(7) } } }),
      this.prisma.user.count({ where: { ...REAL, emailVerifiedAt: { not: null } } }),
      this.prisma.readingProgress
        .groupBy({ by: ['userId'], where: { ...notAdmin, updatedAt: { gt: since(7) } } })
        .then((r) => r.length),
      this.prisma.comment.count({ where: { ...notAdmin, createdAt: { gt: since(7) } } }),
      this.prisma.storyFollow.count({ where: { ...notAdmin, createdAt: { gt: since(7) } } }),
      this.prisma.storyRating.count({ where: { ...notAdmin, createdAt: { gt: since(7) } } }),
      this.prisma.user.findMany({
        where: REAL,
        orderBy: { createdAt: 'desc' },
        take: 10,
        select: { handle: true, displayName: true, createdAt: true },
      }),
    ]);

    return {
      goal: 100,
      returning,
      users,
      newWeek,
      verified,
      active: { day: activeWithin(1), week: activeWithin(7), month: activeWithin(30) },
      week: { listeners, comments, follows, ratings },
      signups,
    };
  }
}
