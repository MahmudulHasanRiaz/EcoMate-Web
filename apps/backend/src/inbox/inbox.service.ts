import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FeatureFlagsService } from '@ecomate/feature-flags';
import { PrismaService } from '../prisma/prisma.service';
import {
  INBOX_CHANNELS,
  INBOX_CHANNEL_FEATURE,
  isInboxChannel,
  type InboxChannel,
} from './inbox.constants';
import { InboxEventsService } from './inbox-events.service';
import { InboxSettingsService } from './inbox-settings.service';
import {
  INBOX_CHANNEL_ADAPTERS,
  type InboxChannelAdapter,
  type IngestInboundInput,
  type IngestInboundResult,
} from './inbox.types';
import {
  channelReadiness,
  InboxChannelSettingsService,
} from './channels/inbox-channel-settings.service';
import type {
  ListConversationsQueryDto,
  PatchConversationDto,
  SavedReplyDto,
  SendMessageDto,
} from './dto/inbox.dto';

/**
 * Unified Inbox core (WS-A): persistence, admin reads/writes, stats,
 * saved replies, inbound ingest and the outbound adapter hook.
 * No provider (Meta/TikTok) calls live here — WS-B adapters do that
 * behind INBOX_CHANNEL_ADAPTERS; see inbox.types.ts for the seam.
 */
@Injectable()
export class InboxService {
  private readonly logger = new Logger(InboxService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly featureFlags: FeatureFlagsService,
    private readonly events: InboxEventsService,
    private readonly settings: InboxSettingsService,
    @Optional()
    @Inject(INBOX_CHANNEL_ADAPTERS)
    private readonly adapters: InboxChannelAdapter[] = [],
    @Optional()
    private readonly channelSettings?: InboxChannelSettingsService,
  ) {}

  // ── Licence helpers ──────────────────────────────────────────────────
  licensedChannels(): InboxChannel[] {
    return INBOX_CHANNELS.filter((c) =>
      this.featureFlags.canUse(INBOX_CHANNEL_FEATURE[c]),
    );
  }

  assertChannelLicensed(channel: InboxChannel): void {
    if (!this.featureFlags.canUse(INBOX_CHANNEL_FEATURE[channel])) {
      throw new ForbiddenException({
        code: 'channel_not_licensed',
        message: `Channel ${channel} is not included in your plan`,
      });
    }
  }

  // ── Channels ─────────────────────────────────────────────────────────
  /** Channel catalogue + connections. Credential fields never leave the
   *  server. Unlicensed channels report licensed:false so the admin UI
   *  can show them locked instead of hiding the add-on entirely. */
  async listChannels() {
    const connections = await this.prisma.inboxChannelConnection.findMany({
      orderBy: [{ channel: 'asc' }, { createdAt: 'asc' }],
    });
    const settings = await this.settings.get();
    // BYO readiness (WS-B) folded in so WS-C chips/settings show the
    // honest configured/enabled state, not just core switches.
    const apps = this.channelSettings
      ? await this.channelSettings.getApps().catch(() => null)
      : null;
    return INBOX_CHANNELS.map((channel) => {
      const readiness = apps ? channelReadiness(apps, channel) : null;
      const byoEnabled = apps
        ? channel === 'WEBSITE'
          ? apps.website.enabled
          : apps[channel.toLowerCase() as 'messenger'].enabled
        : false;
      const coreEnabled =
        settings.channelEnabled[channel] !== false &&
        (channel !== 'WEBSITE' || settings.websiteChatEnabled);
      const channelConnections = connections.filter(
        (c) => c.channel === channel,
      );
      const configured = readiness ? readiness.configured : false;
      return {
        channel,
        featureKey: INBOX_CHANNEL_FEATURE[channel],
        licensed: this.featureFlags.canUse(INBOX_CHANNEL_FEATURE[channel]),
        enabled: coreEnabled && (channel === 'WEBSITE' ? true : byoEnabled),
        configured,
        missing: readiness?.missing ?? [],
        status: configured ? 'CONNECTED' : 'NOT_CONFIGURED',
        connected: configured,
        accountName:
          channelConnections.find((c) => c.displayName)?.displayName ??
          undefined,
        lastError:
          channelConnections.find((c) => c.lastError)?.lastError ??
          undefined,
        connections: channelConnections.map(connectionView),
      };
    });
  }

