// Patch BigInt serialization (Prisma aggregation returns BigInt) —
// same patch as main.ts; queue processors share the same services.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(BigInt.prototype as any).toJSON = function () {
  return Number(this);
};

/**
 * Queue-worker entrypoint — Phase 6 WS-E (CATALOGUE M21, Boss Q8).
 * Ported from multi-tenant EcoMate worker.main.ts, adapted to ST env
 * contract (JWT_SECRET + JWT_REFRESH_SECRET both required in production,
 * same as ST main.ts; no MT prod-env/assertProdEnv in ST).
 *
 * Same AppModule as the HTTP API, but as an application context: no HTTP
 * server is ever created, so nothing can bind a port and no Socket.IO
 * gateway accepts connections here. What runs is decided by WORKER_MODE
 * (see common/worker-mode.ts):
 *   - WORKER_MODE=worker (the compose `worker` service): queue processors
 *     only; schedulers are NOT registered.
 *   - WORKER_MODE=all (default): processors + schedulers, still no HTTP.
 *   - WORKER_MODE=api: refused — api mode requires the HTTP entrypoint
 *     (main.ts); starting it here would silently drop the API.
 *
 * Deliberately NOT startup.sh: the worker must never run migrations,
 * role provisioning, or seeds — the `backend` service owns those, and two
 * processes running `prisma migrate deploy` concurrently would fight over
 * the migration lock. The worker only needs the runtime env (DB/Redis/
 * secrets) that compose gives both services.
 *
 * Run: `node dist/src/worker.main` (or `npm run start:worker`).
 * INTEGRATOR: confirm dist layout — ST start:prod is `node dist/src/main`,
 * so worker is `node dist/src/worker.main`. The obfuscator stage copies
 * whole dist/, so worker.main.js is packaged automatically; verify it
 * exists in the built image before enabling the compose profile.
 */
import { NestFactory } from '@nestjs/core';
import { Logger as PinoLoggerService } from 'nestjs-pino';
import { AppModule } from './app.module';
import { join } from 'path';
import { initSentry } from './observability/sentry';
import { parseWorkerMode } from './common/worker-mode';

async function bootstrap() {
  // Load .env — try project root, backend root, then cwd (same as main.ts).
  const { config } = await import('dotenv');
  config({ path: join(__dirname, '..', '..', '..', '..', '.env') }); // monorepo root
  config({ path: join(__dirname, '..', '..', '.env') }); // apps/backend/
  config(); // cwd fallback

  // Sentry is config-gated: inert without a real SENTRY_DSN (same as main.ts).
  // NOTE: ST initSentry() takes no serverName argument (MT does) — do not
  // pass one unless WS-A/observability adds it.
  initSentry();

  if (!process.env['JWT_SECRET'] || !process.env['JWT_REFRESH_SECRET']) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error(
        'JWT_SECRET and JWT_REFRESH_SECRET are required in production. Set them via environment variables.',
      );
    }
    console.warn(
      '[bootstrap] JWT_SECRET/JWT_REFRESH_SECRET not set — using dev defaults',
    );
    process.env['JWT_SECRET'] =
      process.env['JWT_SECRET'] ||
      'eco-mate-jwt-secret-change-in-production-2026';
    process.env['JWT_REFRESH_SECRET'] =
      process.env['JWT_REFRESH_SECRET'] ||
      'eco-mate-refresh-secret-change-in-production-2026';
  }

  const workerMode = parseWorkerMode();
  if (workerMode === 'api') {
    throw new Error(
      'WORKER_MODE=api must be started via main.ts (node dist/src/main) — ' +
        'worker.main.ts never serves HTTP.',
    );
  }

  const app = await NestFactory.createApplicationContext(AppModule);
  app.useLogger(app.get(PinoLoggerService));
  app.enableShutdownHooks();

  console.log(
    `[worker] WORKER_MODE=${workerMode} — queue processors active, ` +
      `schedulers ${workerMode === 'worker' ? 'disabled' : 'enabled'}, ` +
      `no HTTP server (application context only)`,
  );
}
// A failed bootstrap (including the mode-mismatch refusal above) must exit
// NON-ZERO, or a swapped entrypoint / DB-down boot looks like a clean exit
// to Docker. Handle it here instead of the log-only handler below.
bootstrap().catch((err) => {
  console.error(
    '[FATAL] Bootstrap failed:',
    err instanceof Error ? err.message : err,
  );
  process.exit(1);
});

// Global error handlers to prevent process crash on unhandled rejections
// (mirrors main.ts / MT worker.main.ts).
process.on('unhandledRejection', (reason) => {
  console.error(
    '[FATAL] Unhandled Rejection:',
    reason instanceof Error ? reason.message : reason,
  );
});
process.on('uncaughtException', (error) => {
  console.error('[FATAL] Uncaught Exception:', error.message);
});
