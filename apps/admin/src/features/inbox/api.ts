import { apiClient } from '@/lib/api-client'

/**
 * Unified Inbox (Phase 6, BYO) — admin API client.
 *
 * Shared contract (WS-A/WS-B):
 *   GET    /inbox/conversations            ?channel&status&search&unread&assigneeId&page
 *   GET    /inbox/conversations/:id/messages
 *   POST   /inbox/conversations/:id/messages   { body, kind? }
 *   PATCH  /inbox/conversations/:id            { status?, assigneeId?, tags?, read? }
 *   GET    /inbox/channels
 *   GET/PUT /inbox/settings
 *   CRUD   /inbox/saved-replies
 *   GET    /inbox/stats
 * Realtime: Socket.IO namespace `/inbox` (path `/api/socket.io`, 60s
 * ticket auth), events `message.created` and `conversation.updated`.
 * Loaded via dynamic import (caught) with polling as fallback.
 *
 * BYO only: the client connects their OWN Meta app / WhatsApp number.
 * There is no EcoMate central app or relay. Secrets are write-only —
 * the API returns has* booleans, blank on save keeps the stored secret.
 *
 * Responses are normalised defensively (bare array, `{ items }`,
 * `{ data }` envelopes, a few field aliases) so a minor backend naming
 * difference does not blank the workspace.
 */

export const INBOX_FEATURE = 'admin_unified_inbox'

export const INBOX_CHANNELS = [
  'MESSENGER',
  'INSTAGRAM',
  'WHATSAPP',
  'TIKTOK',
  'WEBSITE',
] as const

export type InboxChannel = (typeof INBOX_CHANNELS)[number]

/** Per-channel licence micro keys (catalogue group J, defaultOpen:false). */
export const INBOX_CHANNEL_FEATURES: Record<InboxChannel, string> = {
  MESSENGER: 'inbox_facebook',
  INSTAGRAM: 'inbox_instagram',
  WHATSAPP: 'inbox_whatsapp',
  TIKTOK: 'inbox_tiktok',
  WEBSITE: 'inbox_website_chat',
}

export const CHANNEL_LABELS: Record<InboxChannel, string> = {
  MESSENGER: 'Messenger',
  INSTAGRAM: 'Instagram',
  WHATSAPP: 'WhatsApp',
  TIKTOK: 'TikTok',
  WEBSITE: 'Website',
}

/** Brand colours for channel badges/chips (ST identity, not MT pink panel). */
export const CHANNEL_COLORS: Record<InboxChannel, string> = {
  MESSENGER: '#0084FF',
  INSTAGRAM: '#E1306C',
  WHATSAPP: '#25D366',
  TIKTOK: '#FE2C55',
  WEBSITE: '#1446CB',
}

export const CONVERSATION_STATUSES = ['OPEN', 'PENDING', 'RESOLVED'] as const
export type ConversationStatus = (typeof CONVERSATION_STATUSES)[number]

export const STATUS_LABELS: Record<ConversationStatus, string> = {
  OPEN: 'Open',
  PENDING: 'Pending',
  RESOLVED: 'Resolved',
}

export interface Conversation {
  id: string
  channel: InboxChannel | string
  status: string
  customerName: string
  customerPhone?: string
  accountName?: string
  lastMessagePreview?: string
  lastMessageAt?: string
  unreadCount: number
  assigneeId?: string | null
  assigneeName?: string
  tags: string[]
}

export interface MessageReaction {
  emoji: string
  actorType?: string | null
  actorUserId?: string | null
}

export const REACTION_EMOJIS = ['❤️', '👍', '😂', '😮', '😢', '🙏'] as const

export interface InboxMessage {
  id: string
  body: string
  /** inbound = from customer, reply = sent to customer, note = internal. */
  kind: 'inbound' | 'reply' | 'note' | string
  senderName?: string
  createdAt?: string
  status?: string
  lastError?: string | null
  reactions?: MessageReaction[]
  attachmentUrl?: string | null
}

