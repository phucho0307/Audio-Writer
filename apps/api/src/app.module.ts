import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { RedisModule } from './redis/redis.module';
import { MailModule } from './mail/mail.module';
import { AwThrottlerModule } from './throttler/throttler.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { StoriesModule } from './stories/stories.module';
import { LlmModule } from './llm/llm.module';
import { EventsModule } from './events/events.module';
import { StorageModule } from './storage/storage.module';
import { DiscoveryModule } from './discovery/discovery.module';
import { ReadingModule } from './reading/reading.module';
import { CommentsModule } from './comments/comments.module';
import { CollabModule } from './collab/collab.module';
import { TtsModule } from './tts/tts.module';
import { UsersModule } from './users/users.module';
import { RatingsModule } from './ratings/ratings.module';
import { AdminModule } from './admin/admin.module';
import { FeedbackModule } from './feedback/feedback.module';
import { PresenceModule } from './presence/presence.module';
import { PremiumModule } from './premium/premium.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      // Secrets live at the repo root so the API and the Python workers read
      // the same file.
      envFilePath: ['../../.env'],
    }),
    PrismaModule,
    RedisModule,
    MailModule,
    AwThrottlerModule,
    AuthModule,
    HealthModule,
    StoriesModule,
    UsersModule,
    RatingsModule,
    AdminModule,
    PremiumModule,
    LlmModule,
    EventsModule,
    StorageModule,
    TtsModule,
    CollabModule,
    DiscoveryModule,
    ReadingModule,
    CommentsModule,
    FeedbackModule,
    PresenceModule,
  ],
})
export class AppModule {}
