import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Delete,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { clientIp } from '../auth/auth-failure.limiter';
import { ShelfCache } from './shelf-cache';
import { StoriesService } from './stories.service';
import { DevOnlyGuard } from '../auth/dev-only.guard';
import { PaywallService } from './paywall.service';
import {
  CommitContributionDto,
  CreateStoryDto,
  EditContributionDto,
  ForkBranchDto,
  GrantCreditsDto,
  ReviseDto,
  UpdateStoryDto,
} from './dto';

@Controller()
export class StoriesController {
  constructor(
    private readonly stories: StoriesService,
    private readonly paywall: PaywallService,
    private readonly shelf: ShelfCache,
  ) {}

  /** The public shelf, or your own workspace with ?mine=true. */
  @Get('stories')
  async list(@Res({ passthrough: true }) res: Response, @Query('mine') mine?: string, @Query('page') page?: string) {
    // Without a page: every story at once, which tabs opened before paging still ask for.
    if (mine === 'true') return page ? this.stories.minePage(Number(page)) : this.stories.list(true);
    // Already JSON: sent as it is rather than parsed only to be serialised again.
    res.type('application/json');
    return this.shelf.json();
  }

  /** The front page's slice of the shelf: covers, today's-pick pool, totals. */
  @Get('stories/home')
  async home(@Res({ passthrough: true }) res: Response) {
    res.type('application/json');
    return this.shelf.homeJson();
  }

  @Post('stories')
  create(@Body() dto: CreateStoryDto) {
    return this.stories.create(dto);
  }

  @Get('stories/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.stories.get(id);
  }

  @Patch('stories/:id')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateStoryDto,
  ) {
    return this.stories.update(id, dto);
  }

  @Delete('stories/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.stories.remove(id);
  }

  @Post('stories/:id/view')
  recordView(@Param('id', ParseUUIDPipe) id: string, @Req() req: Request) {
    return this.stories.recordView(id, clientIp(req));
  }

  @Post('stories/:id/unlock')
  unlock(@Param('id', ParseUUIDPipe) id: string) {
    return this.paywall.unlock(id);
  }

  @Get('me/branches')
  myBranches() {
    return this.stories.myBranches();
  }

  @Get('me/wallet')
  wallet() {
    return this.paywall.wallet();
  }

  @Get('me/earnings')
  earnings() {
    return this.paywall.earnings();
  }

  /** Stands in for checkout. Must not survive into production. */
  @Post('me/credits/grant')
  @UseGuards(DevOnlyGuard)
  grantCredits(@Body() dto: GrantCreditsDto) {
    return this.paywall.grantReadCredits(dto.amount ?? 20);
  }

  /** The resolved reading view: inherited contributions plus this branch's own. */
  /** An editable copy of the published version, to revise and then promote. */
  @Post('stories/:id/revise')
  revise(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviseDto) {
    return this.stories.revise(id, dto);
  }

  /** Only a branch nobody reads: not the live one, and not forked from. */
  @Delete('branches/:id')
  deleteBranch(@Param('id', ParseUUIDPipe) id: string) {
    return this.stories.deleteBranch(id);
  }

  /** Back to private. Takes the story private too if this is the live one. */
  @Post('branches/:id/unpublish')
  unpublishBranch(@Param('id', ParseUUIDPipe) id: string) {
    return this.stories.unpublishBranch(id);
  }

  /** Make this branch the one readers land on. */
  @Post('branches/:id/promote')
  promote(@Param('id', ParseUUIDPipe) id: string) {
    return this.stories.promote(id);
  }

  /** Owner-only, and only while nobody has forked from this chapter. */
  @Patch('contributions/:id')
  editChapter(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: EditContributionDto,
  ) {
    return this.stories.editChapter(id, dto);
  }

  /** The last chapter of a branch. Repeat to remove more. */
  @Delete('contributions/:id')
  deleteChapter(@Param('id', ParseUUIDPipe) id: string) {
    return this.stories.deleteChapter(id);
  }

  @Get('branches/:id')
  readBranch(@Param('id', ParseUUIDPipe) id: string, @Query('only') only?: string) {
    // `only=3`: the text of that chapter alone (0-based). `only=none`: no text.
    if (only === undefined) return this.stories.readBranch(id);
    if (only === 'none') return this.stories.readBranch(id, null);
    if (!/^\d{1,5}$/.test(only)) throw new BadRequestException('only must be a chapter number or "none"');
    return this.stories.readBranch(id, Number(only));
  }

  @Post('branches/:id/contributions')
  commit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CommitContributionDto,
  ) {
    return this.stories.commit(id, dto);
  }

  @Post('branches/:id/fork')
  fork(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ForkBranchDto) {
    return this.stories.fork(id, dto);
  }
}