export interface ChannelState {
  channel: InboxChannel | string
  status: string
  connected: boolean
  enabled: boolean
  configured: boolean
  accountName?: string
  lastError?: string
}

export interface InboxStats {
  totalConversations?: number
  openCount?: number
  pendingCount?: number
  resolvedCount?: number
  unreadCount?: number
  unassignedCount?: number
  byChannel?: Record<string, number>
}

export interface SavedReply {
  id: string
  title: string
  body: string
  shortcut?: string
}

export interface InboxSettings {
  meta: {
    appId: string
    hasAppSecret: boolean
    pageId: string
    hasPageAccessToken: boolean
    instagramAccountId: string
  }
  whatsapp: {
    wabaId: string
    phoneNumberId: string
    hasAccessToken: boolean
  }
  /** channel -> enabled (config-gated: hidden in inbox when off/unconfigured) */
  channels: Record<string, boolean>
  webhookUrl: string
  verifyToken: string
}

export interface InboxSettingsUpdate {
  meta: {
    appId: string
    appSecret?: string
    pageId: string
    pageAccessToken?: string
    instagramAccountId: string
  }
  whatsapp: {
    wabaId: string
    phoneNumberId: string
    accessToken?: string
  }
  channels: Record<string, boolean>
}

// ---------------------------------------------------------------------------
// Normalisation
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>

const asRecord = (v: unknown): Raw =>
  v && typeof v === 'object' ? (v as Raw) : {}

const str = (v: unknown): string | undefined =>
  typeof v === 'string' && v.length > 0 ? v : undefined

export function unwrapList(payload: unknown): Raw[] {
  if (Array.isArray(payload)) return payload.map(asRecord)
  const r = asRecord(payload)
  for (const key of ['items', 'data', 'conversations', 'messages', 'channels', 'savedReplies', 'results']) {
    const v = r[key]
    if (Array.isArray(v)) return v.map(asRecord)
    if (v && typeof v === 'object') {
      const nested = unwrapList(v)
      if (nested.length) return nested
    }
  }
  return []
}

function unwrapObject(payload: unknown): Raw {
  const r = asRecord(payload)
  const data = r.data
  return data && typeof data === 'object' && !Array.isArray(data)
    ? { ...r, ...(data as Raw) }
    : r
}

export function normalizeChannel(raw: unknown): string {
  const v = String(raw ?? '').toUpperCase()
  if (v === 'FACEBOOK' || v === 'FB') return 'MESSENGER'
  if (v === 'IG') return 'INSTAGRAM'
  if (v === 'WA') return 'WHATSAPP'
  if (v === 'WEB' || v === 'WEBSITE_CHAT' || v === 'LIVE_CHAT') return 'WEBSITE'
  return v
}

export function normalizeConversation(input: unknown): Conversation {
  const r = asRecord(input)
  const customer = asRecord(r.customer ?? r.contact)
  const assignee = asRecord(r.assignee ?? r.assignedTo)
  const tags = Array.isArray(r.tags)
    ? r.tags.map((t) => (typeof t === 'string' ? t : str(asRecord(t).name) ?? '')).filter(Boolean)
    : []
  return {
    id: String(r.id ?? ''),
    channel: normalizeChannel(r.channel ?? r.platform),
    status: String(r.status ?? 'OPEN').toUpperCase(),
    customerName:
      str(r.customerName) ?? str(customer.name) ?? str(r.name) ?? str(r.title) ?? 'Customer',
    customerPhone: str(r.customerPhone) ?? str(customer.phone),
    accountName: str(r.accountName) ?? str(r.connectionName),
    lastMessagePreview: str(r.lastMessagePreview) ?? str(r.preview) ?? str(r.lastMessage),
    lastMessageAt: str(r.lastMessageAt) ?? str(r.updatedAt) ?? str(r.createdAt),
    unreadCount: typeof r.unreadCount === 'number' ? r.unreadCount : r.unread ? 1 : 0,
    assigneeId: (str(r.assigneeId) ?? str(r.assignedToUserId) ?? str(assignee.id) ?? null) as string | null,
    assigneeName: str(r.assigneeName) ?? str(assignee.name),
    tags,
  }
}

