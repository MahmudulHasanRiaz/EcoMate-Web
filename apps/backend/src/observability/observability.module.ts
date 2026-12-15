import { Module } from '@nestjs/common';
import { LoggerModule } from 'nestjs-pino';
import { buildPinoHttpOptions } from './logging.config';

/**
 * Phase 0 observability (Q7): structured pino logging only.
 * Sentry is initialised from main.ts (config-gated, inert without a DSN).
 * No Prometheus / Bull Board in the single-tenant product.
 */
@Module({
  imports: [LoggerModule.forRoot({ pinoHttp: buildPinoHttpOptions() })],
})
export class ObservabilityModule {}
