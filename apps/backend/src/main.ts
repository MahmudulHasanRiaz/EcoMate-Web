// Patch BigInt serialization for JSON responses (Prisma aggregation returns BigInt)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
(BigInt.prototype as any).toJSON = function () {
  return Number(this);
};

import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { join } from 'path';
import {
  NestFastifyApplication,
  FastifyAdapter,
} from '@nestjs/platform-fastify';
import helmet from '@fastify/helmet';
import compress from '@fastify/compress';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { auth, getAuth } from './better-auth/auth.config';
import { baPrisma } from './better-auth/prisma';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import {
  classifyGatedBaPath,
  featureLicensed,
  isPasswordSignInPath,
  loadLoginMethods,
} from './better-auth/login-methods';
import {
  baLockoutStore,
  isLockedOut,
  recordFailedLogin,
  recordSuccessfulLogin,
} from './better-auth/password-compat';
import {
  ADMIN_SURFACE_HEADER,
  checkAdminSurfaceGate,
  defaultAdminGateDeps,
} from './better-auth/admin-role-gate';
import { CacheService } from './cache/cache.service';
import { PrismaService } from './prisma/prisma.service';
import { randomUUID } from 'crypto';
import { Logger as PinoLoggerService } from 'nestjs-pino';
import { initSentry } from './observability/sentry';
import { parseWorkerMode } from './common/worker-mode';
import { InboxRedisIoAdapter } from './inbox/inbox-redis-io.adapter';

// BA brute-force attempt log (F5): key `${ip}:${endpoint}` → attempt
// timestamps (60s window); lockouts key → locked-until ms.
const baAttemptLog = new Map<string, number[]>();
const baLockouts = new Map<string, number>();