export function normalizeMessage(input: unknown): InboxMessage {
  const r = asRecord(input)
  const direction = String(r.direction ?? '').toUpperCase()
  const kind =
    str(r.kind) ??
    (direction === 'INBOUND' || direction === 'IN' || r.fromCustomer
      ? 'inbound'
      : direction === 'NOTE' || direction === 'INTERNAL_NOTE' || r.isNote
        ? 'note'
        : 'reply')
  const attachment = asRecord(r.attachment)
  return {
    id: String(r.id ?? ''),
    body: str(r.body) ?? str(r.text) ?? str(r.content) ?? '',
    kind,
    senderName: str(r.senderName) ?? str(asRecord(r.sender).name),
    createdAt: str(r.createdAt) ?? str(r.sentAt),
    status: str(r.status),
    lastError: str(r.lastError) ?? str(r.error) ?? null,
    reactions: Array.isArray(r.reactions)
      ? r.reactions.map((x) => {
          const rx = asRecord(x)
          return {
            emoji: String(rx.emoji ?? ''),
            actorType: str(rx.actorType) ?? null,
            actorUserId: str(rx.actorUserId) ?? null,
          }
        }).filter((x) => x.emoji)
      : undefined,
    attachmentUrl: str(r.attachmentUrl) ?? str(attachment.url) ?? null,
  }
}

export function normalizeChannelState(input: unknown): ChannelState {
  const r = asRecord(input)
  const status = String(r.status ?? '').toLowerCase()
  return {
    channel: normalizeChannel(r.channel ?? r.platform ?? r.key),
    status,
    connected: r.connected === true || status === 'connected' || status === 'active',
    enabled: r.enabled !== false,
    configured:
      r.configured === true || r.connected === true || status === 'connected' || status === 'configured',
    accountName: str(r.accountName) ?? str(r.displayName) ?? str(r.name),
    lastError: str(r.lastError) ?? str(r.error),
  }
}

export function normalizeSettings(payload: unknown): InboxSettings {
  const r = unwrapObject(payload)
  const meta = { ...asRecord(r.meta), ...asRecord(r.facebook) }
  const wa = { ...asRecord(r.whatsapp), ...asRecord(r.waba) }
  const channels: Record<string, boolean> = {}
  const rawChannels = r.channels
  if (Array.isArray(rawChannels)) {
    for (const c of rawChannels) {
      const rec = asRecord(c)
      channels[normalizeChannel(rec.channel ?? rec.key).toLowerCase()] = rec.enabled !== false
    }
  } else if (rawChannels && typeof rawChannels === 'object') {
    for (const [k, v] of Object.entries(rawChannels as Raw)) {
      channels[normalizeChannel(k).toLowerCase()] =
        typeof v === 'boolean' ? v : asRecord(v).enabled !== false
    }
  }
  if (Array.isArray(r.enabledChannels)) {
    for (const c of r.enabledChannels) channels[normalizeChannel(c).toLowerCase()] = true
  }
  return {
    meta: {
      appId: str(meta.appId) ?? str(r.metaAppId) ?? '',
      hasAppSecret: meta.hasAppSecret === true || Boolean(str(meta.appSecretMasked)),
      pageId: str(meta.pageId) ?? '',
      hasPageAccessToken:
        meta.hasPageAccessToken === true || Boolean(str(meta.pageAccessTokenMasked)),
      instagramAccountId: str(meta.instagramAccountId) ?? str(meta.igAccountId) ?? '',
    },
    whatsapp: {
      wabaId: str(wa.wabaId) ?? str(wa.businessAccountId) ?? '',
      phoneNumberId: str(wa.phoneNumberId) ?? '',
      hasAccessToken: wa.hasAccessToken === true || Boolean(str(wa.accessTokenMasked)),
    },
    channels,
    webhookUrl: str(r.webhookUrl) ?? str(asRecord(r.webhook).url) ?? '',
    verifyToken: str(r.verifyToken) ?? str(asRecord(r.webhook).verifyToken) ?? '',
  }
}

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

