import { ForbiddenException } from '@nestjs/common';
import { InboxChannelSettingsController } from '../channels/inbox-channel-settings.controller';
import { InboxCoreIngestAdapter } from '../inbox-core-ingest.adapter';
import { InboxEventsService } from '../inbox-events.service';

/**
 * Phase 6 integration seams: unified settings shape (WS-A core + WS-B
 * BYO + WS-C aliases), webhook ack-drop on unlicensed channel, and
 * internal notes never reaching the visitor conversation room.
 */
describe('unified /inbox/settings', () => {
  function makeController() {
    const byoView = {
      stored: true,
      meta: {
        appId: 'app-1',
        hasAppSecret: true,
        verifyToken: 'vt-1',
        graphVersion: null,
      },
      website: { enabled: false, configured: false, missing: ['website.enabled'] },
      messenger: {
        enabled: true,
        pages: [{ pageId: 'page-1', name: null, hasPageAccessToken: true }],
        configured: true,
        missing: [],
      },
      instagram: {
        enabled: false,
        igAccountId: 'ig-1',
        hasAccessToken: false,
        configured: false,
        missing: [],
      },
      whatsapp: {
        enabled: false,
        wabaId: null,
        phoneNumberId: null,
        hasAccessToken: false,
        defaultTemplateName: null,
        defaultTemplateLanguage: null,
        configured: false,
        missing: [],
      },
      tiktok: {
        enabled: false,
        appId: null,
        businessId: null,
        hasClientSecret: false,
        hasAccessToken: false,
        configured: false,
        missing: ['tiktok.adapter_not_implemented'],
      },
      webhookUrls: {
        meta: 'https://admin.example.com/api/inbox/webhooks/meta',
        whatsapp: 'https://admin.example.com/api/inbox/webhooks/whatsapp',
      },
    };
    const channelSettings: any = {
      settingsView: jest.fn().mockResolvedValue(byoView),
      updateSettings: jest.fn().mockResolvedValue(byoView),
    };
    const coreSettings: any = {
      get: jest.fn().mockResolvedValue({
        websiteChatEnabled: true,
        greetingMessage: 'Hi',
        awayMessage: '',
        autoReplyEnabled: false,
        channelEnabled: {},
      }),
      update: jest.fn().mockResolvedValue({}),
    };
    return {
      controller: new InboxChannelSettingsController(
        channelSettings,
        coreSettings,
      ),
      channelSettings,
      coreSettings,
    };
  }

  it('GET merges core + BYO with WS-C aliases, secrets masked', async () => {
    const { controller } = makeController();
    const view: any = await controller.get();
    expect(view.websiteChatEnabled).toBe(true);
    expect(view.greetingMessage).toBe('Hi');
    expect(view.meta.pageId).toBe('page-1');
    expect(view.meta.hasPageAccessToken).toBe(true);
    expect(view.meta.instagramAccountId).toBe('ig-1');
    expect(view.meta.appSecret).toBeUndefined();
    expect(view.channels).toEqual({
      website: true,
      messenger: true,
      instagram: false,
      whatsapp: false,
      tiktok: false,
    });
    expect(view.webhookUrl).toContain('/api/inbox/webhooks/meta');
    expect(view.verifyToken).toBe('vt-1');
  });

  it('PUT translates WS-C shape into BYO + core writes', async () => {
    const { controller, channelSettings, coreSettings } = makeController();
    await controller.put({
      meta: {
        appId: 'app-2',
        pageId: 'page-9',
        pageAccessToken: 'tok',
        instagramAccountId: 'ig-9',
      },
      whatsapp: { wabaId: 'w1', phoneNumberId: 'ph1' },
      channels: { messenger: true, website: false, whatsapp: true },
    });
    const byo = channelSettings.updateSettings.mock.calls[0][0];
    expect(byo.messenger.pages).toEqual([
      { pageId: 'page-9', pageAccessToken: 'tok' },
    ]);
    expect(byo.messenger.enabled).toBe(true);
    expect(byo.instagram.igAccountId).toBe('ig-9');
    expect(byo.whatsapp).toMatchObject({
      wabaId: 'w1',
      phoneNumberId: 'ph1',
      enabled: true,
    });
    expect(byo.website.enabled).toBe(false);
    expect(coreSettings.update).toHaveBeenCalledWith(
      expect.objectContaining({
        websiteChatEnabled: false,
        channelEnabled: expect.objectContaining({
          MESSENGER: true,
          WEBSITE: false,
          WHATSAPP: true,
        }),
      }),
    );
  });
});

describe('InboxCoreIngestAdapter ack-drop', () => {
  it('unlicensed channel resolves (ack 200), other errors rethrow', async () => {
    const event: any = {
      channel: 'WHATSAPP',
      externalAccountId: 'ph1',
      externalThreadId: '8801',
      externalMessageId: 'wamid.1',
      providerEventId: 'WHATSAPP:wamid.1',
      body: 'hi',
      direction: 'INBOUND',
      providerTimestamp: null,
    };
    const unlicensed: any = {
      ingestInbound: jest
        .fn()
        .mockRejectedValue(
          new ForbiddenException({ code: 'channel_not_licensed' }),
        ),
    };
    const adapter = new InboxCoreIngestAdapter(unlicensed, {} as any, {} as any);
    await expect(adapter.ingestInbound(event)).resolves.toBeUndefined();

    const broken: any = {
      ingestInbound: jest.fn().mockRejectedValue(new Error('db down')),
    };
    const adapter2 = new InboxCoreIngestAdapter(broken, {} as any, {} as any);
    await expect(adapter2.ingestInbound(event)).rejects.toThrow('db down');
  });
});

describe('InboxEventsService internal-note isolation', () => {
  it('notes go to admin room only, replies also to conversation room', () => {
    const rooms: string[] = [];
    const server: any = {
      to: (room: string) => {
        rooms.push(room);
        return { emit: jest.fn() };
      },
    };
    const events = new InboxEventsService();
    events.attachServer(server);
    events.emitMessageCreated(
      { id: 'm1', conversationId: 'c1', direction: 'INTERNAL_NOTE' },
      { id: 'c1' },
    );
    expect(rooms).toEqual(['inbox:admin']);
    rooms.length = 0;
    events.emitMessageCreated(
      { id: 'm2', conversationId: 'c1', direction: 'OUTBOUND' },
      { id: 'c1' },
    );
    expect(rooms).toEqual(['inbox:admin', 'inbox:conversation:c1']);
  });
});
