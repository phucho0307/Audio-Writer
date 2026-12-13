import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, NotFoundException, Post, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { IsBoolean, IsOptional, IsUUID, Matches } from 'class-validator';
import type { Request } from 'express';
import { clientIp } from '../auth/auth-failure.limiter';
import { AuthModule } from '../auth/auth.module';
import { CurrentUserService } from '../auth/current-user.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

/** Open tabs: "u:<account>#<tab>" or "a:<browser>#<tab>", score = last beat. */
const ONLINE = 'presence:online';
/**
 * A tab says when it is left, and is gone at once. This is only for those that
 * could not say: a crash, a dead battery, no network. A tab beats every minute,
 * so three missed ones.
 */
const ONLINE_MS = 3 * 60_000;
/** Back within this long, and it is still the same visit. */
const VISIT_GAP_MS = 15 * 60_000;
/** Whose tab it is: one person is one person, on however many tabs and devices. */
const person = (member: string) => member.split('#')[0];
/** Signed-in people whose current visit is still open: score = their last beat. */
const OPEN = 'presence:visits:open';
/** When each open visit began. */
const STARTED = 'presence:visits:start';
/** The same two for signed-out browsers, by their random id. */
const GUEST_OPEN = 'presence:gvisits:open';
const GUEST_STARTED = 'presence:gvisits:start';

/** A guest's name in the owner's table: the start of their random id. */
export const guestCode = (id: string) => id.replace(/-/g, '').slice(0, 4).toUpperCase();

type Visits = { open: string; started: string; write: (id: string, startedAt: Date, endedAt: Date) => Promise<unknown> };
/** How far back the history goes on one page. */
const HISTORY_DAYS = 31;
/** Signed-out browsers one network may add in a day, so nobody can inflate the count. */
const ANON_PER_IP_DAY = 300;
const DAY_MS = 86_400_000;
/** Vietnam is UTC+7 all year. */
const VN_MS = 7 * 3_600_000;
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit|externalagent|phantomjs|puppeteer|playwright|selenium|python|curl/i;

export const vnDay = (now: number) => new Date(now + VN_MS).toISOString().slice(0, 10);
export const vnMidnight = (now: number) => new Date(Math.floor((now + VN_MS) / DAY_MS) * DAY_MS - VN_MS);

class BeatDto {
  @IsUUID()
  id!: string;

  /** The first beat of a newly opened tab: one more visit. */
  @IsOptional()
  @IsBoolean()
  fresh?: boolean;

  /** Which tab of that browser, so closing one leaves the others online. */
  @IsOptional()
  @Matches(/^[0-9a-f]{8}$/)
  tab?: string;

  /** The last beat of a tab being closed or put away. */
  @IsOptional()
  @IsBoolean()
  leaving?: boolean;
}

/**
 * Who is here now, and how many people have ever been.
 *
 * An open page sends a heartbeat every minute. Redis keeps the time of each
 * tab's last one, and drops it when the tab says it is leaving. The first beat of
 * a person's day also goes to the database, which is what the totals count.
 *
 * A signed-in person is their account, on however many devices. A signed-out
 * one is a random id their browser keeps; no address or page is stored.
 */
@Injectable()
export class PresenceService {
  private readonly logger = new Logger(PresenceService.name);
  private readonly adminEmail: string;

  constructor(
    config: ConfigService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly currentUser: CurrentUserService,
  ) {
    this.adminEmail = config.get<string>('ADMIN_EMAIL', '').trim().toLowerCase();
  }

  /** Never fails a page: a missing number is better than an error. */
  async beat(id: string, ip: string, agent = '', fresh = false, tab = '', leaving = false): Promise<{ online: number | null }> {
    try {
      if (!BOT.test(agent)) await this.record(id.toLowerCase(), ip, fresh, tab, leaving);
      const online = await this.online();
      const user = await this.currentUser.optional();
      // Keep the real count private even when someone calls the API directly.
      return { online: user?.role === Role.ADMIN ? online : null };
    } catch (err) {
      this.logger.warn(`presence: ${(err as Error).message}`);
      return { online: null };
    }
  }

