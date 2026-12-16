import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { PrismaService } from '../prisma/prisma.service';
import {
  INBOX_CHANNEL_FEATURE,
  WEBSITE_EXTERNAL_ACCOUNT_ID,
} from './inbox.constants';
import { InboxEventsService } from './inbox-events.service';
import { InboxSettingsService } from './inbox-settings.service';
import { conversationView, messageView } from './inbox.service';
import {
  mintInboxSocketTicket,
  mintInboxVisitorToken,
  verifyInboxVisitorToken,
} from './inbox-ticket';
import type { WebsiteMessageDto, WebsiteSessionDto } from './dto/inbox.dto';

/**
 * Website-chat intake (public, visitor-token auth). Config-gated twice:
 * licence micro `inbox_website_chat` AND settings.websiteChatEnabled —
 * either off ⇒ the widget surface reports disabled and session/message
 * endpoints refuse, so an unconfigured store shows nothing (Boss rule).
 * A visitor token only ever reaches its own conversation.
 */
@Injectable()
export class InboxWebsiteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlags: FeatureFlagsService,
    private readonly settings: InboxSettingsService,
    private readonly events: InboxEventsService,
  ) {}

  async config() {
    const settings = await this.settings.get();
    // Fold every gate server-side (WS-D widget shape): both licence
    // micros + the website switch + per-channel switch. The widget
    // also licence-gates before even asking; this is the authority.
    const enabled =
      this.featureFlags.canUse(INBOX_CHANNEL_FEATURE.WEBSITE) &&
      this.featureFlags.canUse('storefront_live_chat') &&
      settings.websiteChatEnabled &&
      settings.channelEnabled.WEBSITE !== false;
    return {
      enabled,
      // No server branding source is wired here; null = widget falls
      // back to its storefront-config brand/store name. Never invented.
      brandColor: null,
      storeName: null,
      greeting: enabled && settings.greetingMessage ? settings.greetingMessage : null,
      greetingMessage: enabled ? settings.greetingMessage : '',
      awayMessage: enabled && settings.awayMessage ? settings.awayMessage : null,
      // No presence source: null = no online/offline claim rendered.
      online: null,
      locale: null,
      maxMessageLength: 2000,
      pollIntervalMs: 15000,
    };
  }

  private async assertEnabled(): Promise<void> {
    const { enabled } = await this.config();
    if (!enabled) {
      throw new ForbiddenException({
        code: 'website_chat_disabled',
        message: 'Website chat is not enabled',
      });
    }
  }

  async createSession(dto: WebsiteSessionDto) {
    await this.assertEnabled();
    const settings = await this.settings.get();
    const visitorId = dto.visitorId?.trim() || randomUUID();
    const connection = await this.prisma.inboxChannelConnection.upsert({
      where: {
        channel_externalAccountId: {
          channel: 'WEBSITE',
          externalAccountId: WEBSITE_EXTERNAL_ACCOUNT_ID,
        },
      },
      create: {
        channel: 'WEBSITE',
        externalAccountId: WEBSITE_EXTERNAL_ACCOUNT_ID,
        displayName: 'Website chat',
        status: 'CONNECTED',
        connectedAt: new Date(),
      },
      update: { status: 'CONNECTED' },
    });
    const contact = await this.prisma.inboxContact.upsert({
      where: {
        connectionId_externalId: {
          connectionId: connection.id,
          externalId: visitorId,
        },
      },
      create: {
        connectionId: connection.id,
        channel: 'WEBSITE',
        externalId: visitorId,
        name: dto.name ?? null,
        phone: dto.phone ?? null,
        email: dto.email ?? null,
        lastSeenAt: new Date(),
      },
      update: {
        name: dto.name ?? undefined,
        phone: dto.phone ?? undefined,
        email: dto.email ?? undefined,
        lastSeenAt: new Date(),
      },
    });
    const conversation = await this.prisma.inboxConversation.upsert({
      where: {
        connectionId_externalThreadId: {
          connectionId: connection.id,
          externalThreadId: visitorId,
        },
      },
      create: {
        connectionId: connection.id,
        contactId: contact.id,
        channel: 'WEBSITE',
        externalThreadId: visitorId,
        customerName: contact.name,
        customerPhone: contact.phone,
        status: 'OPEN',
      },
      update: {
        contactId: contact.id,
        customerName: contact.name ?? undefined,
        customerPhone: contact.phone ?? undefined,
      },
    });
    return {
      visitorId,
      conversationId: conversation.id,
      visitorToken: mintInboxVisitorToken(conversation.id, visitorId),
      realtimeTicket: mintInboxSocketTicket({
        actor: 'visitor',
        conversationId: conversation.id,
      }),
      greetingMessage: settings.greetingMessage,
    };
  }

  private async resolveVisitor(token: string) {
    await this.assertEnabled();
    const payload = verifyInboxVisitorToken(token ?? '');
    if (!payload) throw new UnauthorizedException('Invalid visitor token');
    const conversation = await this.prisma.inboxConversation.findUnique({
      where: { id: payload.conversationId },
      include: {
        connection: {
          select: {
            id: true,
            channel: true,
            status: true,
            externalAccountId: true,
            displayName: true,
          },
        },
        contact: {
          select: {
            id: true,
            externalId: true,
            name: true,
            phone: true,
            email: true,
            avatarUrl: true,
            customerId: true,
          },
        },
        tags: { include: { tag: true } },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, username: true },
        },
      },
    });
    if (
      !conversation ||
      conversation.channel !== 'WEBSITE' ||
      conversation.externalThreadId !== payload.visitorId
    ) {
      throw new UnauthorizedException('Invalid visitor token');
    }
    return conversation;
  }

  async listMessages(token: string, before?: string, limit?: string) {
    const conversation = await this.resolveVisitor(token);
    const take = Math.min(
      200,
      Math.max(1, Number.parseInt(limit ?? '50', 10) || 50),
    );
    const rows = await this.prisma.inboxMessage.findMany({
      where: {
        conversationId: conversation.id,
        direction: { in: ['INBOUND', 'OUTBOUND'] },
        ...(before ? { createdAt: { lt: new Date(before) } } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take,
      include: { reactions: true },
    });
    // Visitor has now seen staff replies up to the newest outbound.
    const newestOutbound = rows.find((m) => m.direction === 'OUTBOUND');
    if (newestOutbound) {
      await this.prisma.inboxConversation.update({
        where: { id: conversation.id },
        data: { customerReadThroughAt: newestOutbound.createdAt },
      });
    }
    const items = rows.reverse().map(messageView);
    return {
      conversation: conversationView(conversation),
      // WS-D widget contract: {items, nextCursor} (cursor = ISO
      // timestamp of the oldest returned message, fed back as
      // ?cursor= / ?before= for "load earlier").
      items,
      messages: items,
      nextCursor:
        rows.length >= take && items.length
          ? new Date(items[0].createdAt).toISOString()
          : null,
      realtimeTicket: mintInboxSocketTicket({
        actor: 'visitor',
        conversationId: conversation.id,
      }),
    };
  }

  async postMessage(token: string, dto: WebsiteMessageDto) {
    const conversation = await this.resolveVisitor(token);
    const now = new Date();
    const message = await this.prisma.inboxMessage.create({
      data: {
        conversationId: conversation.id,
        direction: 'INBOUND',
        body: dto.body,
        status: 'RECEIVED',
        replyToMessageId: dto.replyToMessageId ?? null,
        metadata: (dto.clientMessageId
          ? { clientMessageId: dto.clientMessageId }
          : undefined) as never,
      },
      include: { reactions: true },
    });
    const updated = await this.prisma.inboxConversation.update({
      where: { id: conversation.id },
      data: {
        status: 'OPEN',
        resolvedAt: null,
        unreadCount: { increment: 1 },
        lastMessageAt: now,
        lastInboundAt: now,
        lastMessagePreview: dto.body.replace(/\s+/g, ' ').trim().slice(0, 200),
        customerReadThroughAt: now,
      },
      include: {
        connection: {
          select: {
            id: true,
            channel: true,
            status: true,
            externalAccountId: true,
            displayName: true,
          },
        },
        contact: {
          select: {
            id: true,
            externalId: true,
            name: true,
            phone: true,
            email: true,
            avatarUrl: true,
            customerId: true,
          },
        },
        tags: { include: { tag: true } },
        assignedTo: {
          select: { id: true, firstName: true, lastName: true, username: true },
        },
      },
    });
    this.events.emitMessageCreated(
      messageView(message),
      conversationView(updated),
    );
    if (!updated) throw new NotFoundException('Conversation not found');
    return messageView(message);
  }
}