export interface ConversationFilters {
  channel?: string
  status?: string
  search?: string
  unread?: boolean
  assigneeId?: string
  page?: number
}

export const inboxApi = {
  conversations: (filters: ConversationFilters = {}) =>
    apiClient
      .get('/inbox/conversations', {
        params: {
          channel: filters.channel || undefined,
          status: filters.status || undefined,
          search: filters.search || undefined,
          unreadOnly: filters.unread ? 'true' : undefined,
          assignedToUserId: filters.assigneeId || undefined,
          page: filters.page,
        },
      })
      .then((r: { data: unknown }) => unwrapList(r.data).map(normalizeConversation)),

  messages: (conversationId: string) =>
    apiClient
      .get(`/inbox/conversations/${conversationId}/messages`)
      .then((r: { data: unknown }) => unwrapList(r.data).map(normalizeMessage)),

  sendMessage: (conversationId: string, body: string, kind: 'reply' | 'note' = 'reply') =>
    apiClient
      .post(`/inbox/conversations/${conversationId}/messages`, {
        body,
        kind,
        internalNote: kind === 'note',
      })
      .then((r: { data: unknown }) => normalizeMessage(unwrapObject(r.data))),

  /**
   * Reaction via the messages endpoint (kind:'reaction'). The shared
   * contract has no dedicated react endpoint — WS-A to confirm support;
   * callers surface a friendly error when the backend rejects it, and an
   * empty body means nothing can be delivered to the customer as text.
   */
  react: (conversationId: string, messageId: string, emoji: string) =>
    apiClient.post(`/inbox/conversations/${conversationId}/messages`, {
      body: '',
      kind: 'reaction',
      reaction: emoji,
      replyToMessageId: messageId,
    }),

  patchConversation: (
    conversationId: string,
    patch: {
      status?: string
      assigneeId?: string | null
      assignToMe?: boolean
      tags?: string[]
      read?: boolean
    },
  ) =>
    apiClient
      .patch(`/inbox/conversations/${conversationId}`, {
        ...(patch.status !== undefined ? { status: patch.status } : {}),
        // Backend field names; assignToMe lets the server resolve the
        // caller's profile id (no client id-space guessing).
        ...(patch.assignToMe
          ? { assignToMe: true }
          : patch.assigneeId !== undefined
            ? { assignedToUserId: patch.assigneeId }
            : {}),
        ...(patch.tags !== undefined ? { tagNames: patch.tags } : {}),
        ...(patch.read !== undefined ? { read: patch.read } : {}),
      })
      .then((r: { data: unknown }) => normalizeConversation(unwrapObject(r.data))),

  channels: () =>
    apiClient
      .get('/inbox/channels')
      .then((r: { data: unknown }) => unwrapList(r.data).map(normalizeChannelState)),

  stats: () =>
    apiClient.get('/inbox/stats').then((r: { data: unknown }) => {
      const s = unwrapObject(r.data)
      const num = (v: unknown) => (typeof v === 'number' ? v : undefined)
      return {
        totalConversations: num(s.totalConversations) ?? num(s.total),
        openCount: num(s.openCount) ?? num(s.open),
        pendingCount: num(s.pendingCount) ?? num(s.pending),
        resolvedCount: num(s.resolvedCount) ?? num(s.resolved),
        unreadCount: num(s.unreadCount) ?? num(s.unread),
        unassignedCount: num(s.unassignedCount) ?? num(s.unassigned),
        byChannel:
          s.byChannel && !Array.isArray(s.byChannel)
            ? (s.byChannel as Record<string, number>)
            : undefined,
      } satisfies InboxStats
    }),

  settings: {
    get: () =>
      apiClient.get('/inbox/settings').then((r: { data: unknown }) => normalizeSettings(r.data)),
    update: (payload: InboxSettingsUpdate) =>
      apiClient
        .put('/inbox/settings', payload)
        .then((r: { data: unknown }) => normalizeSettings(r.data)),
  },

  savedReplies: {
    list: () =>
      apiClient.get('/inbox/saved-replies').then((r: { data: unknown }) =>
        unwrapList(r.data).map((x) => ({
          id: String(x.id ?? ''),
          title: str(x.title) ?? str(x.name) ?? '',
          body: str(x.body) ?? str(x.text) ?? '',
          shortcut: str(x.shortcut),
        })) satisfies SavedReply[],
      ),
    create: (input: { title: string; body: string; shortcut?: string }) =>
      apiClient.post('/inbox/saved-replies', input),
    update: (id: string, input: { title: string; body: string; shortcut?: string }) =>
      apiClient.patch(`/inbox/saved-replies/${id}`, input),
    remove: (id: string) => apiClient.delete(`/inbox/saved-replies/${id}`),
  },
}

