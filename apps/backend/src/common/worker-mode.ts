/**
 * Worker-mode split — Phase 6 WS-E (CATALOGUE M21, Boss Q8: worker split
 * lands with Phase 6/7). Ported from multi-tenant EcoMate
 * common/worker-mode.ts, semantics unchanged.
 *
 * One backend image, two processes:
 *   - `api`    — HTTP + schedulers; queue processors NOT registered.
 *   - `worker` — queue processors only; no HTTP listen, schedulers NOT
 *     registered.
 *   - `all`    — everything (today's behaviour; the DEFAULT, so existing
 *     single-container clients see zero change unless they opt in).
 *
 * The mode gates REGISTRATION, not execution:
 *   - Processor classes are left out of their module's `providers` in `api`
 *     mode, so @nestjs/bullmq never creates a BullMQ Worker for them.
 *   - Scheduler bootstrap hooks (BullMQ job-scheduler registration, poll
 *     loops) early-return in `worker` mode.
 *   - Queue producer registration (BullModule.registerQueue) is NEVER
 *     gated — the API must still enqueue from HTTP handlers.
 *   - The Socket.IO gateway is HTTP-process only by construction
 *     (worker.main.ts creates no HTTP server); cross-process fan-out goes
 *     through the Redis adapter/emitter, never a second gateway.
 *
 * Pure functions over an explicit env record so they are unit-testable
 * without a database. No caching: process.env is re-read on every call, so
 * a test that changes the env and re-requires a module file sees the new
 * mode.
 */

export type WorkerMode = 'all' | 'api' | 'worker';

export const WORKER_MODE_ENV_KEY = 'WORKER_MODE';
export const WORKER_MODE_DEFAULT: WorkerMode = 'all';

const VALID_MODES: ReadonlySet<string> = new Set(['all', 'api', 'worker']);

let warnedInvalid = false;

/**
 * Parse WORKER_MODE. Missing/empty resolves to 'all' (today's behaviour).
 * An unknown value also resolves to 'all' with a one-time warning — a typo
 * must never silently stop processors or schedulers in production.
 */
export function parseWorkerMode(
  env: Record<string, string | undefined> = process.env,
): WorkerMode {
  const raw = env[WORKER_MODE_ENV_KEY];
  if (raw === undefined) return WORKER_MODE_DEFAULT;
  const value = raw.trim().toLowerCase();
  if (value === '') return WORKER_MODE_DEFAULT;
  if (VALID_MODES.has(value)) return value as WorkerMode;
  if (!warnedInvalid) {
    warnedInvalid = true;
    console.warn(
      `[worker-mode] Invalid WORKER_MODE=${JSON.stringify(raw)} — falling back to 'all'. ` +
        `Valid values: all | api | worker.`,
    );
  }
  return WORKER_MODE_DEFAULT;
}

/** Queue processors (@Processor classes) are registered in this mode. */
export function processorsEnabled(
  mode: WorkerMode = parseWorkerMode(),
): boolean {
  return mode !== 'api';
}

/** Schedulers (job-scheduler registration + poll loops) run in this mode. */
export function schedulersEnabled(
  mode: WorkerMode = parseWorkerMode(),
): boolean {
  return mode !== 'worker';
}

/**
 * This process serves HTTP. Entrypoint-level: main.ts listens, worker.main.ts
 * does not — the entrypoints fail fast when the mode contradicts them.
 */
export function httpEnabled(mode: WorkerMode = parseWorkerMode()): boolean {
  return mode !== 'worker';
}
