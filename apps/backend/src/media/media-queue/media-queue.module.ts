import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { PrismaModule } from '../../prisma/prisma.module';
import { StorageService } from '../../storage/storage.service';
import { MediaQueueService } from './media-queue.service';
import { MediaQueueProcessor } from './media-queue.processor';
import { processorsEnabled } from '../../common/worker-mode';

@Module({
  imports: [BullModule.registerQueue({ name: 'media' }), PrismaModule],
  providers: [MediaQueueService, ...(processorsEnabled() ? [MediaQueueProcessor] : []), StorageService],
  exports: [MediaQueueService],
})
export class MediaQueueModule {}