  private async record(id: string, ip: string, fresh: boolean, tab: string, leaving: boolean): Promise<void> {
    const now = Date.now();
    const user = await this.currentUser.optional();
    const who = user ? `u:${user.id}` : `a:${id}`;
    const suffix = tab && `#${tab}`;
    const seen = `presence:day:${vnDay(now)}:${who}`;
    const first = (await this.redis.client.set(seen, '1', 'EX', 2 * 86_400, 'NX')) === 'OK';

    if (first && !user) {
      const n = await this.redis.incrementWindow(`presence:ip:${vnDay(now)}:${ip}`, 2 * 86_400);
      if (n > ANON_PER_IP_DAY) {
        await this.redis.client.del(seen);
        return;
      }
    }

    if (leaving) await this.redis.client.zrem(ONLINE, who + suffix);
    else await this.redis.client.zadd(ONLINE, now, who + suffix);
    if (user) {
      await this.visit(this.members, user.id, now);
      // Signing in must not leave the same person online twice, or their
      // signed-out visit running on beside the account's.
      await this.redis.client.zrem(ONLINE, `a:${id}${suffix}`);
      await this.close(this.guests, id);
    } else {
      await this.visit(this.guests, id, now);
    }

    try {
      const at = new Date(now);
      const key = { kind: user ? 'USER' : 'ANON', id: user?.id ?? id };
      if (first) {
        await this.prisma.visitor.upsert({
          where: { kind_id: key },
          create: { ...key, firstSeen: at, lastSeen: at },
          // Only people are counted now, so one taken for a robot was not.
          update: { lastSeen: at, robot: false, ...(fresh ? { visits: { increment: 1 } } : {}) },
        });
      } else if (fresh) {
        await this.prisma.visitor.updateMany({ where: key, data: { robot: false, visits: { increment: 1 } } });
      }
      // Once per browser and account: this browser belongs to an account now.
      if (user && (await this.redis.client.set(`presence:claim:${id}`, '1', 'EX', 30 * 86_400, 'NX')) === 'OK') {
        await this.prisma.visitor.upsert({
          where: { kind_id: { kind: 'ANON', id } },
          create: { kind: 'ANON', id, claimed: true, firstSeen: at, lastSeen: at },
          update: { claimed: true },
        });
      }
    } catch (err) {
      // So the next beat tries again instead of losing this person's day.
      await this.redis.client.del(seen, `presence:claim:${id}`);
      throw err;
    }
  }

  /**
   * Keeps the account's current visit open, and closes any visit that has gone
   * quiet - this one, if the person was away, and everyone else's. Removing a
   * visit from OPEN is what claims the right to write it down, so two API
   * processes never record the same visit twice.
   */
  private readonly members: Visits = {
    open: OPEN,
    started: STARTED,
    write: (userId, startedAt, endedAt) => this.prisma.visit.create({ data: { userId, startedAt, endedAt } }),
  };

  private readonly guests: Visits = {
    open: GUEST_OPEN,
    started: GUEST_STARTED,
    write: (visitorId, startedAt, endedAt) => this.prisma.guestVisit.create({ data: { visitorId, startedAt, endedAt } }),
  };

  private async visit(kind: Visits, id: string, now: number): Promise<void> {
    const r = this.redis.client;
    const last = await r.zscore(kind.open, id);
    if (last !== null && now - Number(last) > VISIT_GAP_MS) await this.close(kind, id);
    if (last === null || now - Number(last) > VISIT_GAP_MS) await r.hset(kind.started, id, String(now));
    await r.zadd(kind.open, now, id);
    await this.closeQuiet(kind, now);
  }

  private async closeQuiet(kind: Visits, now: number): Promise<void> {
    for (const id of await this.redis.client.zrangebyscore(kind.open, 0, now - VISIT_GAP_MS)) await this.close(kind, id);
  }

