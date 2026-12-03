import { Body, Controller, Get, HttpCode, Injectable, Logger, Module, NotFoundException, Post, Req } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Role } from '@prisma/client';
import { IsUUID } from 'class-validator';
import type { Request } from 'express';
import { clientIp } from '../auth/auth-failure.limiter';
import { AuthModule } from '../auth/auth.module';
import { CurrentUserService } from '../auth/current-user.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';

const ONLINE = 'presence:online';
/**
 * "Online" is the last fifteen minutes, as forums count it. Phones freeze
 * background tabs, so a short window would drop people who still have it open.
 */
const ONLINE_MS = 15 * 60_000;
/** Signed-out browsers one network may add in a day, so nobody can inflate the count. */
const ANON_PER_IP_DAY = 300;
const DAY_MS = 86_400_000;
/** Vietnam is UTC+7 all year. */
const VN_MS = 7 * 3_600_000;
const BOT = /bot|crawl|spider|slurp|preview|headless|lighthouse|facebookexternalhit/i;

export const vnDay = (now: number) => new Date(now + VN_MS).toISOString().slice(0, 10);
export const vnMidnight = (now: number) => new Date(Math.floor((now + VN_MS) / DAY_MS) * DAY_MS - VN_MS);

class BeatDto {
  @IsUUID()
  id!: string;
}

/**
 * Who is here now, and how many people have ever been.
 *
 * An open page sends a heartbeat every minute. Redis keeps the time of each
 * person's last one, and "online" is whoever beat recently. The first beat of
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
  async beat(id: string, ip: string, agent = ''): Promise<{ online: number | null }> {
    try {
      if (!BOT.test(agent)) await this.record(id.toLowerCase(), ip);
      const online = await this.online();
      const user = await this.currentUser.optional();
      // Keep the real count private even when someone calls the API directly.
      return { online: user?.role === Role.ADMIN ? online : null };
    } catch (err) {
      this.logger.warn(`presence: ${(err as Error).message}`);
      return { online: null };
    }
  }

  private async record(id: string, ip: string): Promise<void> {
    const now = Date.now();
    const user = await this.currentUser.optional();
    const who = user ? `u:${user.id}` : `a:${id}`;
    const seen = `presence:day:${vnDay(now)}:${who}`;
    const first = (await this.redis.client.set(seen, '1', 'EX', 2 * 86_400, 'NX')) === 'OK';

    if (first && !user) {
      const n = await this.redis.incrementWindow(`presence:ip:${vnDay(now)}:${ip}`, 2 * 86_400);
      if (n > ANON_PER_IP_DAY) {
        await this.redis.client.del(seen);
        return;
      }
    }

    await this.redis.client.zadd(ONLINE, now, who);
    // Signing in must not leave the same person online twice.
    if (user) await this.redis.client.zrem(ONLINE, `a:${id}`);

    try {
      const at = new Date(now);
      if (first) {
        await this.prisma.visitor.upsert({
          where: { kind_id: { kind: user ? 'USER' : 'ANON', id: user?.id ?? id } },
          create: { kind: user ? 'USER' : 'ANON', id: user?.id ?? id, firstSeen: at, lastSeen: at },
          update: { lastSeen: at },
        });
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

  private async online(): Promise<number> {
    await this.redis.client.zremrangebyscore(ONLINE, 0, Date.now() - ONLINE_MS);
    return this.redis.client.zcard(ONLINE);
  }

  /** The owner's table. The admin role and the owner's own address, both; 404 to anyone else. */
  async totals() {
    const me = await this.currentUser.current();
    if (me.role !== Role.ADMIN || !this.adminEmail || me.email.toLowerCase() !== this.adminEmail) {
      throw new NotFoundException();
    }
    const now = Date.now();
    const count = async (since: Date) => {
      const [r] = await this.prisma.$queryRaw<{ guests: number; members: number }[]>`
        SELECT COUNT(*) FILTER (WHERE v.kind = 'ANON' AND NOT v.claimed)::int AS guests,
               COUNT(*) FILTER (WHERE v.kind = 'USER' AND u.id IS NOT NULL)::int AS members
        FROM visitors v
        LEFT JOIN users u ON v.kind = 'USER' AND u.id = v.id
          AND u.role::text <> 'ADMIN' AND u.email NOT LIKE '%.local'
        WHERE v."lastSeen" >= ${since}`;
      return { ...r, total: r.guests + r.members };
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
    return this.presence.beat(dto.id, clientIp(req), req.headers['user-agent']);
  }

  @Get('admin/visitors')
  totals() {
    return this.presence.totals();
  }
}

@Module({ imports: [AuthModule], controllers: [PresenceController], providers: [PresenceService] })
export class PresenceModule {}