  // ── Conversations ────────────────────────────────────────────────────
  async listConversations(query: ListConversationsQueryDto) {
    const licensed = this.licensedChannels();
    if (query.channel) {
      if (!isInboxChannel(query.channel)) {
        throw new BadRequestException('Unknown channel');
      }
      this.assertChannelLicensed(query.channel);
    }
    const page = clampInt(query.page, 1, 1, 100000);
    const limit = clampInt(query.limit, 30, 1, 100);
    const where: Record<string, unknown> = {
      channel: query.channel ? query.channel : { in: licensed },
    };
    if (query.status) where.status = query.status;
    if (query.connectionId) where.connectionId = query.connectionId;
    const assigneeId = query.assignedToUserId ?? query.assigneeId;
    if (assigneeId) where.assignedToUserId = assigneeId;
    if (query.unreadOnly === 'true' || query.unread === true || query.unread === 'true')
      where.unreadCount = { gt: 0 };
    if (query.tagId) where.tags = { some: { tagId: query.tagId } };
    if (query.search) {
      where.OR = [
        { customerName: { contains: query.search, mode: 'insensitive' } },
        { customerPhone: { contains: query.search } },
        {
          lastMessagePreview: {
            contains: query.search,
            mode: 'insensitive',
          },
        },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.inboxConversation.count({ where }),
      this.prisma.inboxConversation.findMany({
        where,
        orderBy: [{ lastMessageAt: 'desc' }, { updatedAt: 'desc' }],
        skip: (page - 1) * limit,
        take: limit,
        include: conversationInclude,
      }),
    ]);
    return {
      items: rows.map(conversationView),
      total,
      page,
      limit,
      licensedChannels: licensed,
    };
  }

  async getConversation(id: string) {
    const row = await this.prisma.inboxConversation.findUnique({
      where: { id },
      include: conversationInclude,
    });
    if (!row) throw new NotFoundException('Conversation not found');
    if (isInboxChannel(row.channel)) this.assertChannelLicensed(row.channel);
    return conversationView(row);
  }

