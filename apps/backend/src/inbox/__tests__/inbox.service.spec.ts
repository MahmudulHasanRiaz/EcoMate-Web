import { ForbiddenException } from '@nestjs/common';
import { InboxService, matchAutoReply } from '../inbox.service';

const conversation = {
  id: 'conv-1',
  connectionId: 'conn-1',
  contactId: 'contact-1',
  channel: 'MESSENGER',
  externalThreadId: 'thread-1',
  customerId: null,
  customerName: 'Ayesha',
  customerPhone: null,
  status: 'OPEN',
  assignedToUserId: null,
  unreadCount: 1,
  lastMessageAt: new Date(),
  lastMessagePreview: 'hi',
  firstResponseAt: null,
  resolvedAt: null,
  customerReadThroughAt: null,
  staffReadThroughAt: null,
  connection: {
    id: 'conn-1',
    channel: 'MESSENGER',
    status: 'CONNECTED',
    externalAccountId: 'page-1',
    displayName: 'Page',
  },
  contact: {
    id: 'contact-1',
    externalId: 'psid-1',
    name: 'Ayesha',
    phone: null,
    email: null,
    avatarUrl: null,
    customerId: null,
  },
  tags: [],
  createdAt: new Date(),
  updatedAt: new Date(),
};

function makeService(opts: { licensed?: string[]; adapters?: any[] } = {}) {
  const licensed = new Set(opts.licensed ?? ['inbox_facebook']);
  const prisma: any = {
    inboxChannelConnection: {
      findMany: jest.fn().mockResolvedValue([]),
      upsert: jest.fn().mockResolvedValue({ id: 'conn-1' }),
    },
    inboxContact: {
      upsert: jest
        .fn()
        .mockResolvedValue({ id: 'contact-1', name: 'Ayesha', phone: null }),
    },
    inboxConversation: {
      count: jest.fn().mockResolvedValue(1),
      findMany: jest.fn().mockResolvedValue([conversation]),
      findUnique: jest.fn().mockResolvedValue(conversation),
      upsert: jest.fn().mockResolvedValue(conversation),
      update: jest.fn().mockResolvedValue(conversation),
      groupBy: jest.fn().mockResolvedValue([]),
      aggregate: jest
        .fn()
        .mockResolvedValue({ _sum: { unreadCount: 0 } }),
    },
    inboxMessage: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }: any) =>
        Promise.resolve({
          id: 'msg-1',
          reactions: [],
          attempts: 0,
          lastError: null,
          metadata: null,
          mediaStatus: 'ACTIVE',
          editedAt: null,
          deletedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        }),
      ),
      update: jest.fn().mockImplementation(({ data }: any) =>
        Promise.resolve({
          id: 'msg-1',
          conversationId: 'conv-1',
          direction: 'OUTBOUND',
          body: 'hello',
          reactions: [],
          ...data,
        }),
      ),
    },
    inboxSavedReply: { findMany: jest.fn().mockResolvedValue([]) },
    inboxAutoReplyRule: { findMany: jest.fn().mockResolvedValue([]) },
    userProfile: { findUnique: jest.fn().mockResolvedValue({ id: 'u1' }) },
    $transaction: jest.fn((cb: any) => cb(prisma)),
  };
  const featureFlags: any = { canUse: (k: string) => licensed.has(k) };
  const events: any = {
    emitMessageCreated: jest.fn(),
    emitConversationUpdated: jest.fn(),
  };
  const settings: any = {
    get: jest.fn().mockResolvedValue({
      websiteChatEnabled: false,
      greetingMessage: '',
      awayMessage: '',
      autoReplyEnabled: false,
      channelEnabled: {},
    }),
  };
  const service = new InboxService(
    prisma,
    featureFlags,
    events,
    settings,
    opts.adapters ?? [],
  );
  return { service, prisma, events };
}