export function inboxErrorMessage(error: unknown, fallback: string): string {
  const r = asRecord(error)
  const response = asRecord(r.response)
  const data = asRecord(response.data)
  return str(data.message) ?? str(r.message) ?? fallback
}

// ---------------------------------------------------------------------------
// Realtime (optional socket.io-client) + polling fallback
// ---------------------------------------------------------------------------

export interface InboxRealtimeEvent {
  type: 'message.created' | 'conversation.updated'
  conversationId?: string
  message?: InboxMessage
  conversation?: Conversation
}

type SocketLike = {
  on: (event: string, handler: (payload: unknown) => void) => void
  disconnect: () => void
}

/**
 * Subscribe to `/inbox` realtime events when socket.io-client is present.
 * Returns a cleanup function and reports via `onStatus` whether realtime
 * connected — when it cannot (dependency absent, socket error), callers
 * keep polling. Never throws.
 */
export function subscribeInboxRealtime(
  onEvent: (event: InboxRealtimeEvent) => void,
  onStatus: (connected: boolean) => void,
): () => void {
  let socket: SocketLike | null = null
  let cancelled = false

  const specifier = 'socket.io-client'
  import(/* @vite-ignore */ specifier)
    .then((mod: { io?: (url: string, opts: Record<string, unknown>) => SocketLike }) => {
      if (cancelled || typeof mod.io !== 'function') {
        onStatus(false)
        return
      }
      const base = (import.meta.env.VITE_API_URL as string | undefined) ?? ''
      const origin = base ? new URL(base, window.location.origin).origin : window.location.origin
      socket = mod.io(`${origin}/inbox`, {
        path: '/api/socket.io',
        withCredentials: true,
        transports: ['websocket', 'polling'],
        // Gateway auth is a 60s ticket from the guarded HTTP endpoint;
        // the auth callback re-mints on every (re)connect.
        auth: (cb: (data: Record<string, unknown>) => void) => {
          apiClient
            .get('/inbox/realtime/ticket')
            .then((r: { data: { ticket?: string } }) => cb({ ticket: r.data?.ticket ?? '' }))
            .catch(() => cb({ ticket: '' }))
        },
      })
      socket.on('connect', () => onStatus(true))
      socket.on('disconnect', () => onStatus(false))
      socket.on('connect_error', () => onStatus(false))
      socket.on('message.created', (payload) => {
        const r = unwrapObject(payload)
        onEvent({
          type: 'message.created',
          conversationId:
            str(r.conversationId) ??
            str(asRecord(r.message).conversationId) ??
            str(asRecord(r.conversation).id),
          message: r.message ? normalizeMessage(r.message) : undefined,
        })
      })
      socket.on('conversation.updated', (payload) => {
        const r = unwrapObject(payload)
        onEvent({
          type: 'conversation.updated',
          conversationId: str(r.conversationId) ?? str(asRecord(r.conversation).id),
          conversation: r.conversation ? normalizeConversation(r.conversation) : undefined,
        })
      })
    })
    .catch(() => onStatus(false))

  return () => {
    cancelled = true
    socket?.disconnect()
  }
}
