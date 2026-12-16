import { Controller, Get, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Public } from '../common/decorators/public.decorator';
import { RateLimitPolicy } from '../common/rate-limit/rate-limit-policy.decorator';
import { QueueHealthService } from './queue-health.service';
import { parseWorkerMode } from '../common/worker-mode';

@RateLimitPolicy('health')
@Controller('health')
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(
    private readonly prisma: PrismaService,
    // Optional so existing unit constructions (new HealthController(prisma))
    // and partial test modules keep working; HealthModule provides it.
    @Optional() private readonly queueHealth?: QueueHealthService,
  ) {}

  @Public()
  @Get()
  async check() {
    const dbOk = await this.prisma
      .$queryRawUnsafe('SELECT 1')
      .then(() => true)
      .catch((err) => {
        this.logger.error(`Health check DB ping failed: ${err.message}`);
        return false;
      });
    // Queue health is reported, never fatal to this endpoint: compose
    // healthchecks gate redeploys on /api/health, and a Redis blip must
    // not mark an otherwise-serving API unhealthy (Phase 6 WS-E).
    const queues = this.queueHealth
      ? await this.queueHealth.check().catch(() => ({
          ok: false,
          queues: [],
        }))
      : undefined;
    return {
      status: dbOk ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      uptime: process.uptime(),
      workerMode: parseWorkerMode(),
      checks: {
        database: dbOk ? 'ok' : 'failed',
        memory: `${Math.round(process.memoryUsage().heapUsed / 1024 / 1024)}MB`,
        ...(queues
          ? {
              queues: queues.ok ? 'ok' : 'failed',
              queueDetails: queues.queues,
            }
          : {}),
      },
    };
  }
}
