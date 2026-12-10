import { Body, Controller, Get, HttpException, HttpStatus, Injectable, Module, NotFoundException, BadRequestException, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { Role } from '@prisma/client';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import type { Request } from 'express';
import { clientIp } from '../auth/auth-failure.limiter';
import { AuthModule } from '../auth/auth.module';
import { CurrentUserService } from '../auth/current-user.service';
import { cleanComment } from '../comments/comments.service';
import { PrismaService } from '../prisma/prisma.service';
import { RedisService } from '../redis/redis.service';
import { COSTLY_TIER } from '../throttler/tiers';

/** Plenty for a person with a lot to say, useless to a script. */
const PER_DAY = 10;

class FeedbackDto {
  /** STORY: a listener's own confession, sent for Podcast tâm sự. */
  @IsIn(['BUG', 'IDEA', 'OTHER', 'STORY'])
  kind!: string;

  @IsString()
  // A story needs more room than a remark; the service holds remarks to 2000.
  @MaxLength(8000, { message: 'Tối đa 8000 ký tự.' })
  body!: string;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  contact?: string;

  // A path on this site, never a full URL: it becomes a link for the admin.
  @IsOptional()
  @Matches(/^\/(?![\/\\])[^\s]{0,199}$/)
  page?: string;
}

@Injectable()
export class FeedbackService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly currentUser: CurrentUserService,
    private readonly redis: RedisService,
  ) {}

  async send(dto: FeedbackDto, ip: string): Promise<{ ok: true }> {
    const user = await this.currentUser.optional();
    const body = cleanComment(dto.body);
    if (dto.kind !== 'STORY' && body.length > 2000) {
      throw new BadRequestException({ code: 'FEEDBACK_LONG', message: 'Góp ý tối đa 2000 ký tự.' });
    }
    if (body.length < 5) {
      throw new BadRequestException({ code: 'FEEDBACK_EMPTY', message: 'Viết thêm vài chữ để chúng tôi hiểu nhé.' });
    }
    // Both counted: accounts cannot multiply a network's allowance.
    const counts = await Promise.all(
      [`feedback:ip:${ip}`, ...(user ? [`feedback:u:${user.id}`] : [])].map((k) => this.redis.incrementWindow(k, 24 * 3600)),
    ).catch(() => [0]);
    if (counts.some((n) => n > PER_DAY)) {
      throw new HttpException(
        { code: 'FEEDBACK_LIMIT', message: 'Hôm nay bạn đã gửi nhiều góp ý rồi. Mai gửi tiếp nhé, cảm ơn bạn!' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await this.prisma.feedback.create({
      data: {
        userId: user?.id ?? null,
        kind: dto.kind,
        body,
        contact: user ? null : cleanComment(dto.contact ?? '') || null,
        page: dto.page ?? null,
      },
    });
    return { ok: true };
  }

  /** Open ones first, newest first. */
  async list() {
    await this.admin();
    return this.prisma.feedback.findMany({
      orderBy: [{ doneAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }],
      take: 100,
      select: {
        id: true, kind: true, body: true, contact: true, page: true, createdAt: true, doneAt: true,
        user: { select: { handle: true, displayName: true, email: true } },
      },
    });
  }

  async toggle(id: string) {
    await this.admin();
    const row = await this.prisma.feedback.findUnique({ where: { id }, select: { doneAt: true } });
    if (!row) throw new NotFoundException();
    await this.prisma.feedback.update({ where: { id }, data: { doneAt: row.doneAt ? null : new Date() } });
    return { ok: true };
  }

  /** 404, like the rest of the admin pages. */
  private async admin(): Promise<void> {
    if ((await this.currentUser.current()).role !== Role.ADMIN) throw new NotFoundException();
  }
}

@Controller()
export class FeedbackController {
  constructor(private readonly feedback: FeedbackService) {}

  @Post('feedback')
  @Throttle(COSTLY_TIER)
  send(@Body() dto: FeedbackDto, @Req() req: Request) {
    return this.feedback.send(dto, clientIp(req));
  }

  @Get('admin/feedback')
  list() {
    return this.feedback.list();
  }

  @Post('admin/feedback/:id/done')
  toggle(@Param('id', ParseUUIDPipe) id: string) {
    return this.feedback.toggle(id);
  }
}

/** The "Góp ý" page, and the list of it in Quản trị. */
@Module({ imports: [AuthModule], controllers: [FeedbackController], providers: [FeedbackService] })
export class FeedbackModule {}
