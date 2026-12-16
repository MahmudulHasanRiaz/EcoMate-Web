import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { EmailQueueService } from './email-queue.service';
import { EmailQueueProcessor } from './email-queue.processor';
import { PrismaModule } from '../../prisma/prisma.module';
import { processorsEnabled } from '../../common/worker-mode';

@Module({
  imports: [BullModule.registerQueue({ name: 'email' }), PrismaModule],
  providers: [EmailQueueService, ...(processorsEnabled() ? [EmailQueueProcessor] : [])],
  exports: [EmailQueueService],
})
export class EmailQueueModule {}
