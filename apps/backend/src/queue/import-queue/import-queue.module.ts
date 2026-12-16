import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ImportQueueService } from './import-queue.service';
import { ImportQueueProcessor } from './import-queue.processor';
import { processorsEnabled } from '../../common/worker-mode';

@Module({
  imports: [BullModule.registerQueue({ name: 'import' })],
  providers: [ImportQueueService, ...(processorsEnabled() ? [ImportQueueProcessor] : [])],
  exports: [ImportQueueService],
})
export class ImportQueueModule {}
