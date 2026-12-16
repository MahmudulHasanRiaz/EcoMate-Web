import { createHmac } from 'crypto';
import { verifyHubToken, verifyMetaSignature } from './meta-signature';
import {
  parseMetaMessagingPayload,
  parseWhatsAppPayload,
} from './meta-payload.parser';
import {
  ChannelWindowClosedError,
  isWithinWindow,
  WebhookDedupeCache,
} from './channel-contract';
import {
  ChannelAdaptersService,
  mapMetaError,
} from './channel-adapters.service';
import {
  channelReadiness,
  InboxChannelSettingsService,
  parseInboxChannelApps,
} from './inbox-channel-settings.service';

describe('meta signature verification', () => {
  const secret = 'app-secret';
  const raw = Buffer.from(JSON.stringify({ object: 'page', entry: [] }));
  const sig =
    'sha256=' + createHmac('sha256', secret).update(raw).digest('hex');

  it('accepts a valid X-Hub-Signature-256 over raw bytes', () => {
    expect(verifyMetaSignature(raw, secret, sig)).toBe(true);
    expect(verifyMetaSignature(raw.toString('utf8'), secret, sig)).toBe(true);
  });
  it('fails closed: wrong secret, tampered body, missing pieces', () => {
    expect(verifyMetaSignature(raw, 'other', sig)).toBe(false);
    expect(verifyMetaSignature(Buffer.from('{}'), secret, sig)).toBe(false);
    expect(verifyMetaSignature(raw, null, sig)).toBe(false);
    expect(verifyMetaSignature(undefined, secret, sig)).toBe(false);
    expect(verifyMetaSignature(raw, secret, undefined)).toBe(false);
    expect(verifyMetaSignature(raw, secret, 'sha1=abc')).toBe(false);
  });
  it('verify token handshake is exact', () => {
    expect(verifyHubToken('tok', 'tok')).toBe(true);
    expect(verifyHubToken('tok', 'nope')).toBe(false);
    expect(verifyHubToken(null, 'tok')).toBe(false);
  });
});

describe('payload parsing', () => {
  it('parses Messenger message, echo, reaction, read, delivery', () => {
    const { channel, events } = parseMetaMessagingPayload({
      object: 'page',
      entry: [
        {
          id: 'PAGE1',
          messaging: [
            {
              sender: { id: 'PSID1' },
              recipient: { id: 'PAGE1' },
              timestamp: 1700000000000,
              message: { mid: 'm1', text: 'hello' },
            },
            {
              sender: { id: 'PAGE1' },
              recipient: { id: 'PSID1' },
              timestamp: 1700000001000,
              message: { mid: 'm2', text: 'reply', is_echo: true },
            },
            {
              sender: { id: 'PSID1' },
              recipient: { id: 'PAGE1' },
              reaction: { mid: 'm2', action: 'react', emoji: '👍' },
            },
            {
              sender: { id: 'PSID1' },
              recipient: { id: 'PAGE1' },
              read: { watermark: 1700000002000 },
            },
            {
              sender: { id: 'PSID1' },
              recipient: { id: 'PAGE1' },
              delivery: { mids: ['m2'] },
            },
          ],
        },
      ],
    });
    expect(channel).toBe('MESSENGER');
    const msgs = events.filter((e) => e.kind === 'message');
    expect(msgs).toHaveLength(2);
    expect(msgs[0]).toMatchObject({
      event: { externalThreadId: 'PSID1', direction: 'INBOUND', body: 'hello' },
    });
    expect(msgs[1]).toMatchObject({
      event: { externalThreadId: 'PSID1', direction: 'OUTBOUND' },
    });
    expect(events.some((e) => e.kind === 'reaction')).toBe(true);
    expect(events.some((e) => e.kind === 'read')).toBe(true);
    expect(events.some((e) => e.kind === 'status')).toBe(true);
  });

  it('parses Instagram object and love reaction', () => {
    const { channel, events } = parseMetaMessagingPayload({
      object: 'instagram',
      entry: [
        {
          id: 'IG1',
          messaging: [
            {
              sender: { id: 'IGSID1' },
              recipient: { id: 'IG1' },
              reaction: { mid: 'x', action: 'react', reaction: 'love' },
            },
          ],
        },
      ],
    });
    expect(channel).toBe('INSTAGRAM');
    expect(events[0]).toMatchObject({ kind: 'reaction', emoji: '❤️' });
  });

  it('parses WhatsApp text, media id, statuses with errors', () => {
    const { phoneNumberIds, events } = parseWhatsAppPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'WABA1',
          changes: [
            {
              field: 'messages',
              value: {
                metadata: { phone_number_id: 'PN1' },
                contacts: [{ profile: { name: 'Customer' }, wa_id: '8801' }],
                messages: [
                  {
                    from: '8801',
                    id: 'wamid.1',
                    timestamp: '1700000000',
                    type: 'text',
                    text: { body: 'hi' },
                  },
                  {
                    from: '8801',
                    id: 'wamid.2',
                    timestamp: '1700000001',
                    type: 'image',
                    image: { id: 'media1', mime_type: 'image/jpeg' },
                  },
                ],
                statuses: [
                  { id: 'wamid.9', status: 'delivered' },
                  {
                    id: 'wamid.10',
                    status: 'failed',
                    errors: [{ code: 131047, title: 'Re-engagement' }],
                  },
                ],
              },
            },
          ],
        },
      ],
    });
    expect(phoneNumberIds).toEqual(['PN1']);
    const msgs = events.filter((e) => e.kind === 'message');
    expect(msgs[0]).toMatchObject({
      event: { customerName: 'Customer', customerPhone: '+8801', body: 'hi' },
    });
    expect(msgs[1]).toMatchObject({
      event: { metadata: { attachment: { providerMediaId: 'media1' } } },
    });
    expect(events.filter((e) => e.kind === 'status')).toHaveLength(2);
  });
});

