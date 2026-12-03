import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createHash, randomBytes } from 'node:crypto';
import type * as jwt from 'jsonwebtoken';
import type { Session, User } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import type { AccessTokenPayload } from './request-context.middleware';

/** Tabs refreshing together arrive within this of each other. */
const TWIN_MS = 60_000;

export interface SessionMeta {
  userAgent?: string;
  ip?: string;
}

type FamilyRef = Pick<Session, 'id' | 'userId' | 'familyId' | 'rotatedFrom'>;

export interface IssuedTokens {
  accessToken: string;
  /** Raw value for the cookie. Only its hash is stored. */
  refreshToken: string;
  expiresIn: number;
}

/**
 * SHA-256, not argon2.
 *
 * A refresh token is 48 bytes of CSPRNG output, not a human-chosen password -
 * there is nothing to brute-force, so a slow salted hash buys no security. It
 * would also make the token unfindable, because a salted digest cannot be
 * looked up by value. This has to be deterministic to be queryable.
 */
function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

@Injectable()
export class TokenService {
  private readonly logger = new Logger(TokenService.name);
  private readonly accessTtl: string;
  private readonly refreshDays: number;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {
    this.accessTtl = this.config.get<string>('JWT_ACCESS_TTL', '15m');
    this.refreshDays = Number(
      this.config.get<string>('JWT_REFRESH_TTL', '30d').replace(/\D/g, '') ||
        30,
    );
  }

  // -------------------------------------------------------------------------

  private signAccess(user: User): string {
    const payload: AccessTokenPayload = { sub: user.id, handle: user.handle };
    return this.jwt.sign(payload, {
      secret: this.config.get<string>('JWT_ACCESS_SECRET'),
      // Typed as a template-literal union ("15m", "7d"); ours comes from env
      // as a plain string, and is validated by accessSeconds() below.
      expiresIn: this.accessTtl as jwt.SignOptions['expiresIn'],
    });
  }

  /** Seconds, for the client to schedule its own refresh against. */
  private accessSeconds(): number {
    const m = /^(\d+)([smhd])$/.exec(this.accessTtl);
    if (!m) return 900;
    const n = Number(m[1]);
    return { s: n, m: n * 60, h: n * 3600, d: n * 86400 }[m[2]] ?? 900;
  }

  // -------------------------------------------------------------------------

