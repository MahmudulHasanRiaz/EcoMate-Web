import { captureError, initSentry, resolveSentryDsn } from './sentry';

describe('resolveSentryDsn', () => {
  it('is undefined when unset, empty, or whitespace', () => {
    expect(resolveSentryDsn(undefined)).toBeUndefined();
    expect(resolveSentryDsn('')).toBeUndefined();
    expect(resolveSentryDsn('   ')).toBeUndefined();
  });

  it('rejects placeholder and documented-example DSNs', () => {
    expect(
      resolveSentryDsn('https://placeholder@o0.ingest.sentry.io/0'),
    ).toBeUndefined();
    expect(
      resolveSentryDsn('https://public@o0.ingest.sentry.io/0'),
    ).toBeUndefined();
  });

  it('returns a real DSN trimmed', () => {
    expect(resolveSentryDsn(' https://abc@o1.ingest.sentry.io/2 ')).toBe(
      'https://abc@o1.ingest.sentry.io/2',
    );
  });
});

describe('initSentry / captureError config gating', () => {
  const original = process.env.SENTRY_DSN;
  afterEach(() => {
    if (original === undefined) delete process.env.SENTRY_DSN;
    else process.env.SENTRY_DSN = original;
  });

  it('is a no-op without a DSN and never throws', () => {
    delete process.env.SENTRY_DSN;
    expect(initSentry()).toBe(false);
    expect(() => captureError(new Error('boom'))).not.toThrow();
  });

  it('is a no-op with a placeholder DSN', () => {
    process.env.SENTRY_DSN = 'https://placeholder@o0.ingest.sentry.io/0';
    expect(initSentry()).toBe(false);
  });
});
