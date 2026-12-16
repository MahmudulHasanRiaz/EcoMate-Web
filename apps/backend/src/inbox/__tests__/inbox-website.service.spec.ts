import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import { InboxWebsiteService } from '../inbox-website.service';
import { mintInboxVisitorToken } from '../inbox-ticket';

function makeService(opts: { licensed?: boolean; enabled?: boolean } = {}) {
  const conversation: any = {
    id: 'conv-web',
    connectionId: 'conn-web',
    channel: 'WEBSITE',
    externalThreadId: 'visitor-1',
    customerId: null,
    customerName: null,
    customerPhone: null,
    status: 'OPEN',
    assignedToUserId: null,
    unreadCount: 0,
    lastMessageAt: null,
    lastMessagePreview: null,
    firstResponseAt: null,
    resolvedAt: null,
    customerReadThroughAt: null,
    staffReadThroughAt: null,
    connection: null,
    contact: null,
    tags: [],
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const prisma: any = {
    inboxChannelConnection: {
      upsert: jest.fn().mockResolvedValue({ id: 'conn-web' }),
    },
    inboxContact: {
      upsert: jest
        .fn()
        .mockResolvedValue({ id: 'c1', name: null, phone: null }),
    },
    inboxConversation: {
      upsert: jest.fn().mockResolvedValue(conversation),
      findUnique: jest.fn().mockResolvedValue(conversation),
      update: jest.fn().mockResolvedValue(conversation),
    },
    inboxMessage: {
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockImplementation(({ data }: any) =>
        Promise.resolve({
          id: 'msg-web',
          reactions: [],
          attempts: 0,
          status: 'RECEIVED',
          createdAt: new Date(),
          updatedAt: new Date(),
          ...data,
        }),
      ),
    },
  };
  const featureFlags: any = { canUse: () => opts.licensed ?? true };
  const settings: any = {
    get: jest.fn().mockResolvedValue({
      websiteChatEnabled: opts.enabled ?? true,
      greetingMessage: 'Hello!',
      awayMessage: '',
      autoReplyEnabled: false,
      channelEnabled: {},
    }),
  };
  const events: any = { emitMessageCreated: jest.fn() };
  return {
    service: new InboxWebsiteService(prisma, featureFlags, settings, events),
    prisma,
    events,
  };
}

describe('InboxWebsiteService config gating', () => {
  it('reports disabled when unlicensed or setting off', async () => {
    expect(
      (await makeService({ licensed: false }).service.config()).enabled,
    ).toBe(false);
    expect(
      (await makeService({ enabled: false }).service.config()).enabled,
    ).toBe(false);
    await expect(
      makeService({ enabled: false }).service.createSession({}),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('creates a session with visitor + realtime tokens when enabled', async () => {
    const { service } = makeService();
    const session = await service.createSession({ visitorId: 'visitor-1' });
    expect(session.conversationId).toBe('conv-web');
    expect(session.visitorToken).toContain('.');
    expect(session.realtimeTicket).toContain('.');
    expect(session.greetingMessage).toBe('Hello!');
  });
});

describe('InboxWebsiteService visitor token scope', () => {
  it('rejects a token minted for another visitor/thread', async () => {
    const { service } = makeService();
    const token = mintInboxVisitorToken('conv-web', 'someone-else');
    await expect(service.listMessages(token)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(service.listMessages('garbage')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('posts inbound, bumps unread and emits', async () => {
    const { service, prisma, events } = makeService();
    const token = mintInboxVisitorToken('conv-web', 'visitor-1');
    const view = await service.postMessage(token, { body: 'hello shop' });
    expect(view.direction).toBe('INBOUND');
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
