/**
 * Unified Inbox (Phase 6, M1) — shared constants.
 *
 * Channel/status/direction are plain strings validated here (MT parity:
 * InboxChannelConnection.channel etc. are strings, not Prisma enums, so a
 * future channel needs no enum migration).
 *
 * Licence model (Boss 2026-12-16): add-on, BYO only, no central relay.
 * `admin_unified_inbox` gates the whole module; each channel additionally
 * needs its micro key (all already in license-types, defaultOpen:false).
 * WEBSITE maps to `inbox_website_chat`; the storefront widget surface is
 * additionally `storefront_live_chat` (WS-D visibility), the API itself
 * checks only the channel micro so a licensed website channel is never
 * double-gated by a surface key.
 */
export const INBOX_CHANNELS = [
  'WEBSITE',
  'MESSENGER',
  'INSTAGRAM',
  'WHATSAPP',
  'TIKTOK',
] as const;
export type InboxChannel = (typeof INBOX_CHANNELS)[number];

export const INBOX_CHANNEL_FEATURE: Record<InboxChannel, string> = {
  WEBSITE: 'inbox_website_chat',
  MESSENGER: 'inbox_facebook',
  INSTAGRAM: 'inbox_instagram',
  WHATSAPP: 'inbox_whatsapp',
  TIKTOK: 'inbox_tiktok',
};

export const INBOX_FEATURE = 'admin_unified_inbox';

export function isInboxChannel(value: unknown): value is InboxChannel {
  return (
    typeof value === 'string' &&
    (INBOX_CHANNELS as readonly string[]).includes(value)
  );
}

export const INBOX_CONVERSATION_STATUSES = [
  'OPEN',
  'PENDING',
  'RESOLVED',
] as const;
export type InboxConversationStatus =
  (typeof INBOX_CONVERSATION_STATUSES)[number];

export const INBOX_DIRECTIONS = [
  'INBOUND',
  'OUTBOUND',
  'INTERNAL_NOTE',
] as const;
export type InboxDirection = (typeof INBOX_DIRECTIONS)[number];

/** RECEIVED inbound; QUEUED awaiting adapter; SENT/DELIVERED/READ provider
 *  lifecycle; RECORDED website/internal (no provider); FAILED send error. */
export const INBOX_MESSAGE_STATUSES = [
  'RECEIVED',
  'QUEUED',
  'SENT',
  'DELIVERED',
  'READ',
  'RECORDED',
  'FAILED',
] as const;

export const INBOX_CONNECTION_STATUSES = [
  'NOT_CONFIGURED',
  'CONNECTED',
  'DISCONNECTED',
  'ERROR',
] as const;

/** Fixed externalAccountId of the single website-chat connection. */
export const WEBSITE_EXTERNAL_ACCOUNT_ID = 'website';

/** SystemSetting key for non-secret inbox settings (WS-A core). BYO
 *  provider credentials are WS-B's, under separate `inbox.byo.*` keys —
 *  never in this blob, never returned by GET /inbox/settings. */
export const INBOX_SETTINGS_KEY = 'inbox.settings';

export const INBOX_NAMESPACE = '/inbox';
export const INBOX_SOCKET_PATH = '/api/socket.io';
export const INBOX_ADMIN_ROOM = 'inbox:admin';
export const inboxConversationRoom = (conversationId: string) =>
  `inbox:conversation:${conversationId}`;

export const INBOX_EVENTS = {
  messageCreated: 'message.created',
  conversationUpdated: 'conversation.updated',
} as const;
