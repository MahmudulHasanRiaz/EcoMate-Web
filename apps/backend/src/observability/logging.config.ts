import { randomUUID } from 'node:crypto';
import type { Params } from 'nestjs-pino';

/**
 * Structured JSON logging (Phase 0, Q7) — pino via nestjs-pino.
 *
 * Every log line carries `service: 'ecomate-web-backend'`. JSON is the
 * default everywhere; pretty printing is opt-in for local development only
 * (LOG_PRETTY=true AND NODE_ENV !== 'production') and requires the
 * pino-pretty devDependency, so production images never load it.
 *
 * The pino logger satisfies Nest's LoggerService interface (nestjs-pino's
 * Logger) and main.ts installs it with app.useLogger(), so existing
 * `new Logger(X)` call sites keep working unchanged.
 */

/** Secret-bearing request headers — values must NEVER reach a log line. */
export const SECRET_LOG_HEADERS = [
  'x-api-key',
  'x-callback-token',
  'authorization',
  'cookie',
  'set-cookie',
  'x-revalidation-secret',
  'x-hub-signature-256',
  'x-shopify-hmac-sha256',
  'x-wc-webhook-signature',
  'x-signature',
  'x-redx-signature',
  'x-pathao-signature',
  'x-carrybee-webhook-signature',
  'x-ecomate-signature',
];

/**
 * Redact paths for every shape a header can take in a log payload:
 * pino-http's `req.headers.*`, a bare `headers.*` object, a headers object
 * logged directly (`["x-..."]`), and one level of nesting (`*.headers.*`).
 */
export const SECRET_HEADER_REDACT_PATHS = SECRET_LOG_HEADERS.flatMap((h) => [
  `req.headers["${h}"]`,
  `res.headers["${h}"]`,
  `headers["${h}"]`,
  `*.headers["${h}"]`,
  `["${h}"]`,
]);

// Never log secrets, even if a service passes a whole object to the logger.
export const LOG_REDACT_PATHS = [
  'password',
  'passwordHash',
  'newPassword',
  'currentPassword',
  'token',
  'accessToken',
  'refreshToken',
  'secret',
  'clientSecret',
  'licenseKey',
  'verificationToken',
  'authorization',
  '*.password',
  '*.passwordHash',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
  '*.secret',
  '*.clientSecret',
  '*.licenseKey',
  '*.authorization',
  ...SECRET_HEADER_REDACT_PATHS,
];

export function logLevel(): string {
  return (
    process.env.LOG_LEVEL ||
    (process.env.NODE_ENV === 'test' ? 'silent' : 'info')
  );
}

/** Pretty output is a local-dev convenience only — never in production. */
export function prettyTransport():
  | { target: string; options: Record<string, unknown> }
  | undefined {
  if (process.env.NODE_ENV === 'production') return undefined;
  if (process.env.LOG_PRETTY !== 'true') return undefined;
  return {
    target: 'pino-pretty',
    options: { colorize: true, translateTime: 'SYS:standard' },
  };
}

/**
 * pino-http options for nestjs-pino. autoLogging stays OFF so request
 * volume does not flood client logs; application logs are structured.
 */
export function buildPinoHttpOptions(): Params['pinoHttp'] {
  const transport = prettyTransport();
  return {
    level: logLevel(),
    autoLogging: false,
    genReqId: (req) =>
      (req.headers['x-request-id'] as string) ||
      (req.headers['x-correlation-id'] as string) ||
      randomUUID(),
    mixin: () => ({ service: 'ecomate-web-backend' }),
    redact: { paths: LOG_REDACT_PATHS, censor: '[REDACTED]' },
    ...(transport ? { transport } : {}),
  };
}