  async listMessages(
    conversationId: string,
    opts: { before?: string; limit?: string; visitorSafe?: boolean } = {},
  ) {
    const conversation = await this.getConversationRow(conversationId);
    if (!opts.visitorSafe && isInboxChannel(conversation.channel)) {
      this.assertChannelLicensed(conversation.channel);
    }
    const limit = clampInt(opts.limit, 50, 1, 200);
    const rows = await this.prisma.inboxMessage.findMany({
      where: {
        conversationId,
        ...(opts.visitorSafe
          ? { direction: { in: ['INBOUND', 'OUTBOUND'] } }
          : {}),
        ...(opts.before
          ? { createdAt: { lt: new Date(opts.before) } }
          : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: { reactions: true },
    });
    return rows.reverse().map(messageView);
  }

  /** Staff reply / internal note. Persists first, then the adapter hook. */
  async sendMessage(
    conversationId: string,
    dto: SendMessageDto,
    senderUserId?: string,
  ) {
    const conversation = await this.getConversationRow(conversationId);
    const channel = conversation.channel as InboxChannel;
    this.assertChannelLicensed(channel);
    if (dto.kind === 'reaction') {
      return this.reactToMessage(conversationId, dto, senderUserId);
    }
    if (!dto.body?.trim()) throw new BadRequestException('body is required');
    const internal = dto.internalNote === true || dto.kind === 'note';
    const now = new Date();
    const replyTo = dto.replyToMessageId
      ? await this.prisma.inboxMessage.findFirst({
          where: { id: dto.replyToMessageId, conversationId },
        })
      : null;
    if (dto.replyToMessageId && !replyTo) {
      throw new BadRequestException('replyToMessageId not in conversation');
    }
    const message = await this.prisma.inboxMessage.create({
      data: {
        conversationId,
        direction: internal ? 'INTERNAL_NOTE' : 'OUTBOUND',
        body: dto.body,
        senderUserId: senderUserId ?? null,
        replyToMessageId: replyTo?.id ?? null,
        quotedBody: replyTo?.body ?? null,
        quotedDirection: replyTo?.direction ?? null,
        status: internal || channel === 'WEBSITE' ? 'RECORDED' : 'QUEUED',
        metadata: (dto.metadata ?? undefined) as never,
      },
      include: { reactions: true },
    });
    const updated = await this.prisma.inboxConversation.update({
      where: { id: conversationId },
      data: {
        lastMessageAt: now,
        lastMessagePreview: preview(dto.body),
        ...(internal
          ? {}
          : {
              firstResponseAt: conversation.firstResponseAt ?? now,
              status:
                conversation.status === 'RESOLVED'
                  ? 'OPEN'
                  : conversation.status,
              resolvedAt:
                conversation.status === 'RESOLVED' ? null : undefined,
            }),
      },
      include: conversationInclude,
    });
    const delivered = internal
      ? message
      : await this.dispatchOutbound(message.id);
    this.events.emitMessageCreated(
      messageView(delivered),
      conversationView(updated),
    );
    return messageView(delivered);
  }

  /** Staff reaction (WS-C long-press picker). Stored on the target
   *  message; provider-side reaction send is not in the WS-B adapter
   *  contract yet, so this is staff-visible only — never faked as sent
   *  to the customer. Empty emoji clears the caller's reaction. */
  private async reactToMessage(
    conversationId: string,
    dto: SendMessageDto,
    senderUserId?: string,
  ) {
    if (!dto.replyToMessageId) {
      throw new BadRequestException('replyToMessageId is required for a reaction');
    }
    const target = await this.prisma.inboxMessage.findFirst({
      where: { id: dto.replyToMessageId, conversationId },
      include: { reactions: true },
    });
    if (!target) throw new BadRequestException('replyToMessageId not in conversation');
    const actorKey = `staff:${senderUserId ?? 'unknown'}`;
    const emoji = (dto.reaction ?? '').trim();
    if (!emoji) {
      await this.prisma.inboxMessageReaction.deleteMany({
        where: { messageId: target.id, actorKey },
      });
    } else {
      await this.prisma.inboxMessageReaction.upsert({
        where: { messageId_actorKey: { messageId: target.id, actorKey } },
        create: {
          messageId: target.id,
          actorType: 'STAFF',
          actorKey,
          actorUserId: senderUserId ?? null,
          emoji,
        },
        update: { emoji, actorUserId: senderUserId ?? null },
      });
    }
    const updated = await this.prisma.inboxMessage.findUnique({
      where: { id: target.id },
      include: { reactions: true },
    });
    const conversation = await this.prisma.inboxConversation.findUnique({
      where: { id: conversationId },
      include: conversationInclude,
    });
    if (conversation) this.events.emitConversationUpdated(conversationView(conversation));
    return messageView(updated);
  }

  async patchConversation(
    id: string,
    dto: PatchConversationDto,
    callerUserId?: string,
  ) {
    const conversation = await this.getConversationRow(id);
    if (isInboxChannel(conversation.channel)) {
      this.assertChannelLicensed(conversation.channel);
    }
    const assignedToUserId = dto.assignToMe
      ? (callerUserId ?? null)
      : dto.assignedToUserId;
    if (dto.assignToMe && !callerUserId) {
      throw new BadRequestException('assignToMe requires a signed-in staff user');
    }
    if (assignedToUserId) {
      const user = await this.prisma.userProfile.findUnique({
        where: { id: assignedToUserId },
        select: { id: true },
      });
      if (!user) throw new BadRequestException('Assignee not found');
    }
    const now = new Date();
    const updated = await this.prisma.$transaction(async (tx) => {
      if (dto.tagNames) {
        const names = [...new Set(dto.tagNames.map((n) => n.trim()).filter(Boolean))].slice(0, 20);
        const tags: { id: string }[] = [];
        for (const name of names) {
          tags.push(
            await tx.inboxTag.upsert({
              where: { name },
              create: { name },
              update: {},
            }),
          );
        }
        await tx.inboxConversationTag.deleteMany({ where: { conversationId: id } });
        if (tags.length) {
          await tx.inboxConversationTag.createMany({
            data: tags.map((tag) => ({ conversationId: id, tagId: tag.id })),
            skipDuplicates: true,
          });
        }
      } else if (dto.tagIds) {
        await tx.inboxConversationTag.deleteMany({
          where: { conversationId: id },
        });
        if (dto.tagIds.length) {
          await tx.inboxConversationTag.createMany({
            data: dto.tagIds.map((tagId) => ({
              conversationId: id,
              tagId,
            })),
            skipDuplicates: true,
          });
        }
      }
      return tx.inboxConversation.update({
        where: { id },
        data: {
          ...(dto.status
            ? {
                status: dto.status,
                resolvedAt: dto.status === 'RESOLVED' ? now : null,
              }
            : {}),
          ...(assignedToUserId !== undefined
            ? { assignedToUserId }
            : {}),
          ...(dto.read
            ? { unreadCount: 0, staffReadThroughAt: now }
            : {}),
        },
        include: conversationInclude,
      });
    });
    const view = conversationView(updated);
    this.events.emitConversationUpdated(view);
    return view;
  }

  // ── Saved replies ────────────────────────────────────────────────────
  listSavedReplies(channel?: string) {
    return this.prisma.inboxSavedReply.findMany({
      where: {
        isActive: true,
        ...(channel ? { OR: [{ channel }, { channel: null }] } : {}),
      },
      orderBy: { title: 'asc' },
    });
  }

  async createSavedReply(dto: SavedReplyDto, userId?: string) {
    try {
      return await this.prisma.inboxSavedReply.create({
        data: { ...dto, shortcut: dto.shortcut?.trim() || null, createdByUserId: userId ?? null },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new BadRequestException('A saved reply with this shortcut already exists');
      }
      throw err;
    }
  }

  async updateSavedReply(id: string, dto: Partial<SavedReplyDto>) {
    await this.assertSavedReply(id);
    try {
      return await this.prisma.inboxSavedReply.update({
        where: { id },
        data: { ...dto, ...(dto.shortcut !== undefined ? { shortcut: dto.shortcut?.trim() || null } : {}) },
      });
    } catch (err) {
      if ((err as { code?: string })?.code === 'P2002') {
        throw new BadRequestException('A saved reply with this shortcut already exists');
      }
      throw err;
    }
  }

  async deleteSavedReply(id: string) {
    await this.assertSavedReply(id);
    await this.prisma.inboxSavedReply.delete({ where: { id } });
    return { deleted: true };
  }

  private async assertSavedReply(id: string) {
    const row = await this.prisma.inboxSavedReply.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!row) throw new NotFoundException('Saved reply not found');
  }

  // ── Stats ────────────────────────────────────────────────────────────
  async stats() {
    const licensed = this.licensedChannels();
    const where = { channel: { in: licensed } };
    const [byStatus, byChannel, unread, resolvedToday, unassigned] = await Promise.all([
      this.prisma.inboxConversation.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.inboxConversation.groupBy({
        by: ['channel'],
        where,
        _count: { _all: true },
        _sum: { unreadCount: true },
      }),
      this.prisma.inboxConversation.aggregate({
        where,
        _sum: { unreadCount: true },
      }),
      this.prisma.inboxConversation.count({
        where: {
          ...where,
          resolvedAt: { gte: startOfDhakaDay(new Date()) },
        },
      }),
      this.prisma.inboxConversation.count({
        where: { ...where, assignedToUserId: null, status: { not: 'RESOLVED' } },
      }),
    ]);
    const statusCounts = Object.fromEntries(
      byStatus.map((r) => [r.status, r._count._all]),
    ) as Record<string, number>;
    return {
      licensedChannels: licensed,
      totalUnread: unread._sum.unreadCount ?? 0,
      // WS-C stats-strip aliases (same numbers, UI field names).
      totalConversations: Object.values(statusCounts).reduce((a, b) => a + b, 0),
      openCount: statusCounts['OPEN'] ?? 0,
      pendingCount: statusCounts['PENDING'] ?? 0,
      resolvedCount: statusCounts['RESOLVED'] ?? 0,
      unreadCount: unread._sum.unreadCount ?? 0,
      unassignedCount: unassigned,
      resolvedToday,
      byStatus: statusCounts,
      byChannel: byChannel.map((r) => ({
        channel: r.channel,
        conversations: r._count._all,
        unread: r._sum.unreadCount ?? 0,
      })),
    };
  }

  // ── Inbound ingest (WS-B seam) ───────────────────────────────────────
  async ingestInbound(
    input: IngestInboundInput,
  ): Promise<IngestInboundResult> {
    this.assertChannelLicensed(input.channel);
    const now = input.sentAt ?? new Date();
    const connection = await this.prisma.inboxChannelConnection.upsert({
      where: {
        channel_externalAccountId: {
          channel: input.channel,
          externalAccountId: input.externalAccountId,
        },
      },
      create: {
        channel: input.channel,
        externalAccountId: input.externalAccountId,
        status: 'NOT_CONFIGURED',
      },
      update: {},
    });
    const contact = await this.prisma.inboxContact.upsert({
      where: {
        connectionId_externalId: {
          connectionId: connection.id,
          externalId: input.contact.externalId,
        },
      },
      create: {
        connectionId: connection.id,
        channel: input.channel,
        externalId: input.contact.externalId,
        name: input.contact.name ?? null,
        phone: input.contact.phone ?? null,
        email: input.contact.email ?? null,
        avatarUrl: input.contact.avatarUrl ?? null,
        lastSeenAt: now,
      },
      update: {
        name: input.contact.name ?? undefined,
        phone: input.contact.phone ?? undefined,
        email: input.contact.email ?? undefined,
        avatarUrl: input.contact.avatarUrl ?? undefined,
        lastSeenAt: now,
      },
    });
    const conversation = await this.prisma.inboxConversation.upsert({
      where: {
        connectionId_externalThreadId: {
          connectionId: connection.id,
          externalThreadId: input.externalThreadId,
        },
      },
      create: {
        connectionId: connection.id,
        contactId: contact.id,
        channel: input.channel,
        externalThreadId: input.externalThreadId,
        customerName: contact.name,
        customerPhone: contact.phone,
        status: 'OPEN',
        lastInboundAt: input.direction === 'OUTBOUND' ? null : now,
      },
      update: {
        contactId: contact.id,
        customerName: contact.name ?? undefined,
        customerPhone: contact.phone ?? undefined,
        ...(input.direction === 'OUTBOUND'
          ? {}
          : { status: 'OPEN', resolvedAt: null, lastInboundAt: now }),
      },
      include: conversationInclude,
    });

    if (input.externalMessageId) {
      const existing = await this.prisma.inboxMessage.findFirst({
        where: {
          conversationId: conversation.id,
          externalMessageId: input.externalMessageId,
        },
        select: { id: true },
      });
      if (existing) {
        return {
          conversationId: conversation.id,
          messageId: existing.id,
          duplicate: true,
        };
      }
    }

    const message = await this.prisma.inboxMessage.create({
      data: {
        conversationId: conversation.id,
        direction: input.direction ?? 'INBOUND',
        body: input.body,
        externalMessageId: input.externalMessageId ?? null,
        status: input.direction === 'OUTBOUND' ? 'SENT' : 'RECEIVED',
        metadata: (input.metadata ?? undefined) as never,
        createdAt: now,
      },
      include: { reactions: true },
    });
    const updated = await this.prisma.inboxConversation.update({
      where: { id: conversation.id },
      data: {
        ...(input.direction === 'OUTBOUND'
          ? {}
          : { unreadCount: { increment: 1 }, lastInboundAt: now }),
        lastMessageAt: now,
        lastMessagePreview: preview(input.body),
      },
      include: conversationInclude,
    });
    this.events.emitMessageCreated(
      messageView(message),
      conversationView(updated),
    );
    if (input.direction !== 'OUTBOUND') {
      await this.maybeAutoReply(updated, input.body).catch((err) =>
        this.logger.warn(`auto-reply failed: ${String(err)}`),
      );
    }
    return {
      conversationId: conversation.id,
      messageId: message.id,
      duplicate: false,
    };
  }

  // ── Outbound dispatch (WS-B seam) ────────────────────────────────────
  /** Sends a persisted QUEUED message through its channel adapter.
   *  Website/internal messages are already RECORDED and returned as-is.
   *  No adapter ⇒ stays QUEUED with lastError (visible, retryable by
   *  WS-B once configured) — never faked as SENT. */
  async dispatchOutbound(messageId: string) {
    const message = await this.prisma.inboxMessage.findUnique({
      where: { id: messageId },
      include: {
        reactions: true,
        replyTo: { select: { externalMessageId: true } },
        conversation: {
          include: { connection: true, contact: true },
        },
      },
    });
    if (!message) throw new NotFoundException('Message not found');
    const channel = message.conversation.channel as InboxChannel;
    if (
      message.direction !== 'OUTBOUND' ||
      channel === 'WEBSITE' ||
      message.status !== 'QUEUED'
    ) {
      return message;
    }
    const adapter = (this.adapters ?? []).find((a) => a.channel === channel);
    if (!adapter) {
      return this.prisma.inboxMessage.update({
        where: { id: messageId },
        data: { lastError: 'adapter_not_configured' },
        include: { reactions: true },
      });
    }
    try {
      const result = await adapter.sendOutbound({
        messageId: message.id,
        conversationId: message.conversationId,
        channel,
        connectionId: message.conversation.connectionId,
        externalAccountId: message.conversation.connection.externalAccountId,
        externalThreadId: message.conversation.externalThreadId,
        contactExternalId: message.conversation.contact?.externalId ?? null,
        body: message.body,
        metadata: (message.metadata as Record<string, unknown>) ?? null,
        replyToExternalMessageId: message.replyTo?.externalMessageId ?? null,
        lastInboundAt: message.conversation.lastInboundAt ?? null,
      });
      return this.prisma.inboxMessage.update({
        where: { id: messageId },
        data: {
          status: result.status ?? 'SENT',
          externalMessageId: result.externalMessageId ?? undefined,
          attempts: { increment: 1 },
          lastError: null,
        },
        include: { reactions: true },
      });
    } catch (err) {
      this.logger.warn(`outbound ${channel} failed: ${String(err)}`);
      return this.prisma.inboxMessage.update({
        where: { id: messageId },
        data: {
          status: 'FAILED',
          attempts: { increment: 1 },
          lastError: String(
            (err as Error)?.message ?? err,
          ).slice(0, 1000),
        },
        include: { reactions: true },
      });
    }
  }

  private async maybeAutoReply(
    conversation: { id: string; channel: string },
    inboundBody: string,
  ): Promise<void> {
    const settings = await this.settings.get();
    if (!settings.autoReplyEnabled) return;
    const rules = await this.prisma.inboxAutoReplyRule.findMany({
      where: {
        isEnabled: true,
        OR: [{ channel: conversation.channel }, { channel: null }],
      },
      orderBy: { createdAt: 'asc' },
    });
    const rule = rules.find((r) =>
      matchAutoReply(r.triggerKeywords, inboundBody),
    );
    if (!rule) return;
    // One auto-reply per rule per conversation per hour — no loops, no spam.
    const recent = await this.prisma.inboxMessage.findFirst({
      where: {
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) },
        metadata: { path: ['autoReplyRuleId'], equals: rule.id },
      },
      select: { id: true },
    });
    if (recent) return;
    const message = await this.prisma.inboxMessage.create({
      data: {
        conversationId: conversation.id,
        direction: 'OUTBOUND',
        body: rule.replyBody,
        status:
          conversation.channel === 'WEBSITE' ? 'RECORDED' : 'QUEUED',
        metadata: { autoReplyRuleId: rule.id } as never,
      },
    });
    const delivered = await this.dispatchOutbound(message.id);
    const updated = await this.prisma.inboxConversation.update({
      where: { id: conversation.id },
      data: {
        lastMessageAt: new Date(),
        lastMessagePreview: preview(rule.replyBody),
      },
      include: conversationInclude,
    });
    this.events.emitMessageCreated(
      messageView(delivered),
      conversationView(updated),
    );
  }

