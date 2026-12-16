import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';

/**
 * Append-only StoreSyncLog writer (MT sync/store-sync-logger parity).
 * Log lines are operator-facing: callers must never pass credential
 * values in message/detail — key names and provider ids only.
 */
@Injectable()
export class StoreSyncLogger {
  private readonly logger = new Logger(StoreSyncLogger.name);

  constructor(private readonly prisma: PrismaService) {}

  async log(input: {
    storeId: string;
    runId?: string | null;
    level?: 'debug' | 'info' | 'warn' | 'error';
    scope?: string | null;
    message: string;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await (this.prisma as any).storeSyncLog.create({
        data: {
          storeId: input.storeId,
          runId: input.runId ?? null,
          level: input.level ?? 'info',
          scope: input.scope ?? null,
          message: input.message.slice(0, 2000),
          detail: input.detail ?? undefined,
        },
      });
    } catch (err) {
      // Logging must never fail the sync it describes.
      this.logger.warn(
        `store sync log write failed store=${input.storeId}: ${(err as Error).message}`,
      );
    }
  }
}