  /** First sign-in: a fresh session with no ancestor. */
  async issue(user: User, meta: SessionMeta): Promise<IssuedTokens> {
    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(
      Date.now() + this.refreshDays * 24 * 60 * 60 * 1000,
    );

    await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshHash: hash(refreshToken),
        userAgent: meta.userAgent?.slice(0, 300),
        ip: meta.ip,
        expiresAt,
      },
    });

    return {
      accessToken: this.signAccess(user),
      refreshToken,
      expiresIn: this.accessSeconds(),
    };
  }

  /**
   * Exchange a refresh token for a new pair, and retire the old one.
   *
   * A token that was already exchanged can be presented again for two honest
   * reasons, and both used to sign the person out on every device:
   *
   * - Two tabs refresh at once with the same cookie.
   * - The answer never arrived: the phone locked, the signal dropped, the page
   *   was closed. The browser still holds the old cookie, hours later.
   *
   * Both are let through as long as what it was exchanged for is still unused.
   * Once that has been used, two parties hold the chain, which can only mean a
   * copy exists, and the whole sign-in is ended.
   */
  async rotate(
    rawToken: string,
    meta: SessionMeta,
  ): Promise<{ tokens: IssuedTokens; user: User }> {
    const session = await this.prisma.session.findUnique({
      where: { refreshHash: hash(rawToken) },
      include: { user: true },
    });

    if (!session) {
      throw new UnauthorizedException({
        code: 'INVALID_REFRESH',
        message: 'Phiên đăng nhập không hợp lệ.',
      });
    }

    /** Successors nobody received, retired once this exchange replaces them. */
    let undelivered: string[] = [];

    if (session.revokedAt) {
      const justNow = Date.now() - session.revokedAt.getTime() < TWIN_MS;
      const next = await this.prisma.session.findMany({
        where: { rotatedFrom: session.id },
        select: { id: true, revokedAt: true },
      });
      // Signed out, or ended by a password reset: nothing came after it.
      const ended = next.length === 0;
      const unused = next.filter((s) => !s.revokedAt);
      // Used means exchanged in its turn. One that was only retired as never
      // delivered is not: an answer can be lost more than once.
      const used = ended
        ? 0
        : await this.prisma.session.count({ where: { rotatedFrom: { in: next.map((s) => s.id) } } });

      if (justNow && unused.length > 0) {
        // A second tab. Its twin stays good: either may end up in the cookie.
      } else if (unused.length > 0 && used === 0) {
        undelivered = unused.map((s) => s.id);
      } else if (ended && (await this.wasReplaced(session))) {
        // It was retired as never delivered, yet here it is: someone else
        // presented its parent.
        await this.endAsReused(session);
      } else if (ended && !justNow) {
        throw new UnauthorizedException({
          code: 'REFRESH_ENDED',
          message: 'Phiên đăng nhập đã kết thúc.',
        });
      } else if (justNow) {
        // Raced by a newer exchange, or by signing out. The browser may hold a
        // newer cookie already, so nothing is ended over it.
        throw new UnauthorizedException({
          code: 'REFRESH_STALE',
          message: 'Phiên đăng nhập đã thay đổi. Thử lại.',
        });
      } else {
        await this.endAsReused(session);
      }
    }

    if (session.expiresAt < new Date()) {
      throw new UnauthorizedException({
        code: 'REFRESH_EXPIRED',
        message: 'Phiên đăng nhập đã hết hạn.',
      });
    }

    const refreshToken = randomBytes(48).toString('base64url');
    const expiresAt = new Date(
      Date.now() + this.refreshDays * 24 * 60 * 60 * 1000,
    );

    // Both halves in one transaction: a crash between them would either leave
    // the old token live or the user with no session at all.
    await this.prisma.$transaction([
      this.prisma.session.updateMany({
        // The first exchange sets the time; a repeat must not push it back.
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date() },
      }),
      ...(undelivered.length
        ? [this.prisma.session.updateMany({ where: { id: { in: undelivered } }, data: { revokedAt: new Date() } })]
        : []),
      this.prisma.session.create({
        data: {
          userId: session.userId,
          refreshHash: hash(refreshToken),
          rotatedFrom: session.id,
          familyId: session.familyId ?? session.id,
          userAgent: meta.userAgent?.slice(0, 300),
          ip: meta.ip,
          expiresAt,
        },
      }),
    ]);

    return {
      tokens: {
        accessToken: this.signAccess(session.user),
        refreshToken,
        expiresIn: this.accessSeconds(),
      },
      user: session.user,
    };
  }

  /** Logout. Unknown tokens are ignored - logging out twice is not an error. */
  async revoke(rawToken: string): Promise<void> {
    const session = await this.prisma.session.findUnique({ where: { refreshHash: hash(rawToken) } });
    if (!session) return;
    // The whole sign-in: two tabs may each have been handed a successor.
    const family = session.familyId ?? session.id;
    await this.prisma.session.updateMany({
      where: { userId: session.userId, revokedAt: null, OR: [{ id: session.id }, { familyId: family }, { id: family }] },
      data: { revokedAt: new Date() },
    });
  }

  private async wasReplaced(session: { rotatedFrom: string | null; createdAt: Date }): Promise<boolean> {
    if (!session.rotatedFrom) return false;
    const later = await this.prisma.session.count({
      where: { rotatedFrom: session.rotatedFrom, createdAt: { gt: session.createdAt } },
    });
    return later > 0;
  }

  private async endAsReused(session: FamilyRef): Promise<never> {
    this.logger.warn(`Refresh token reuse for user ${session.userId} - ending that sign-in`);
    await this.revokeFamily(session);
    throw new UnauthorizedException({
      code: 'REFRESH_REUSED',
      message: 'Phiên đăng nhập đã bị thu hồi. Vui lòng đăng nhập lại.',
    });
  }

  /** Ends one sign-in. Rows from before families existed end them all, as before. */
  private async revokeFamily(session: FamilyRef): Promise<void> {
    if (!session.familyId && session.rotatedFrom) return this.revokeAllFor(session.userId);
    const family = session.familyId ?? session.id;
    await this.prisma.session.updateMany({
      where: { userId: session.userId, revokedAt: null, OR: [{ familyId: family }, { id: family }] },
      data: { revokedAt: new Date() },
    });
  }

  async revokeAllFor(userId: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}
