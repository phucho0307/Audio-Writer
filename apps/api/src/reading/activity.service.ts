import { Injectable } from '@nestjs/common';
import { CurrentUserService } from '../auth/current-user.service';
import { PrismaService } from '../prisma/prisma.service';

/** How many of each kind the bell lists. */
const SHOWN = 20;

export interface ActivityItem {
  kind: 'rating' | 'comment';
  id: string;
  storyId: string;
  storyTitle: string;
  /** Chapter number, for a comment. */
  chapter: number | null;
  who: { name: string; handle: string };
  stars: number | null;
  /** The comment, cut short. */
  body: string | null;
  at: string;
  fresh: boolean;
}

/**
 * What other people did on the stories you wrote: stars and comments.
 *
 * Read off the ratings and comments themselves against one timestamp on the
 * account (when the bell was last opened), so writing a rating or a comment
 * writes nothing extra, the same choice as followed stories make. Your own
 * stars and comments on your own story are not news to you and are left out.
 */
@Injectable()
export class ActivityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
  ) {}

  async mine(): Promise<{ unseen: number; items: ActivityItem[] }> {
    const me = await this.currentUser.current();
    const account = await this.prisma.user.findUnique({
      where: { id: me.id },
      select: { activitySeenAt: true, createdAt: true },
    });
    const since = account?.activitySeenAt ?? account?.createdAt ?? new Date(0);
    const others = { not: me.id };
    const onMine = { story: { ownerId: me.id } };
    const commentsOnMine = { contribution: { branch: onMine } };
    const who = { select: { displayName: true, handle: true } };

    const [ratings, comments, newRatings, newComments] = await Promise.all([
      this.prisma.storyRating.findMany({
        where: { ...onMine, userId: others },
        orderBy: { updatedAt: 'desc' },
        take: SHOWN,
        select: { id: true, stars: true, updatedAt: true, story: { select: { id: true, title: true } }, user: who },
      }),
      this.prisma.comment.findMany({
        where: { ...commentsOnMine, userId: others },
        orderBy: { createdAt: 'desc' },
        take: SHOWN,
        select: {
          id: true,
          body: true,
          createdAt: true,
          user: who,
          contribution: { select: { depth: true, branch: { select: { story: { select: { id: true, title: true } } } } } },
        },
      }),
      this.prisma.storyRating.count({ where: { ...onMine, userId: others, updatedAt: { gt: since } } }),
      this.prisma.comment.count({ where: { ...commentsOnMine, userId: others, createdAt: { gt: since } } }),
    ]);

    const items: ActivityItem[] = [
      ...ratings.map((r) => ({
        kind: 'rating' as const,
        id: r.id,
        storyId: r.story.id,
        storyTitle: r.story.title,
        chapter: null,
        who: { name: r.user.displayName, handle: r.user.handle },
        stars: r.stars,
        body: null,
        at: r.updatedAt.toISOString(),
        fresh: r.updatedAt > since,
      })),
      ...comments.map((c) => ({
        kind: 'comment' as const,
        id: c.id,
        storyId: c.contribution.branch.story.id,
        storyTitle: c.contribution.branch.story.title,
        chapter: c.contribution.depth + 1,
        who: { name: c.user.displayName, handle: c.user.handle },
        stars: null,
        body: c.body.length > 140 ? `${c.body.slice(0, 140)}…` : c.body,
        at: c.createdAt.toISOString(),
        fresh: c.createdAt > since,
      })),
    ].sort((a, b) => b.at.localeCompare(a.at));

    return { unseen: newRatings + newComments, items: items.slice(0, SHOWN) };
  }

  /** The bell was opened: everything until now has been seen. */
  async seen() {
    const me = await this.currentUser.current();
    await this.prisma.user.update({ where: { id: me.id }, data: { activitySeenAt: new Date() } });
    return { ok: true };
  }
}