describe('InboxService licence gating', () => {
  it('rejects ingest on an unlicensed channel', async () => {
    const { service } = makeService({ licensed: [] });
    await expect(
      service.ingestInbound({
        channel: 'WHATSAPP',
        externalAccountId: 'wa-1',
        externalThreadId: '8801',
        body: 'hi',
        contact: { externalId: '8801' },
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('listConversations scopes to licensed channels only', async () => {
    const { service, prisma } = makeService();
    await service.listConversations({});
    expect(prisma.inboxConversation.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ channel: { in: ['MESSENGER'] } }),
      }),
    );
  });
});

describe('InboxService ingest', () => {
  it('dedupes webhook redelivery on externalMessageId', async () => {
    const { service, prisma } = makeService();
    prisma.inboxMessage.findFirst.mockResolvedValue({ id: 'msg-old' });
    const result = await service.ingestInbound({
      channel: 'MESSENGER',
      externalAccountId: 'page-1',
      externalThreadId: 'thread-1',
      externalMessageId: 'mid.1',
      body: 'hi',
      contact: { externalId: 'psid-1' },
    });
    expect(result).toEqual({
      conversationId: 'conv-1',
      messageId: 'msg-old',
      duplicate: true,
    });
    expect(prisma.inboxMessage.create).not.toHaveBeenCalled();
  });

  it('creates inbound, bumps unread and emits realtime', async () => {
    const { service, prisma, events } = makeService();
    const result = await service.ingestInbound({
      channel: 'MESSENGER',
      externalAccountId: 'page-1',
      externalThreadId: 'thread-1',
      externalMessageId: 'mid.2',
      body: 'price?',
      contact: { externalId: 'psid-1', name: 'Ayesha' },
    });
    expect(result.duplicate).toBe(false);
    expect(prisma.inboxConversation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          unreadCount: { increment: 1 },
        }),
      }),
    );
    expect(events.emitMessageCreated).toHaveBeenCalled();
  });
});

describe('InboxService outbound', () => {
  it('keeps QUEUED with adapter_not_configured when no adapter', async () => {
    const { service, prisma } = makeService();
    prisma.inboxMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      conversationId: 'conv-1',
      direction: 'OUTBOUND',
      status: 'QUEUED',
      body: 'hello',
      metadata: null,
      reactions: [],
      conversation,
    });
    await service.dispatchOutbound('msg-1');
    expect(prisma.inboxMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { lastError: 'adapter_not_configured' },
      }),
    );
  });

  it('marks SENT with provider id when adapter succeeds', async () => {
    const adapter = {
      channel: 'MESSENGER',
      sendOutbound: jest
        .fn()
        .mockResolvedValue({ externalMessageId: 'mid.out' }),
    };
    const { service, prisma } = makeService({ adapters: [adapter] });
    prisma.inboxMessage.findUnique.mockResolvedValue({
      id: 'msg-1',
      conversationId: 'conv-1',
      direction: 'OUTBOUND',
      status: 'QUEUED',
      body: 'hello',
      metadata: null,
      reactions: [],
      conversation,
    });
    await service.dispatchOutbound('msg-1');
    expect(adapter.sendOutbound).toHaveBeenCalledWith(
      expect.objectContaining({
        externalAccountId: 'page-1',
        contactExternalId: 'psid-1',
      }),
    );
    expect(prisma.inboxMessage.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: 'SENT',
          externalMessageId: 'mid.out',
        }),
      }),
    );
  });

  it('internal note never reaches the adapter', async () => {
    const adapter = { channel: 'MESSENGER', sendOutbound: jest.fn() };
    const { service } = makeService({ adapters: [adapter] });
    const view = await service.sendMessage(
      'conv-1',
      { body: 'note', internalNote: true },
      'u1',
    );
    expect(view.direction).toBe('INTERNAL_NOTE');
    expect(adapter.sendOutbound).not.toHaveBeenCalled();
  });
});

describe('matchAutoReply', () => {
  it('matches case-insensitive substrings, never empty keywords', () => {
    expect(matchAutoReply(['price'], 'What is the PRICE?')).toBe(true);
    expect(matchAutoReply([], 'price')).toBe(false);
    expect(matchAutoReply([''], 'anything')).toBe(false);
    expect(matchAutoReply(['delivery'], 'price?')).toBe(false);
  });
});