describe('dedupe + window logic', () => {
  it('dedupe cache flags redelivery and stays bounded', () => {
    const cache = new WebhookDedupeCache(2);
    expect(cache.checkAndRecord('MESSENGER:m1')).toBe(false);
    expect(cache.checkAndRecord('MESSENGER:m1')).toBe(true);
    cache.checkAndRecord('a');
    cache.checkAndRecord('b');
    expect(cache.size).toBeLessThanOrEqual(2);
  });
  it('24h window boundaries', () => {
    const now = new Date('2026-12-16T12:00:00Z');
    expect(isWithinWindow(new Date(now.getTime() - 23 * 3600e3), now)).toBe(true);
    expect(isWithinWindow(new Date(now.getTime() - 25 * 3600e3), now)).toBe(false);
    expect(isWithinWindow(null, now)).toBe(false);
  });
});

const configuredApps = () =>
  parseInboxChannelApps({
    stored: true,
    meta: { appId: 'app', appSecret: 'secret', verifyToken: 'vt' },
    messenger: {
      enabled: true,
      pages: [{ pageId: 'PAGE1', pageAccessToken: 'page-token' }],
    },
    instagram: { enabled: true, igAccountId: 'IG1', accessToken: 'ig-token' },
    whatsapp: {
      enabled: true,
      wabaId: 'WABA1',
      phoneNumberId: 'PN1',
      accessToken: 'wa-token',
      defaultTemplateName: 'follow_up',
      defaultTemplateLanguage: 'en',
    },
  });

function adapterWith(fetchFn: jest.Mock) {
  const settings = {
    getApps: async () => configuredApps(),
  } as unknown as InboxChannelSettingsService;
  const adapter = new ChannelAdaptersService(settings);
  adapter.fetchFn = fetchFn as never;
  return adapter;
}
const okJson = (body: unknown) =>
  jest.fn(async () => ({ ok: true, status: 200, json: async () => body }));