  private async getConversationRow(id: string) {
    const row = await this.prisma.inboxConversation.findUnique({
      where: { id },
    });
    if (!row) throw new NotFoundException('Conversation not found');
    return row;
  }
}

// ── Views (never leak credential fields) ───────────────────────────────
const conversationInclude = {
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
} as const;

export function connectionView(c: Record<string, unknown>) {
  return {
    id: c.id,
    channel: c.channel,
    status: c.status,
    externalAccountId: c.externalAccountId,
    displayName: c.displayName,
    tokenExpiresAt: c.tokenExpiresAt,
    scopes: c.scopes,
    lastError: c.lastError,
    connectedAt: c.connectedAt,
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function conversationView(c: any) {
  return {
    id: c.id,
    channel: c.channel,
    status: c.status,
    connectionId: c.connectionId,
    connection: c.connection ?? null,
    contact: c.contact ?? null,
    externalThreadId: c.externalThreadId,
    customerId: c.customerId,
    customerName: c.customerName,
    customerPhone: c.customerPhone,
    assignedToUserId: c.assignedToUserId,
    // WS-C aliases
    assigneeId: c.assignedToUserId,
    assigneeName: c.assignedTo
      ? [c.assignedTo.firstName, c.assignedTo.lastName].filter(Boolean).join(' ') ||
        c.assignedTo.username
      : undefined,
    accountName: c.connection?.displayName ?? undefined,
    lastInboundAt: c.lastInboundAt ?? null,
    unreadCount: c.unreadCount,
    lastMessageAt: c.lastMessageAt,
    lastMessagePreview: c.lastMessagePreview,
    firstResponseAt: c.firstResponseAt,
    resolvedAt: c.resolvedAt,
    customerReadThroughAt: c.customerReadThroughAt,
    staffReadThroughAt: c.staffReadThroughAt,
    tags: (c.tags ?? []).map((t: any) => t.tag),
    createdAt: c.createdAt,
    updatedAt: c.updatedAt,
  };
}

export function messageView(m: any) {
  return {
    id: m.id,
    conversationId: m.conversationId,
    direction: m.direction,
    body: m.deletedAt ? '' : m.body,
    senderUserId: m.senderUserId,
    replyToMessageId: m.replyToMessageId,
    quotedBody: m.quotedBody,
    quotedDirection: m.quotedDirection,
    externalMessageId: m.externalMessageId,
    clientMessageId:
      (m.metadata as Record<string, unknown> | null)?.['clientMessageId'] ?? null,
    status: m.status,
    attempts: m.attempts,
    lastError: m.lastError,
    metadata: m.metadata,
    mediaStatus: m.mediaStatus,
    editedAt: m.editedAt,
    deletedAt: m.deletedAt,
    reactions: (m.reactions ?? []).map((r: any) => ({
      id: r.id,
      actorType: r.actorType,
      actorKey: r.actorKey,
      emoji: r.emoji,
    })),
    createdAt: m.createdAt,
    updatedAt: m.updatedAt,
  };
}

/** Keyword match: case-insensitive substring; empty keywords never match. */
export function matchAutoReply(keywords: string[], body: string): boolean {
  if (!keywords?.length) return false;
  const haystack = body.toLowerCase();
  return keywords.some(
    (k) => k.trim() !== '' && haystack.includes(k.trim().toLowerCase()),
  );
}

function preview(body: string): string {
  return body.replace(/\s+/g, ' ').trim().slice(0, 200);
}

function clampInt(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  const n = Number.parseInt(value ?? '', 10);
  if (Number.isNaN(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/** UTC instant of Dhaka midnight today (Asia/Dhaka = UTC+6, no DST). */
function startOfDhakaDay(now: Date): Date {
  const dhaka = new Date(now.getTime() + 6 * 60 * 60 * 1000);
  dhaka.setUTCHours(0, 0, 0, 0);
  return new Date(dhaka.getTime() - 6 * 60 * 60 * 1000);
}
