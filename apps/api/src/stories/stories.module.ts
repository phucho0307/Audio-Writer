import { Module } from '@nestjs/common';
import { StoriesController } from './stories.controller';
import { StoriesService } from './stories.service';
import { StoryCoversController } from './story-covers.controller';
import { StoryCoversService } from './story-covers.service';
import { ShelfCache } from './shelf-cache';

@Module({
  controllers: [StoriesController, StoryCoversController],
  providers: [StoriesService, StoryCoversService, ShelfCache],
  exports: [StoriesService],
})
export class StoriesModule {}
