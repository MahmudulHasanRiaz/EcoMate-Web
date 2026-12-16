import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/api-client', () => ({
  apiClient: {
    get: vi.fn(),
    post: vi.fn(),
    patch: vi.fn(),
    put: vi.fn(),
    delete: vi.fn(),
  },
}))

import {
  INBOX_CHANNEL_FEATURES,
  normalizeChannel,
  normalizeChannelState,
  normalizeConversation,
  normalizeMessage,
  normalizeSettings,
  unwrapList,
} from './api'

describe('inbox normalisation', () => {
  it('unwraps bare, items and data envelopes', () => {
    expect(unwrapList([{ id: '1' }])).toHaveLength(1)
    expect(unwrapList({ items: [{ id: '1' }] })).toHaveLength(1)
    expect(unwrapList({ data: [{ id: '1' }] })).toHaveLength(1)
    expect(unwrapList(null)).toEqual([])
    expect(unwrapList({})).toEqual([])
  })

  it('maps channel aliases to canonical channels', () => {
    expect(normalizeChannel('facebook')).toBe('MESSENGER')
    expect(normalizeChannel('IG')).toBe('INSTAGRAM')
    expect(normalizeChannel('whatsapp')).toBe('WHATSAPP')
    expect(normalizeChannel('website_chat')).toBe('WEBSITE')
  })

  it('normalises a conversation with nested customer/assignee/tags', () => {
    const c = normalizeConversation({
      id: 'c1',
      channel: 'whatsapp',
      status: 'open',
      customer: { name: 'Ayesha', phone: '+8801700000000' },
      assignee: { id: 'u1', name: 'Staff One' },
      tags: ['vip', { name: 'cod' }],
      unreadCount: 3,
      lastMessagePreview: 'Hello',
    })
    expect(c).toMatchObject({
      id: 'c1',
      channel: 'WHATSAPP',
      status: 'OPEN',
      customerName: 'Ayesha',
      assigneeId: 'u1',
      assigneeName: 'Staff One',
      tags: ['vip', 'cod'],
      unreadCount: 3,
    })
  })

  it('never leaves a conversation nameless', () => {
    expect(normalizeConversation({ id: 'x' }).customerName).toBe('Customer')
  })

  it('normalises message direction into kind', () => {
    expect(normalizeMessage({ id: '1', body: 'hi', direction: 'INBOUND' }).kind).toBe('inbound')
    expect(normalizeMessage({ id: '2', text: 'yo', direction: 'OUTBOUND' }).kind).toBe('reply')
    expect(normalizeMessage({ id: '3', body: 'n', kind: 'note' }).kind).toBe('note')
  })

  it('treats only connected/configured channels as configured', () => {
    expect(normalizeChannelState({ channel: 'MESSENGER', status: 'connected' })).toMatchObject({
      connected: true,
      configured: true,
      enabled: true,
    })
    expect(normalizeChannelState({ channel: 'TIKTOK', status: 'not_configured' })).toMatchObject({
      connected: false,
      configured: false,
    })
  })

  it('normalises BYO settings with masked secrets and channel enables', () => {
    const s = normalizeSettings({
      data: {
        meta: { appId: '123', hasAppSecret: true, pageId: 'p1', hasPageAccessToken: true },
        whatsapp: { wabaId: 'w1', phoneNumberId: 'ph1', hasAccessToken: false },
        channels: { messenger: true, whatsapp: { enabled: false } },
        webhookUrl: 'https://example.com/api/inbox/webhooks/meta',
        verifyToken: 'vt-1',
      },
    })
    expect(s.meta).toMatchObject({ appId: '123', hasAppSecret: true, pageId: 'p1' })
    expect(s.whatsapp).toMatchObject({ wabaId: 'w1', hasAccessToken: false })
    expect(s.channels).toEqual({ messenger: true, whatsapp: false })
    expect(s.verifyToken).toBe('vt-1')
  })

  it('accepts flat settings aliases', () => {
    const s = normalizeSettings({ metaAppId: '9', enabledChannels: ['WHATSAPP'] })
    expect(s.meta.appId).toBe('9')
    expect(s.channels.whatsapp).toBe(true)
  })

  it('maps every channel to its licence micro', () => {
    expect(INBOX_CHANNEL_FEATURES).toEqual({
      MESSENGER: 'inbox_facebook',
      INSTAGRAM: 'inbox_instagram',
      WHATSAPP: 'inbox_whatsapp',
      TIKTOK: 'inbox_tiktok',
      WEBSITE: 'inbox_website_chat',
    })
  })
})