async function bootstrap() {
  // Load .env — try project root, backend root, then cwd
  const { config } = await import('dotenv');
  config({ path: join(__dirname, '..', '..', '..', '..', '.env') }); // monorepo root
  config({ path: join(__dirname, '..', '..', '.env') }); // apps/backend/
  config(); // cwd fallback

  // Sentry is config-gated: inert without a real SENTRY_DSN, never blocks boot.
  initSentry();

  // Worker split (Phase 6): main.ts always serves HTTP.
  const workerMode = parseWorkerMode();
  if (workerMode === 'worker') {
    throw new Error(
      'WORKER_MODE=worker must be started via worker.main.ts (node dist/src/worker.main) — main.ts serves HTTP.',
    );
  }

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

  const app = await NestFactory.create<NestFastifyApplication>(
    AppModule,
    new FastifyAdapter({
      trustProxy: true,
      // Landing custom-code caps sum to ~912 KB of stored code
      // (html/css/js/sections); JSON escaping can push a max-size
      // save past Fastify's 1 MiB default and 413 before the
      // validator's named 400. 2 MiB keeps the validator in charge.
      bodyLimit: 2 * 1024 * 1024,
    }),
    { bufferLogs: true },
  );
  // Structured pino logging for all Nest Logger call sites.
  app.useLogger(app.get(PinoLoggerService));
  app.enableShutdownHooks();
  const cacheService = app.get(CacheService);
  const prismaService = app.get(PrismaService);
  let durableMaintenanceMemo: {
    expiresAt: number;
    value?: { mode: 'full_backup' | 'restore' };
  } = { expiresAt: 0 };
  const activeWriteMarkers = new Map<string, string>();
  const clearActiveWriteMarker = async (requestId: string) => {
    const marker = activeWriteMarkers.get(requestId);
    if (!marker) return;
    activeWriteMarkers.delete(requestId);
    await cacheService.delete(marker);
  };

  await app.register(helmet, {
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: [
          "'self'",
          'data:',
          'blob:',
          'https://*.r2.dev',
          'https://images.unsplash.com',
        ],
        connectSrc: [
          "'self'",
          'https://*.r2.dev',
          ...(process.env['CSP_CONNECT_SRC']
            ? [process.env['CSP_CONNECT_SRC']]
            : []),
        ],
        fontSrc: ["'self'", 'data:'],
        objectSrc: ["'none'"],
        frameSrc: ["'none'"],
      },
    },
  });

  await app.register(compress);

  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequest', async (request, reply) => {
      let pathname = request.url.split('?', 1)[0];
      try {
        pathname = decodeURIComponent(pathname);
      } catch {
        return reply.code(400).send({ message: 'Malformed request path' });
      }
      // Legacy local backups were written beneath uploads before private
      // backup storage existed. Never expose them through the public static
      // media route; authenticated backup streaming remains available.
      if (
        pathname === '/uploads/backups' ||
        pathname.startsWith('/uploads/backups/')
      ) {
        return reply.code(404).send({ message: 'Not found' });
      }

      const isHealthRead =
        (request.method === 'GET' || request.method === 'HEAD') &&
        pathname.startsWith('/api/health');
      const isTrackedWrite =
        !['GET', 'HEAD', 'OPTIONS'].includes(request.method) &&
        (pathname.startsWith('/api/') || pathname.startsWith('/uploads/'));
      if (isTrackedWrite) {
        const marker =
          `system:backup-active-write:${process.pid}:` +
          `${request.id}:${randomUUID()}`;
        activeWriteMarkers.set(String(request.id), marker);
        await cacheService.set(
          marker,
          { startedAt: new Date().toISOString() },
          24 * 60 * 60 * 1000,
        );
      }
      let maintenance = await cacheService.get<{
        mode?: 'full_backup' | 'restore';
      }>('system:backup-maintenance');
      if (
        !maintenance &&
        !isHealthRead &&
        (pathname.startsWith('/api/') || pathname.startsWith('/uploads/'))
      ) {
        const requestIsRead =
          request.method === 'GET' || request.method === 'HEAD';
        if (!requestIsRead || durableMaintenanceMemo.expiresAt <= Date.now()) {
          try {
            const tableRows = await prismaService.rawQuery<{ exists: boolean }>(
              `SELECT to_regclass('ecomate_control.backup_restore_operation') IS NOT NULL AS "exists"`,
            );
            let durableRestoring = false;
            if (tableRows[0]?.exists === true) {
              const restoreRows = await prismaService.rawQuery<{ active: boolean }>(
                `SELECT EXISTS (
                  SELECT 1
                  FROM "ecomate_control"."backup_restore_operation"
                  WHERE "phase" IN ('preparing','database_committed','failed_after_commit')
                ) AS "active"`,
              );
              durableRestoring = restoreRows[0]?.active === true;
            }
            const sessionRows = await prismaService.rawQuery<{ active: boolean }>(
              `SELECT EXISTS (
                SELECT 1
                FROM pg_stat_activity
                WHERE datname = current_database()
                  AND application_name = 'ecomate-backup-restore'
              ) AS "active"`,
            );
            const restoreActive = sessionRows[0]?.active === true || durableRestoring;
            const durableOwner = restoreActive
              ? { status: 'restoring' }
              : await prismaService.backupJob.findFirst({
                  where: { status: 'restoring' },
                  select: { status: true },
                });
            durableMaintenanceMemo = {
              expiresAt: Date.now() + 1000,
              value: durableOwner
                ? {
                    mode: 'restore',
                  }
                : undefined,
            };
          } catch {
            // During psql DDL phases the catalog itself can be momentarily
            // unavailable. Fail closed for API/media traffic, but health checks
            // were excluded above so the container is not restarted mid-restore.
            durableMaintenanceMemo = {
              expiresAt: Date.now() + 1000,
              value: { mode: 'restore' },
            };
          }
        }
        maintenance = durableMaintenanceMemo.value;
      }
      if (maintenance?.mode && request.method !== 'OPTIONS') {
        const isRead = request.method === 'GET' || request.method === 'HEAD';
        const isBackupRead = isRead && pathname.startsWith('/api/admin/backup');
        const apiOrMediaRequest =
          pathname.startsWith('/api/') || pathname.startsWith('/uploads/');
        const shouldBlock =
          apiOrMediaRequest &&
          !isBackupRead &&
          !isHealthRead &&
          maintenance.mode === 'restore';

        if (shouldBlock) {
          reply.header('Retry-After', '30');
          return reply.code(503).send({
            statusCode: 503,
            message:
              'Restore in progress; retry shortly',
          });
        }
      }
      if (
        pathname.startsWith('/uploads/') &&
        (request.method === 'POST' || request.method === 'PUT')
      ) {
        const contentType = request.headers['content-type'];
        if (contentType && !contentType.startsWith('image/')) {
          console.warn(
            `Non-image upload attempt: ${request.method} ${request.url} (${contentType})`,
          );
        }
      }
    });

  await app.register(fastifyStatic, {
    root: join(process.cwd(), 'uploads'),
    prefix: '/uploads/',
    // Local restore can atomically replace bytes at the same media URL. Do not
    // instruct browsers/CDNs to pin that path for a year. This 1h TTL is for
    // ORIGINALS — derivatives get the long immutable TTL in setHeaders below.
    maxAge: 60 * 60 * 1000,
    immutable: false,
    // SECURITY (2026-10-25, F15): /uploads/ serves user-controlled files
    // (incl. stored HTML/SVG) from the API origin. Sandbox + nosniff mean
    // a stored HTML file can never run scripts or be sniffed into an
    // executable type in a visitor's browser, even if one slips past the
    // MIME-only extension rule.
    setHeaders: (res, filePath) => {
      res.header('Content-Security-Policy', 'sandbox');
      res.header('X-Content-Type-Options', 'nosniff');
      // Speed Plan P4: derivatives are generated bytes keyed by media id
      // (`uploads/derivatives/<mediaId>/<size>.webp|jpg`) — a media change
      // produces a new media id / URL, so a derivative URL's bytes never
      // change in place. They can safely be pinned for a year, immutable.
      // (@fastify/static invokes setHeaders after its own Cache-Control is
      // applied, so this overrides the 1h default for this subtree only.)
      // Originals keep the 1h TTL above: the restore concern in the comment
      // on maxAge applies to them, because a restore can replace an
      // original's bytes at the same URL.
      const normalized = String(filePath).replace(/\\/g, '/');
      if (normalized.includes('/derivatives/')) {
        res.header('Cache-Control', 'public, max-age=31536000, immutable');
      }
    },
  });
  await app.register(fastifyStatic, {
    // The on-disk layout is public/assets/<...> and the public URL space is
    // /assets/<...> — the root must be the assets folder itself. Pointing it
    // at public/ instead shifted every URL to /assets/assets/<...> and made
    // /assets/logos/* 404 (the bundled gateway/courier logos never loaded).
    root: join(process.cwd(), 'public', 'assets'),
    prefix: '/assets/',
    maxAge: 365 * 24 * 60 * 60 * 1000,
    immutable: true,
    decorateReply: false,
  });
  await app.register(cookie);
  await app.register(multipart, {
    limits: {
      fileSize: 50 * 1024 * 1024, // 50MB
    },
  });

  app.enableCors({
    origin: process.env['CORS_ORIGIN']
      ? process.env['CORS_ORIGIN'].split(',').map((o) => o.trim())
      : [
          'http://localhost:5173',
          'http://localhost:3000',
          'https://mac.riaz.com.bd',
        ],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'x-correlation-id'],
    maxAge: 86400,
  });

  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onResponse', async (request, reply) => {
      await clearActiveWriteMarker(String(request.id));
      const duration = reply.elapsedTime.toFixed(0);
      const requestPath = request.url.split(/[?#]/, 1)[0];
      console.log(
        `${request.method} ${requestPath} ${reply.statusCode} ${duration}ms`,
      );
    });
  app
    .getHttpAdapter()
    .getInstance()
    .addHook('onRequestAbort', async (request) => {
      await clearActiveWriteMarker(String(request.id));
    });

  app.useGlobalFilters(new GlobalExceptionFilter());
  app.setGlobalPrefix('api', { exclude: ['/'] });

  const fastifyInstance = app.getHttpAdapter().getInstance();

  // BA: intercept via onRequest hook with hijack
  const corsOrigins = process.env['CORS_ORIGIN']
    ? process.env['CORS_ORIGIN'].split(',').map((o) => o.trim())
    : [
        'http://localhost:5173',
        'http://localhost:3000',
        'https://mac.riaz.com.bd',
      ];
  fastifyInstance.addHook('onRequest', async (request, reply) => {
    if (!request.url.startsWith('/api/better-auth/')) return;
    // SECURITY (2026-10-25, F5): per-IP brute-force limiter for the
    // credential endpoints, applied BEFORE the hijack (the hijacked BA
    // handler runs outside Nest guards/rate-limiters). 10 attempts per
    // IP per endpoint per minute, then 429 for 15 minutes. In-memory
    // (single-instance API); a lockout here never blocks legitimate
    // traffic from other IPs. Email-keyed limiting is intentionally NOT
    // done here — it would require consuming the request body before
    // the hijacked handler reads it.
    let baAttemptKey: string | null = null;
    if (
      request.method === 'POST' &&
      (request.url.startsWith('/api/better-auth/sign-in/email') ||
        request.url.startsWith('/api/better-auth/sign-up/email') ||
        // Phase 3 OTP/2FA credential endpoints get the same per-IP
        // brute-force budget as password sign-in.
        request.url.startsWith('/api/better-auth/email-otp/') ||
        request.url.startsWith('/api/better-auth/phone-number/') ||
        request.url.startsWith('/api/better-auth/two-factor/'))
    ) {
      // Fastify runs with trustProxy: true, so request.ip already follows
      // the edge's X-Forwarded-For. (Residual: if the edge does not strip
      // client-sent XFF, this key is spoofable — same caveat as the rest
      // of the app's IP handling; the edge must overwrite XFF.)
      const ip = request.ip || 'unknown';
      const key = `${ip}:${request.url.split('?')[0]}`;
      baAttemptKey = key;
      const now = Date.now();
      const attempts = (baAttemptLog.get(key) || []).filter(
        (t) => now - t < 60_000,
      );
      attempts.push(now);
      baAttemptLog.set(key, attempts);
      const lockedUntil = baLockouts.get(key);
      if (lockedUntil && now < lockedUntil) {
        reply.code(429).send({
          message: `Too many sign-in attempts from this network. Try again in about ${Math.max(1, Math.ceil((lockedUntil - now) / 60000))} minute(s).`,
          code: 'TOO_MANY_ATTEMPTS',
          retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000),
        });
        return;
      }
      if (attempts.length > 10) {
        baLockouts.set(key, now + 15 * 60_000);
        reply.code(429).send({
          message: 'Too many sign-in attempts from this network. Try again in about 15 minutes.',
          code: 'TOO_MANY_ATTEMPTS',
          retryAfterSeconds: 15 * 60,
        });
        return;
      }
    }
    try {
      reply.hijack();
      const rawBody = await new Promise<string>((resolve) => {
        if (['GET', 'HEAD', 'DELETE'].includes(request.method))
          return resolve('');
        const chunks: Buffer[] = [];
        const raw = request.raw;
        raw.on('data', (chunk: Buffer) => chunks.push(chunk));
        raw.on('end', () => resolve(Buffer.concat(chunks).toString()));
        raw.on('error', () => resolve(''));
        const timer = setTimeout(
          () => resolve(Buffer.concat(chunks).toString()),
          1000,
        );
        raw.on('end', () => clearTimeout(timer));
      });
      const url = new URL(request.url, `http://${request.headers.host}`);
      const headers = new Headers();
      for (const [key, value] of Object.entries(request.headers)) {
        if (typeof value === 'string') headers.set(key, value);
        else if (Array.isArray(value)) headers.set(key, value.join(', '));
      }

      const req = new Request(url.toString(), {
        method: request.method,
        headers,
        body: rawBody || undefined,
      });
      const res = reply.raw;
      // Phase 3 gates. The hijacked BA handler runs outside Nest
      // guards, so licence + login-method settings, the D5 lockout
      // counter, and the D2 admin customer gate are enforced here —
      // the one place every BA request passes through.
      const gatedPath = classifyGatedBaPath(url.pathname);
      if (gatedPath) {
        const [loginMethods, featureFlags] = await Promise.all([
          loadLoginMethods(),
          Promise.resolve(
            app.get(FeatureFlagsService, { strict: false }),
          ).catch(() => null),
        ]);
        const methodEnabled = loginMethods.effective[gatedPath.method];
        const licensed = featureFlags
          ? featureLicensed(
              (key) => featureFlags.canUse(key),
              gatedPath.feature,
            )
          : process.env.SKIP_LICENSE_CHECK === 'true';
        if (!methodEnabled || !licensed) {
          // Disabled/unlicensed method: rejected before BA sees it,
          // even though the plugin may be registered for other paths.
          res.statusCode = 403;
          res.setHeader('content-type', 'application/json');
          res.end(
            JSON.stringify({
              message: 'This sign-in method is not available.',
              code: 'LOGIN_METHOD_UNAVAILABLE',
            }),
          );
          return;
        }
      }

      // D5 lockout pre-check for password sign-in: a locked account is
      // refused before password verification, on the shared legacy
      // counter fields.
      let signInIdentifier: { email?: string; phoneNumber?: string } | null =
        null;
      if (request.method === 'POST' && isPasswordSignInPath(url.pathname)) {
        try {
          const parsed = JSON.parse(rawBody || '{}');
          signInIdentifier = {
            email: typeof parsed.email === 'string' ? parsed.email : undefined,
            phoneNumber:
              typeof parsed.phoneNumber === 'string'
                ? parsed.phoneNumber
                : undefined,
          };
          const store = baLockoutStore();
          const profile = signInIdentifier.email
            ? await store.findByEmail(signInIdentifier.email)
            : signInIdentifier.phoneNumber && store.findByPhone
              ? await store.findByPhone(signInIdentifier.phoneNumber)
              : null;
          if (isLockedOut(profile)) {
            res.statusCode = 429;
            res.setHeader('content-type', 'application/json');
            res.end(
              JSON.stringify({
                message:
                  'Account is temporarily locked due to too many failed login attempts. Please try again later.',
                code: 'ACCOUNT_LOCKED',
                retryAfterSeconds: profile?.lockoutUntil
                  ? Math.max(
                      1,
                      Math.ceil(
                        (profile.lockoutUntil.getTime() - Date.now()) / 1000,
                      ),
                    )
                  : undefined,
              }),
            );
            return;
          }
        } catch {
          signInIdentifier = null; // malformed body: BA validates it
        }
      }

      // OAuth sign-in runs through the DYNAMIC Better Auth instance
      // (getAuth): it re-reads the Admin Settings OAuth rows, so a
      // provider enabled + credentialed in Settings actually works
      // without a restart. The static `auth` below is kept for session
      // validation + the change-password/change-email sync, which do not
      // depend on provider credentials (same secret/database/sessions).
      const baAuth = await getAuth();
      const response = await baAuth.handler(req);
      let body = await response.text();

      // D5 lockout accounting: 401 on a password sign-in counts toward
      // the shared counter; success (incl. a 2FA redirect, where the
      // password already proved) resets it.
      if (signInIdentifier && (signInIdentifier.email || signInIdentifier.phoneNumber)) {
        try {
          if (response.status === 401) {
            await recordFailedLogin(baLockoutStore(), signInIdentifier);
          } else if (response.status === 200) {
            await recordSuccessfulLogin(baLockoutStore(), signInIdentifier);
          }
        } catch (lockoutErr) {
          console.error('[BA] lockout accounting failed', lockoutErr);
        }
      }

      // D2 admin customer gate: admin-surface sign-ins that minted a
      // session for a customer are revoked and replaced with 403.
      // Successful sign-in does not consume the per-IP brute-force
      // budget: on a shared office IP, counting successes locked out
      // every staff member after 10 logins/minute (avelto 2026-12-21).
      if (baAttemptKey && response.status === 200) {
        const log = baAttemptLog.get(baAttemptKey);
        if (log?.length) {
          log.pop();
          baAttemptLog.set(baAttemptKey, log);
        }
      }

      const adminGate = await checkAdminSurfaceGate(defaultAdminGateDeps(), {
        surface: request.headers[ADMIN_SURFACE_HEADER] as string | undefined,
        pathname: url.pathname,
        status: response.status,
        body: (() => {
          try {
            return JSON.parse(body);
          } catch {
            return null;
          }
        })(),
      }).catch(() => ({ reject: false as const, reason: undefined }));
      if (adminGate.reject) {
        res.statusCode = 403;
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ message: adminGate.reason }));
        return;
      }

      res.statusCode = response.status;
      const setCookieHeaders: string[] = [];
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === 'set-cookie') setCookieHeaders.push(value);
        else res.setHeader(key, value);
      });
      if (setCookieHeaders.length)
        res.setHeader('set-cookie', setCookieHeaders);
      // CORS: since hijack bypasses @fastify/cors, set headers manually
      const origin = request.headers.origin;
      if (origin && corsOrigins.includes(origin)) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Access-Control-Allow-Credentials', 'true');
        res.setHeader(
          'Access-Control-Allow-Methods',
          'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        );
        res.setHeader(
          'Access-Control-Allow-Headers',
          'Content-Type,Authorization,x-ecomate-surface',
        );
      }
      // BA -> UserProfile sync: reuse baPrisma singleton instead of creating new connections
      if (response.status === 200 && rawBody && request.method === 'POST') {
        const urlPath = url.pathname;
        try {
          const parsedBody = JSON.parse(rawBody);

          if (urlPath.endsWith('/change-password') && parsedBody.newPassword) {
            const { fromNodeHeaders } = await import('better-auth/node');
            const bHeaders = fromNodeHeaders(request.headers);
            const session = await auth.api.getSession({ headers: bHeaders });
            if (session?.user?.id) {
              const profile = await baPrisma.userProfile.findFirst({
                where: { betterAuthUserId: session.user.id },
                select: { id: true, betterAuthUserId: true },
              });
              if (profile?.betterAuthUserId) {
                const bcrypt = await import('bcryptjs');
                const hashedPassword = await bcrypt.hash(
                  parsedBody.newPassword,
                  12,
                );
                await baPrisma.userProfile.update({
                  where: { id: profile.id },
                  data: { password: hashedPassword },
                });
              }
              // SECURITY (2026-10-25): a password change revokes every
              // OTHER session (the current one stays, so the user who just
              // changed their password is not logged out). Stolen sessions
              // must not survive a password change. Reset-password revokes
              // ALL sessions via revokeSessionsOnPasswordReset in
              // auth.config.ts; sign-out already deletes its own session.
              try {
                const currentToken = (session as any)?.session?.token;
                await baPrisma.betterAuthSession.deleteMany({
                  where: {
                    userId: session.user.id,
                    ...(currentToken
                      ? { token: { not: currentToken } }
                      : {}),
                  },
                });
              } catch (revokeErr) {
                console.error(
                  '[BA-sync] Failed to revoke other sessions after password change:',
                  revokeErr,
                );
              }
            }
          }

          if (urlPath.endsWith('/change-email') && parsedBody.newEmail) {
            const { fromNodeHeaders } = await import('better-auth/node');
            const bHeaders = fromNodeHeaders(request.headers);
            const session = await auth.api.getSession({ headers: bHeaders });
            if (session?.user?.id) {
              const profile = await baPrisma.userProfile.findFirst({
                where: { betterAuthUserId: session.user.id },
                select: { id: true, betterAuthUserId: true },
              });
              if (profile?.betterAuthUserId) {
                await baPrisma.userProfile.update({
                  where: { id: profile.id },
                  data: {
                    email: parsedBody.newEmail,
                    emailVerified: session.user.emailVerified,
                  },
                });
              }
            }
          }
        } catch (syncErr) {
          console.error(
            '[BA-sync] Failed to sync BA change to UserProfile:',
            syncErr,
          );
        }
      }

      res.end(body);
    } catch (error) {
      request.log.error(error);
      try {
        reply.raw.statusCode = 500;
        reply.raw.setHeader('content-type', 'application/json');
        if (
          request.headers.origin &&
          corsOrigins.includes(request.headers.origin)
        ) {
          reply.raw.setHeader(
            'Access-Control-Allow-Origin',
            request.headers.origin,
          );
          reply.raw.setHeader('Access-Control-Allow-Credentials', 'true');
        }
        reply.raw.end(JSON.stringify({ error: 'Authentication error' }));
      } catch {
        /* ignore */
      }
    }
  });

  // Unified Inbox realtime: Socket.IO Redis adapter so rooms/broadcasts
  // work across API replicas and the worker emitter reaches clients.
  // 5s timeout race: a Redis outage must degrade realtime to in-memory,
  // never block HTTP boot (WS-E recommendation).
  const redisIoAdapter = new InboxRedisIoAdapter(app);
  try {
    await Promise.race([
      redisIoAdapter.connectToRedis(),
      new Promise((_, reject) =>
        setTimeout(() => reject(new Error('redis adapter connect timeout')), 5000),
      ),
    ]);
  } catch (err) {
    console.warn(
      `[inbox] Redis Socket.IO adapter unavailable, realtime is single-instance: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
  app.useWebSocketAdapter(redisIoAdapter);

  const port = process.env['PORT'] || 4000;
  await app.listen(port, '0.0.0.0');
  console.log(`[worker-mode] WORKER_MODE=${workerMode}`);

  console.log(`Server running on http://localhost:${port}`);
}
bootstrap();

// Global error handlers to prevent process crash on unhandled rejections
process.on('unhandledRejection', (reason) => {
  console.error(
    '[FATAL] Unhandled Rejection:',
    reason instanceof Error ? reason.message : reason,
  );
});
process.on('uncaughtException', (error) => {
  console.error('[FATAL] Uncaught Exception:', error.message);
});
