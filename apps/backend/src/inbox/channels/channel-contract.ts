/**
 * Phase 6 WS-B shared contract with WS-A (backend core + schema).
 *
 * WS-A owns conversations/messages persistence and MUST provide a
 * provider bound to INBOX_CORE_INGEST implementing InboxCoreIngest.
 * WS-B (this folder) owns provider adapters, webhooks and BYO config
 * and never touches inbox tables directly.
 *
 * Dedupe authority is the DB: WS-A schema needs a unique constraint
 * on (channel, externalMessageId) for messages (and ideally
 * providerEventId). The in-process cache here is only a fast path for
 * Meta's at-least-once redelivery within one process; a duplicate
 * that slips past it must still collapse in ingestInbound().
 */
export const INBOX_CHANNELS = [
  'WEBSITE',
  'MESSENGER',
  'INSTAGRAM',
  'WHATSAPP',
  'TIKTOK',
] as const;
export type InboxChannel = (typeof INBOX_CHANNELS)[number];

export const INBOX_CORE_INGEST = 'INBOX_CORE_INGEST';

export interface InboundMessageEvent {
  channel: InboxChannel;
  /** Page id / IG account id / WhatsApp phone-number-id the event hit. */
  externalAccountId: string;
  /** PSID / IGSID / wa_id (digits, no '+') / website visitor thread id. */
  externalThreadId: string;
  externalMessageId: string;
  /** Stable dedupe key, e.g. `MESSENGER:<mid>`. */
  providerEventId: string;
  body: string;
  direction: 'INBOUND' | 'OUTBOUND';
  providerTimestamp: Date | null;
  customerName?: string | null;
  customerPhone?: string | null;
  replyToExternalMessageId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface InboxCoreIngest {
  /** Idempotent on (channel, externalMessageId). */
  ingestInbound(event: InboundMessageEvent): Promise<void>;
  ingestStatus?(
    channel: InboxChannel,
    externalMessageId: string,
    status: 'SENT' | 'DELIVERED' | 'READ' | 'PLAYED' | 'FAILED',
    error?: string,
  ): Promise<void>;
  ingestReaction?(event: {
    channel: InboxChannel;
    externalAccountId: string;
    externalThreadId: string;
    targetExternalMessageId: string;
    emoji: string;
    actorKey: string;
  }): Promise<void>;
  ingestReadWatermark?(event: {
    channel: InboxChannel;
    externalAccountId: string;
    externalThreadId: string;
    watermark: Date | null;
    seenExternalMessageId: string | null;
  }): Promise<void>;
}

export interface OutboundSendInput {
  channel: InboxChannel;
  /** PSID / IGSID / recipient phone (E.164 or digits). */
  recipientId: string;
  /** Messenger: which configured Page sends. Defaults to first page. */
  externalAccountId?: string | null;
  text?: string | null;
  attachment?: { kind: 'image' | 'video' | 'audio' | 'file'; url: string } | null;
  replyToExternalMessageId?: string | null;
  /** Last inbound from this customer; drives the 24h window check. */
  lastInboundAt?: Date | string | null;
  /** Messenger/Instagram only: staff manual reply, HUMAN_AGENT tag ≤7d. */
  humanAgent?: boolean;
  /** WhatsApp template send (required outside the 24h window). */
  template?: {
    name: string;
    languageCode: string;
    bodyParameters?: string[];
  } | null;
}

export interface OutboundSendResult {
  externalMessageId: string;
  channel: InboxChannel;
}

export class ChannelNotConfiguredError extends Error {
  readonly code = 'CHANNEL_NOT_CONFIGURED';
  constructor(readonly channel: InboxChannel) {
    super(
      `${channel} is not configured. Add the client's own provider credentials in Inbox settings first.`,
    );
  }
}

export class ChannelWindowClosedError extends Error {
  readonly code = 'WINDOW_CLOSED';
  constructor(
    readonly channel: InboxChannel,
    readonly templateFallback: {
      required: boolean;
      defaultTemplateName: string | null;
      defaultTemplateLanguage: string | null;
    } | null,
  ) {
    super(
      channel === 'WHATSAPP'
        ? 'WhatsApp 24-hour customer service window is closed. Send an approved template message instead; the customer reply reopens the window.'
        : 'The 24-hour messaging window is closed. The customer must message again before a reply can be sent.',
    );
  }
}

export class ChannelProviderError extends Error {
  constructor(
    message: string,
    readonly providerCode: number | null,
    readonly retryable: boolean,
    readonly kind:
      | 'window_closed'
      | 'template'
      | 'auth'
      | 'rate_limit'
      | 'provider' = 'provider',
  ) {
    super(message);
  }
}

export const WINDOW_MS = 24 * 60 * 60 * 1000;
export const HUMAN_AGENT_WINDOW_MS = 7 * WINDOW_MS;

export function isWithinWindow(
  lastInboundAt: Date | string | null | undefined,
  now: Date = new Date(),
  windowMs: number = WINDOW_MS,
): boolean {
  if (!lastInboundAt) return false;
  const t = new Date(lastInboundAt).getTime();
  return Number.isFinite(t) && now.getTime() - t < windowMs && t <= now.getTime();
}

/** Bounded FIFO dedupe cache for webhook redeliveries (fast path only). */
export class WebhookDedupeCache {
  private readonly seen = new Map<string, true>();
  constructor(private readonly maxEntries = 5000) {}
  /** Returns true if already seen (duplicate), else records and returns false. */
  checkAndRecord(key: string): boolean {
    if (!key) return false;
    if (this.seen.has(key)) return true;
    this.seen.set(key, true);
    if (this.seen.size > this.maxEntries) {
      const oldest = this.seen.keys().next().value;
      if (oldest !== undefined) this.seen.delete(oldest);
    }
    return false;
  }
  /** Undo a record after a failed ingest so Meta redelivery retries. */
  forget(key: string): void {
    this.seen.delete(key);
  }
  get size(): number {
    return this.seen.size;
  }
}
