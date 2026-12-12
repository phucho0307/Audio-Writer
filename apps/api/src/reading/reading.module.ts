import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ActivityService } from './activity.service';
import { FollowsService } from './follows.service';
import { ProgressService } from './progress.service';
import { ReadingController } from './reading.controller';

/** What a reader carries between visits: where they stopped, what they follow, and what happened on their stories. */
@Module({
  imports: [AuthModule],
  controllers: [ReadingController],
  providers: [ProgressService, FollowsService, ActivityService],
})
export class ReadingModule {}
