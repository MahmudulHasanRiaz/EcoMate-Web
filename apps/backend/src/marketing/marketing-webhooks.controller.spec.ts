import { createHmac } from 'crypto';
jest.mock(
  '@nestjs/bullmq',
  () => ({ InjectQueue: () => () => undefined }),
  { virtual: true },
);
jest.mock('bullmq', () => ({}), { virtual: true });
jest.mock('./marketing-sync.processor', () => ({
  enqueueMarketingSync: jest.fn(async () => ({})),
}));

import { MarketingWebhooksController } from './marketing-webhooks.controller';

function makeController(secret: string | null) {
  const created: unknown[] = [];
  const prisma = {
    systemSetting: {
      findFirst: jest.fn(async () =>
        secret === null ? null : { value: secret },
      ),
    },
    marketingRawPayload: {
      create: jest.fn(async (args: unknown) => {
        created.push(args);
        return {};
      }),
    },
  };
  const queue = { add: jest.fn(async () => ({})) };
  // BYO config: the client's own Meta app secret + verify token.
  const oauthApps = {
    getApps: jest.fn(async () => ({
      facebook: { appSecret: secret, webhookVerifyToken: 'verify-123' },
    })),
  };
  const controller = new MarketingWebhooksController(
    prisma as never,
    queue as never,
    oauthApps as never,
  );
  return { controller, prisma, created };
}

describe('MarketingWebhooksController.event (fail-closed signature)', () => {
  const payload = { object: 'unknown', id: '123' };
  const raw = Buffer.from(JSON.stringify(payload));

  it('rejects when no app secret is configured (never fail-open)', async () => {
    const { controller, created } = makeController(null);
    await expect(
      controller.event(payload, 'sha256=deadbeef', { rawBody: raw }),
    ).rejects.toThrow('Invalid signature');
    expect(created).toHaveLength(0);
  });

  it('rejects a bad signature when a secret is configured', async () => {
    const { controller, created } = makeController('test-secret');
    await expect(
      controller.event(payload, 'sha256=' + '0'.repeat(64), {
        rawBody: raw,
      }),
    ).rejects.toThrow('Invalid signature');
    expect(created).toHaveLength(0);
  });

  it('rejects when the raw body was not captured', async () => {
    const { controller } = makeController('test-secret');
    const sig =
      'sha256=' +
      createHmac('sha256', 'test-secret').update(raw).digest('hex');
    await expect(controller.event(payload, sig, {})).rejects.toThrow(
      'Invalid signature',
    );
  });

  it('accepts a valid HMAC over the raw bytes', async () => {
    const { controller, created } = makeController('test-secret');
    const sig =
      'sha256=' +
      createHmac('sha256', 'test-secret').update(raw).digest('hex');
    await expect(
      controller.event(payload, sig, { rawBody: raw }),
    ).resolves.toEqual({ received: true });
    expect(created).toHaveLength(1);
  });

  it('accepts a valid HMAC when raw body was captured as a utf8 string', async () => {
    const { controller, created } = makeController('test-secret');
    const sig =
      'sha256=' +
      createHmac('sha256', 'test-secret').update(raw).digest('hex');
    await expect(
      controller.event(payload, sig, { rawBody: raw.toString('utf8') }),
    ).resolves.toEqual({ received: true });
    expect(created).toHaveLength(1);
  });
});

describe('MarketingWebhooksController.verify (BYO verify token)', () => {
  it('echoes the challenge only for the configured token', async () => {
    const { controller } = makeController('test-secret');
    await expect(
      controller.verify('subscribe', 'verify-123', 'challenge-1'),
    ).resolves.toBe('challenge-1');
    await expect(
      controller.verify('subscribe', 'wrong', 'challenge-1'),
    ).rejects.toThrow('Verification failed');
  });
});