describe('channel adapters', () => {
  it('readiness: configured vs placeholder TikTok', () => {
    const apps = configuredApps();
    expect(channelReadiness(apps, 'WHATSAPP').configured).toBe(true);
    expect(channelReadiness(apps, 'TIKTOK').configured).toBe(false);
    expect(channelReadiness(parseInboxChannelApps({}), 'MESSENGER').configured).toBe(
      false,
    );
  });

  it('Messenger send inside window uses RESPONSE + top-level reply_to', async () => {
    const fetchFn = okJson({ message_id: 'mid.1' });
    const adapter = adapterWith(fetchFn);
    const out = await adapter.send({
      channel: 'MESSENGER',
      recipientId: 'PSID1',
      text: 'hi',
      lastInboundAt: new Date(),
      replyToExternalMessageId: 'm0',
    });
    expect(out.externalMessageId).toBe('mid.1');
    const sent = JSON.parse(fetchFn.mock.calls[0][1].body);
    expect(sent.messaging_type).toBe('RESPONSE');
    expect(sent.reply_to).toEqual({ mid: 'm0' });
    expect(sent.message.reply_to).toBeUndefined();
  });

  it('Messenger outside window throws; human agent within 7d sends tag', async () => {
    const fetchFn = okJson({ message_id: 'mid.2' });
    const adapter = adapterWith(fetchFn);
    const twoDaysAgo = new Date(Date.now() - 2 * 24 * 3600e3);
    await expect(
      adapter.send({
        channel: 'MESSENGER',
        recipientId: 'PSID1',
        text: 'hi',
        lastInboundAt: twoDaysAgo,
      }),
    ).rejects.toBeInstanceOf(ChannelWindowClosedError);
    await adapter.send({
      channel: 'MESSENGER',
      recipientId: 'PSID1',
      text: 'hi',
      lastInboundAt: twoDaysAgo,
      humanAgent: true,
    });
    const sent = JSON.parse(fetchFn.mock.calls[0][1].body);
    expect(sent).toMatchObject({ messaging_type: 'MESSAGE_TAG', tag: 'HUMAN_AGENT' });
  });

  it('WhatsApp outside window requires template; template send works', async () => {
    const fetchFn = okJson({ messages: [{ id: 'wamid.out' }] });
    const adapter = adapterWith(fetchFn);
    const old = new Date(Date.now() - 48 * 3600e3);
    await expect(
      adapter.send({
        channel: 'WHATSAPP',
        recipientId: '+880 1',
        text: 'hi',
        lastInboundAt: old,
      }),
    ).rejects.toMatchObject({
      code: 'WINDOW_CLOSED',
      templateFallback: { required: true, defaultTemplateName: 'follow_up' },
    });
    const out = await adapter.send({
      channel: 'WHATSAPP',
      recipientId: '+8801',
      lastInboundAt: old,
      template: { name: 'follow_up', languageCode: 'en', bodyParameters: ['A'] },
    });
    expect(out.externalMessageId).toBe('wamid.out');
    const sent = JSON.parse(fetchFn.mock.calls[0][1].body);
    expect(sent).toMatchObject({
      messaging_product: 'whatsapp',
      to: '8801',
      type: 'template',
    });
  });

  it('maps Meta errors: 131047 window, 132000 template, 190 auth, 613 retry', () => {
    expect(mapMetaError(400, { error: { code: 131047 } })).toMatchObject({
      kind: 'window_closed',
      retryable: false,
    });
    expect(mapMetaError(400, { error: { code: 132000 } }).kind).toBe('template');
    expect(mapMetaError(401, { error: { code: 190 } }).kind).toBe('auth');
    expect(mapMetaError(400, { error: { code: 613 } })).toMatchObject({
      kind: 'rate_limit',
      retryable: true,
    });
  });
});

describe('BYO settings service (masked, merge-save)', () => {
  it('never returns secrets; empty secret keeps stored value', async () => {
    let row: { key: string; value: string } | null = null;
    const prisma = {
      systemSetting: {
        findUnique: async () => row,
        upsert: async ({ create }: never) => {
          row = create;
          return row;
        },
      },
    };
    const encryption = {
      encrypt: (s: string) => `enc:${s}`,
      decrypt: (s: string) => s.replace(/^enc:/, ''),
    };
    const svc = new InboxChannelSettingsService(prisma as never, encryption as never);
    const view = await svc.updateSettings({
      meta: { appId: 'app', appSecret: 'top-secret' },
      whatsapp: {
        enabled: true,
        wabaId: 'WABA1',
        phoneNumberId: 'PN1',
        accessToken: 'wa-secret',
      },
    });
    expect(JSON.stringify(view)).not.toContain('top-secret');
    expect(JSON.stringify(view)).not.toContain('wa-secret');
    expect(view.meta.hasAppSecret).toBe(true);
    expect(view.whatsapp).toMatchObject({ configured: true, hasAccessToken: true });
    expect(view.meta.verifyToken).toBeTruthy(); // auto-generated for Meta app paste

    const view2 = await svc.updateSettings({
      meta: { appSecret: '' },
      whatsapp: { accessToken: '' },
    });
    expect(view2.meta.hasAppSecret).toBe(true);
    expect(view2.whatsapp.hasAccessToken).toBe(true);
  });
});
