import {
  buildPinoHttpOptions,
  logLevel,
  prettyTransport,
} from './logging.config';

describe('buildPinoHttpOptions', () => {
  it('disables pino-http auto-logging and redacts secrets', () => {
    const options = buildPinoHttpOptions() as Record<string, unknown>;
    expect(options.autoLogging).toBe(false);
    const redact = options.redact as { paths: string[]; censor: string };
    expect(redact.censor).toBe('[REDACTED]');
    expect(redact.paths).toContain('password');
    expect(redact.paths).toContain('req.headers["authorization"]');
    expect(redact.paths).toContain('req.headers["x-api-key"]');
  });

  it('tags every line with the service name', () => {
    const options = buildPinoHttpOptions() as {
      mixin: () => Record<string, string>;
    };
    expect(options.mixin()).toEqual({ service: 'ecomate-web-backend' });
  });
});

describe('logLevel / prettyTransport gating', () => {
  const env = { ...process.env };
  afterEach(() => {
    process.env = { ...env };
  });

  it('defaults to info, silent in test, LOG_LEVEL wins', () => {
    delete process.env.LOG_LEVEL;
    process.env.NODE_ENV = 'production';
    expect(logLevel()).toBe('info');
    process.env.NODE_ENV = 'test';
    expect(logLevel()).toBe('silent');
    process.env.LOG_LEVEL = 'debug';
    expect(logLevel()).toBe('debug');
  });

  it('pretty transport only in non-production with LOG_PRETTY=true', () => {
    process.env.NODE_ENV = 'production';
    process.env.LOG_PRETTY = 'true';
    expect(prettyTransport()).toBeUndefined();
    process.env.NODE_ENV = 'development';
    delete process.env.LOG_PRETTY;
    expect(prettyTransport()).toBeUndefined();
    process.env.LOG_PRETTY = 'true';
    expect(prettyTransport()?.target).toBe('pino-pretty');
  });
});