  private async close(kind: Visits, id: string): Promise<void> {
    const r = this.redis.client;
    const [last, started] = await Promise.all([r.zscore(kind.open, id), r.hget(kind.started, id)]);
    if ((await r.zrem(kind.open, id)) !== 1 || last === null) return;
    await r.hdel(kind.started, id);
    const end = Number(last);
    await kind.write(id, new Date(Number(started ?? end)), new Date(end));
  }

  /** Who is here now, by name, and when signed-in people were here before. */
  async people() {
    await this.owner();
    const now = Date.now();
    for (const kind of [this.members, this.guests]) {
      await this.closeQuiet(kind, now).catch((err: Error) => this.logger.warn(`presence close: ${err.message}`));
    }
    const r = this.redis.client;
    const [beats, open, started, guestOpen, guestStarted] = await Promise.all([
      r.zrangebyscore(ONLINE, now - ONLINE_MS, '+inf', 'WITHSCORES'),
      r.zrange(OPEN, 0, -1, 'WITHSCORES'),
      r.hgetall(STARTED),
      r.zrange(GUEST_OPEN, 0, -1, 'WITHSCORES'),
      r.hgetall(GUEST_STARTED),
    ]);
    const lastBeat = new Map<string, number>();
    const guestBeat = new Map<string, number>();
    for (let i = 0; i < beats.length; i += 2) {
      // Oldest first, so a person's latest tab is the one kept.
      const who = person(beats[i]);
      (who.startsWith('u:') ? lastBeat : guestBeat).set(who.slice(2), Number(beats[i + 1]));
    }
    const openOf = (list: string[], starts: Record<string, string>) => {
      const m = new Map<string, { start: number; last: number }>();
      for (let i = 0; i < list.length; i += 2) m.set(list[i], { start: Number(starts[list[i]] ?? list[i + 1]), last: Number(list[i + 1]) });
      return m;
    };
    const ongoing = openOf(open, started);
    const guestOngoing = openOf(guestOpen, guestStarted);
    const since = new Date(now - HISTORY_DAYS * DAY_MS);
    const [past, guestPast, robots] = await Promise.all([
      this.prisma.visit.findMany({
        where: { endedAt: { gte: since } },
        orderBy: { startedAt: 'desc' },
        take: 1000,
        select: { userId: true, startedAt: true, endedAt: true },
      }),
      this.prisma.guestVisit.findMany({
        where: { endedAt: { gte: since } },
        orderBy: { startedAt: 'desc' },
        take: 2000,
        select: { visitorId: true, startedAt: true, endedAt: true },
      }),
      this.prisma.visitor.findMany({ where: { kind: 'ANON', robot: true, lastSeen: { gte: since } }, select: { id: true } }),
    ]);
    const robot = new Set(robots.map((v) => v.id));
    const guest = (id: string) => {
      const code = guestCode(id);
      return { handle: `khach-${code.toLowerCase()}`, displayName: `Khách #${code}`, admin: false, guest: true };
    };
    const ids = [...new Set([...lastBeat.keys(), ...ongoing.keys(), ...past.map((v) => v.userId)])];
    const users = new Map(
      (
        await this.prisma.user.findMany({
          where: { id: { in: ids } },
          select: { id: true, handle: true, displayName: true, role: true },
        })
      ).map((u) => [u.id, { handle: u.handle, displayName: u.displayName, admin: u.role === Role.ADMIN }]),
    );
    const who = (id: string) => users.get(id) ?? null;
    return {
      guests: guestBeat.size,
      guestList: [...guestBeat.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([id, at]) => ({ user: guest(id), lastSeen: new Date(at), since: new Date(guestOngoing.get(id)?.start ?? at) })),
      members: [...lastBeat.entries()]
        .filter(([id]) => who(id))
        .sort((a, b) => b[1] - a[1])
        .map(([id, at]) => ({
          user: who(id)!,
          lastSeen: new Date(at),
          since: new Date(ongoing.get(id)?.start ?? at),
        })),
      history: [
        ...[...ongoing.entries()].map(([id, v]) => ({ userId: id, startedAt: new Date(v.start), endedAt: new Date(v.last), now: lastBeat.has(id) })),
        ...past.map((v) => ({ ...v, now: false })),
      ]
        .filter((v) => who(v.userId))
        .map(({ userId, ...v }) => ({ ...v, user: who(userId)! as { handle: string; displayName: string; admin: boolean; guest?: boolean } }))
        .concat([
          ...[...guestOngoing.entries()].map(([id, v]) => ({ startedAt: new Date(v.start), endedAt: new Date(v.last), now: guestBeat.has(id), user: guest(id) })),
          ...guestPast.filter((v) => !robot.has(v.visitorId)).map((v) => ({ startedAt: v.startedAt, endedAt: v.endedAt, now: false, user: guest(v.visitorId) })),
        ])
        .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()),
    };
  }

  private async online(): Promise<number> {
    await this.redis.client.zremrangebyscore(ONLINE, 0, Date.now() - ONLINE_MS);
    return new Set((await this.redis.client.zrange(ONLINE, 0, -1)).map(person)).size;
  }

  /** The owner's table. The admin role and the owner's own address, both; 404 to anyone else. */
  private async owner(): Promise<void> {
    const me = await this.currentUser.current();
    if (me.role !== Role.ADMIN || !this.adminEmail || me.email.toLowerCase() !== this.adminEmail) {
      throw new NotFoundException();
    }
  }

  async totals() {
    await this.owner();
    const now = Date.now();
    const count = async (since: Date) => {
      // Came back: opened the site again after closing it, whenever.
      const [r] = await this.prisma.$queryRaw<
        { guests: number; members: number; guestsBack: number; membersBack: number }[]
      >`
        WITH v AS (
          SELECT *, ("visits" >= 2) AS back
          FROM visitors
          WHERE NOT robot
        )
        SELECT COUNT(*) FILTER (WHERE v.kind = 'ANON' AND NOT v.claimed)::int AS guests,
               COUNT(*) FILTER (WHERE v.kind = 'USER' AND u.id IS NOT NULL)::int AS members,
               COUNT(*) FILTER (WHERE v.kind = 'ANON' AND NOT v.claimed AND v.back)::int AS "guestsBack",
               COUNT(*) FILTER (WHERE v.kind = 'USER' AND u.id IS NOT NULL AND v.back)::int AS "membersBack"
        FROM v
        LEFT JOIN users u ON v.kind = 'USER' AND u.id = v.id
          AND u.role::text <> 'ADMIN' AND u.email NOT LIKE '%.local'
        WHERE v."lastSeen" >= ${since}`;
      return {
        guests: r.guests,
        members: r.members,
        total: r.guests + r.members,
        back: { guests: r.guestsBack, members: r.membersBack, total: r.guestsBack + r.membersBack },
      };
    };
    const [today, week, month, all] = await Promise.all([
      count(vnMidnight(now)),
      count(new Date(now - 7 * DAY_MS)),
      count(new Date(now - 30 * DAY_MS)),
      count(new Date(0)),
    ]);
    return { today, week, month, all };
  }
}

@Controller()
export class PresenceController {
  constructor(private readonly presence: PresenceService) {}

  @Post('presence')
  @HttpCode(200)
  beat(@Body() dto: BeatDto, @Req() req: Request) {
    return this.presence.beat(dto.id, clientIp(req), req.headers['user-agent'], dto.fresh === true, dto.tab, dto.leaving === true);
  }

  @Get('admin/visitors')
  totals() {
    return this.presence.totals();
  }

  @Get('admin/online')
  people() {
    return this.presence.people();
  }
}

@Module({ imports: [AuthModule], controllers: [PresenceController], providers: [PresenceService] })
export class PresenceModule {}
