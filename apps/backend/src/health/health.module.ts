import { Module } from '@nestjs/common';
import { DiscoveryModule } from '@nestjs/core';
import { HealthController } from './health.controller';
import { QueueHealthService } from './queue-health.service';

@Module({
  imports: [DiscoveryModule],
  controllers: [HealthController],
  providers: [QueueHealthService],
})
export class HealthModule {}
