import type { InboxChannel } from './inbox.constants';

/**
 * WS-A ⇄ WS-B contract (Phase 6). WS-B owns channel adapters, webhooks
 * (GET/POST /inbox/webhooks/meta, /inbox/webhooks/whatsapp) and BYO
 * credential settings. WS-A core owns persistence, admin/website APIs and
 * realtime. The seam is exactly two directions:
 *
 *  INBOUND  — WS-B webhook handlers normalise provider payloads and call
 *             `InboxService.ingestInbound(input)`. Core upserts
 *             connection/contact/conversation, dedupes on
 *             (conversationId, externalMessageId), bumps unread/preview,
 *             runs auto-reply rules and emits realtime events.
 *             Throws ForbiddenException({code:'channel_not_licensed'})
 *             when the channel micro is not licensed — WS-B must still
 *             ack the provider webhook (200) and drop, never retry-loop.
 *  OUTBOUND — core persists the staff reply first (QUEUED), then calls
 *             the registered adapter's `sendOutbound(message)`. WS-B
 *             registers adapters via the INBOX_CHANNEL_ADAPTERS provider
 *             token (array). No adapter / adapter throw ⇒ message stays
 *             QUEUED/FAILED with lastError, never lost, never faked SENT.
 *             WEBSITE and INTERNAL_NOTE never reach an adapter.
 */

export interface IngestInboundInput {
  channel: InboxChannel;
  /** Provider account id (Page id, IG id, WABA phone-number id, TikTok
   *  account id). Must match an InboxChannelConnection WS-B created, or
   *  core creates a NOT_CONFIGURED row so nothing is silently dropped. */
  externalAccountId: string;
  /** Provider thread/conversation id (PSID-scoped thread, wa_id, …). */
  externalThreadId: string;
  /** Provider message id for dedupe; omit only if provider has none. */
  externalMessageId?: string;
  body: string;
  contact: {
    externalId: string;
    name?: string;
    phone?: string;
    email?: string;
    avatarUrl?: string;
  };
  /** Attachment/media descriptors etc. Stored verbatim in message.metadata. */
  metadata?: Record<string, unknown>;
  /** OUTBOUND = provider echo of a staff reply sent outside EcoMate
   *  (e.g. Page inbox app); recorded, never unread/auto-replied. */
  direction?: 'INBOUND' | 'OUTBOUND';
  /** Provider timestamp; defaults to now. */
  sentAt?: Date;
}

export interface IngestInboundResult {
  conversationId: string;
  messageId: string;
  /** True when externalMessageId already existed (webhook redelivery). */
  duplicate: boolean;
}

export interface OutboundMessage {
  messageId: string;
  conversationId: string;
  channel: InboxChannel;
  connectionId: string;
  externalAccountId: string | null;
  externalThreadId: string;
  contactExternalId: string | null;
  body: string;
  metadata: Record<string, unknown> | null;
  replyToExternalMessageId: string | null;
  /** Last customer inbound; drives the 24h window check in adapters. */
  lastInboundAt: Date | null;
}

export interface OutboundResult {
  externalMessageId?: string;
  /** SENT (default) | DELIVERED | READ when the provider confirms more. */
  status?: 'SENT' | 'DELIVERED' | 'READ';
}

export interface InboxChannelAdapter {
  readonly channel: InboxChannel;
  sendOutbound(message: OutboundMessage): Promise<OutboundResult>;
}

/** Provider token: WS-B supplies InboxChannelAdapter[] here. Default []. */
export const INBOX_CHANNEL_ADAPTERS = 'INBOX_CHANNEL_ADAPTERS';

/** Non-secret core settings (GET/PUT /inbox/settings). BYO credentials
 *  are NOT part of this shape (WS-B, separate keys/endpoints). */
export interface InboxSettings {
  websiteChatEnabled: boolean;
  greetingMessage: string;
  awayMessage: string;
  autoReplyEnabled: boolean;
  /** Per-channel on/off switch on top of licence + connection status.
   *  Absent = enabled. */
  channelEnabled: Partial<Record<InboxChannel, boolean>>;
}

export const DEFAULT_INBOX_SETTINGS: InboxSettings = {
  websiteChatEnabled: false,
  greetingMessage: '',
  awayMessage: '',
  autoReplyEnabled: false,
  channelEnabled: {},
};
