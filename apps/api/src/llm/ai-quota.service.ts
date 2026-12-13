import { ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { User } from '@prisma/client';
import { RedisService } from '../redis/redis.service';
import { emailUnverified, requiresVerifiedEmail } from '../auth/verified';

export interface QuotaStatus {
  /** Turns included every day. */
  dailyLimit: number;
  usedToday: number;
  freeRemaining: number;
  /** What the user can actually spend right now. */
  totalRemaining: number;
  /** True when the user supplied their own key and is not metered at all. */
  unlimited: boolean;
  resetsAt: string;
}

/** Which turn a consume() took, so a failed request can give it back. */
export type Spend = { key: string } | null;

/**
 * Meters AI turns.
 *
 * The cap is a product decision before it is a cost one: unlimited generation
 * turns a writing tool into a slot machine, and the stories that come out of it
 * are nobody's. Three a day is enough to get unstuck and not enough to write
 * the book for you.
 *
 * Writing without AI is never metered.
 */
@Injectable()
export class AiQuotaService {
  private readonly dailyLimit: number;
  private readonly timeZone: string;

  private readonly needVerified: boolean;

  constructor(
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {
    this.dailyLimit = Number(this.config.get('AI_FREE_DAILY', 3));
    this.needVerified = requiresVerifiedEmail(this.config);
    // The audience is Vietnamese, so the day should roll over at their
    // midnight, not UTC's.
    this.timeZone = this.config.get('AI_QUOTA_TZ', 'Asia/Ho_Chi_Minh');
  }

  private dayKey(userId: string): string {
    const date = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    return `ai:quota:${userId}:${date}`;
  }

  private nextReset(): Date {
    const now = new Date();
    const local = new Date(
      now.toLocaleString('en-US', { timeZone: this.timeZone }),
    );
    const midnight = new Date(local);
    midnight.setHours(24, 0, 0, 0);
    return new Date(now.getTime() + (midnight.getTime() - local.getTime()));
  }

  async status(user: User): Promise<QuotaStatus> {
    const resetsAt = this.nextReset().toISOString();
    const { dailyLimit } = this;

    // A user spending their own API key costs us nothing, so metering them
    // would be arbitrary. This is the pressure valve for heavy writers.
    if (user.byokKeyCipher) {
      return {
        dailyLimit,
        usedToday: 0,
        freeRemaining: dailyLimit,
        totalRemaining: Number.POSITIVE_INFINITY,
        unlimited: true,
        resetsAt,
      };
    }

    const raw = await this.redis.client.get(this.dayKey(user.id));
    const usedToday = Number(raw ?? 0);
    const freeRemaining = Math.max(0, dailyLimit - usedToday);

    return {
      dailyLimit,
      usedToday,
      freeRemaining,
      totalRemaining: freeRemaining,
      unlimited: false,
      resetsAt,
    };
  }

  /**
   * Spends one turn, or refuses. Called before generation starts - a refusal
   * has to arrive before any tokens stream, or the client has already been
   * given a 200 and cannot be shown why.
   */
  async consume(user: User): Promise<QuotaStatus & { spent: Spend }> {
    // Before anything is counted: an account whose email nobody has proven
    // gets no free turns, or accounts would be a way to mint them.
    if (this.needVerified && !user.emailVerifiedAt) throw emailUnverified();
    const status = await this.status(user);
    if (status.unlimited) return { ...status, spent: null };

    if (status.freeRemaining > 0) {
      const key = this.dayKey(user.id);
      // 48h covers the longest possible day plus timezone slack; the key is
      // date-stamped, so an over-long TTL can never leak into tomorrow.
      await this.redis.incrementWindow(key, 60 * 60 * 48);
      return { ...(await this.status(user)), spent: { key } };
    }

    throw new ForbiddenException({
      code: 'AI_QUOTA_EXCEEDED',
      message: `Bạn đã dùng hết ${status.dailyLimit} lượt AI hôm nay.`,
      hint: 'Tự viết tiếp, lượt mới có lúc nửa đêm.',
      dailyLimit: status.dailyLimit,
      resetsAt: status.resetsAt,
    });
  }

  /**
   * Gives back a turn the AI never delivered on - the provider was down or
   * out of quota. The reader should not pay for our outage.
   */
  async refund(spent: Spend): Promise<void> {
    if (!spent) return;
    const left = await this.redis.client.decr(spent.key);
    if (left < 0) await this.redis.client.set(spent.key, 0, 'KEEPTTL');
  }
}
