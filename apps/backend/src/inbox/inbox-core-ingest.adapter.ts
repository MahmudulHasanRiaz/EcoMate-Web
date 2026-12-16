import { ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type {
  InboundMessageEvent,
  InboxChannel,
  InboxCoreIngest,
} from './channels/channel-contract';
import { InboxEventsService } from './inbox-events.service';
import { conversationView, InboxService } from './inbox.service';

/**
 * Integration seam (Phase 6): binds WS-B's INBOX_CORE_INGEST contract to
 * WS-A core. Unlicensed channel = ack-and-drop (return normally so the
 * webhook controller answers Meta 200 and stops retries); every other
 * failure rethrows so Meta redelivers instead of the message vanishing.
 */
@Injectable()
export class InboxCoreIngestAdapter implements InboxCoreIngest {
  private readonly logger = new Logger(InboxCoreIngestAdapter.name);

  constructor(
    private readonly inbox: InboxService,
    private readonly prisma: PrismaService,
    private readonly events: InboxEventsService,
  ) {}

  async ingestInbound(event: InboundMessageEvent): Promise<void> {
    try {
      await this.inbox.ingestInbound({
        channel: event.channel,
        externalAccountId: event.externalAccountId,
        externalThreadId: event.externalThreadId,
        externalMessageId: event.externalMessageId || undefined,
        body: event.body,
        contact: {
          externalId: event.externalThreadId,
          name: event.customerName ?? undefined,
          phone: event.customerPhone ?? undefined,
        },
        metadata: {
          ...(event.metadata ?? {}),
          providerEventId: event.providerEventId,
          ...(event.replyToExternalMessageId
            ? { replyToExternalMessageId: event.replyToExternalMessageId }
            : {}),
        },
        sentAt: event.providerTimestamp ?? undefined,
        direction: event.direction,
      });
    } catch (err) {
      if (this.isChannelNotLicensed(err)) {
        this.logger.warn(
          `dropping ${event.channel} webhook event: channel not licensed`,
        );
        return;
      }
      throw err;
    }
  }

  async ingestStatus(
    channel: InboxChannel,
    externalMessageId: string,
    status: 'SENT' | 'DELIVERED' | 'READ' | 'PLAYED' | 'FAILED',
    error?: string,
  ): Promise<void> {
    const message = await this.findByExternalId(channel, externalMessageId);
    if (!message) return;
    await this.prisma.inboxMessage.update({
      where: { id: message.id },
      data: {
        status: status === 'PLAYED' ? 'READ' : status,
        ...(status === 'FAILED' && error
          ? { lastError: error.slice(0, 1000) }
          : {}),
      },
    });
    await this.emitConversation(message.conversationId);
  }

  async ingestReaction(event: {
    channel: InboxChannel;
    externalAccountId: string;
    externalThreadId: string;
    targetExternalMessageId: string;
    emoji: string;
    actorKey: string;
  }): Promise<void> {
    const target = await this.findByExternalId(
      event.channel,
      event.targetExternalMessageId,
    );
    if (!target) return;
    const emoji = event.emoji.trim();
    if (!emoji) {
      await this.prisma.inboxMessageReaction.deleteMany({
        where: { messageId: target.id, actorKey: event.actorKey },
      });
    } else {
      await this.prisma.inboxMessageReaction.upsert({
        where: {
          messageId_actorKey: { messageId: target.id, actorKey: event.actorKey },
        },
        create: {
          messageId: target.id,
          actorType: 'CUSTOMER',
          actorKey: event.actorKey,
          emoji,
        },
        update: { emoji },
      });
    }
    await this.emitConversation(target.conversationId);
  }

  async ingestReadWatermark(event: {
    channel: InboxChannel;
    externalAccountId: string;
    externalThreadId: string;
    watermark: Date | null;
    seenExternalMessageId: string | null;
  }): Promise<void> {
    const conversation = await this.prisma.inboxConversation.findFirst({
      where: {
        channel: event.channel,
        externalThreadId: event.externalThreadId,
        connection: { externalAccountId: event.externalAccountId },
      },
      select: { id: true },
    });
    if (!conversation) return;
    await this.prisma.inboxConversation.update({
      where: { id: conversation.id },
      data: { customerReadThroughAt: event.watermark ?? new Date() },
    });
    await this.emitConversation(conversation.id);
  }

  private isChannelNotLicensed(err: unknown): boolean {
    if (!(err instanceof ForbiddenException)) return false;
    const response = err.getResponse() as { code?: string } | string;
    return (
      typeof response === 'object' && response?.code === 'channel_not_licensed'
    );
  }

  private findByExternalId(channel: InboxChannel, externalMessageId: string) {
    if (!externalMessageId) return Promise.resolve(null);
    return this.prisma.inboxMessage.findFirst({
      where: {
        externalMessageId,
        conversation: { channel },
      },
      select: { id: true, conversationId: true },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async emitConversation(conversationId: string): Promise<void> {
    const conversation = await this.prisma.inboxConversation.findUnique({
      where: { id: conversationId },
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
    if (conversation) {
      this.events.emitConversationUpdated(conversationView(conversation));
    }
  }
}
