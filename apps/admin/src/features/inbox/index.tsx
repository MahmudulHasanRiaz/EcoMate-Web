import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import {
  ArrowLeft,
  Bookmark,
  CheckCheck,
  Inbox as InboxIcon,
  Plus,
  Search,
  Send,
  Settings,
  Tag,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react'
import { toast } from 'sonner'

import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { ThemeSwitch } from '@/components/theme-switch'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useAuthStore } from '@/stores/auth-store'
import { useLicenseStore } from '@/stores/license-store'
import {
  CHANNEL_LABELS,
  CONVERSATION_STATUSES,
  INBOX_CHANNELS,
  INBOX_CHANNEL_FEATURES,
  REACTION_EMOJIS,
  STATUS_LABELS,
  inboxApi,
  inboxErrorMessage,
  subscribeInboxRealtime,
  type Conversation,
  type ConversationStatus,
  type InboxChannel,
  type SavedReply,
} from './api'
import { ChannelBadge, InboxGate, InfoTip } from './shared'

const POLL_MS = 15_000

function timeLabel(iso?: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const today = new Date()
  const sameDay = d.toDateString() === today.toDateString()
  return sameDay
    ? d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
    : d.toLocaleDateString([], { day: 'numeric', month: 'short' })
}

export function UnifiedInbox() {
  return (
    <>
      <Header fixed>
        <div className="flex items-center gap-1">
          <h1 className="text-lg font-semibold">Unified Inbox</h1>
          <InfoTip label="Unified Inbox">
            Messenger, Instagram, WhatsApp, TikTok and website chat in one
            place, connected with your own Meta app and WhatsApp number.
          </InfoTip>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Button asChild variant="outline" className="h-8 px-2.5">
            <Link to="/mon/settings/inbox">
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">Channel settings</span>
            </Link>
          </Button>
          <ThemeSwitch />
          <ProfileDropdown />
        </div>
      </Header>
      <Main fixed className="px-0 py-0 md:px-0 md:py-0">
        <InboxGate>
          <InboxWorkspace />
        </InboxGate>
      </Main>
    </>
  )
}

function InboxWorkspace() {
  const queryClient = useQueryClient()
  const me = useAuthStore((s) => s.auth.user)
  const hasFeature = useLicenseStore((s) => s.hasFeature)
  const licenseLoaded = useLicenseStore((s) => s.loaded)

  const [channel, setChannel] = useState<string>('')
  const [status, setStatus] = useState<string>('')
  const [search, setSearch] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [realtime, setRealtime] = useState(false)
  // Saved-reply/tag management must stay reachable with zero
  // conversations (previously both lived only inside an open
  // thread, so a fresh inbox could not prepare either).
  const [savedOpen, setSavedOpen] = useState(false)
  const [tagsOpen, setTagsOpen] = useState(false)

  // Realtime when socket.io-client is available; polling otherwise (and
  // as a slow safety net even with realtime). See api.ts.
  useEffect(
    () =>
      subscribeInboxRealtime(
        (event) => {
          queryClient.invalidateQueries({ queryKey: ['inbox-conversations'] })
          queryClient.invalidateQueries({ queryKey: ['inbox-stats'] })
          if (event.conversationId) {
            queryClient.invalidateQueries({
              queryKey: ['inbox-messages', event.conversationId],
            })
          }
        },
        setRealtime,
      ),
    [queryClient],
  )
  const refetchInterval = realtime ? 60_000 : POLL_MS

  const channelsQuery = useQuery({
    queryKey: ['inbox-channels'],
    queryFn: inboxApi.channels,
    refetchInterval,
  })
  const statsQuery = useQuery({
    queryKey: ['inbox-stats'],
    queryFn: inboxApi.stats,
    refetchInterval,
  })
  const conversationsQuery = useQuery({
    queryKey: ['inbox-conversations', channel, status, search, unreadOnly],
    queryFn: () =>
      inboxApi.conversations({ channel, status, search, unread: unreadOnly }),
    refetchInterval,
  })

  const conversations = conversationsQuery.data ?? []
  const selected = conversations.find((c) => c.id === selectedId) ?? null

  // Tags have no standalone endpoint — they are per-conversation
  // tagNames — so the overview derives from the loaded list.
  const tagCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const c of conversations) {
      for (const t of c.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
    }
    return [...counts.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }, [conversations])

  // Config-gated: a channel chip shows only when the licence includes the
  // channel micro AND the channel is enabled/configured (or unknown yet).
  const visibleChannels = useMemo(() => {
    const states = channelsQuery.data
    return INBOX_CHANNELS.filter((ch) => {
      if (licenseLoaded && !hasFeature(INBOX_CHANNEL_FEATURES[ch])) return false
      if (!states) return true
      const state = states.find((s) => s.channel === ch)
      return !state || (state.enabled && state.configured)
    })
  }, [channelsQuery.data, hasFeature, licenseLoaded])

  const anyConfigured = (channelsQuery.data ?? []).some(
    (s) => s.enabled && s.configured,
  )

  const patch = useMutation({
    mutationFn: (input: {
      id: string
      patch: Parameters<typeof inboxApi.patchConversation>[1]
    }) => inboxApi.patchConversation(input.id, input.patch),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inbox-conversations'] })
      queryClient.invalidateQueries({ queryKey: ['inbox-stats'] })
    },
    onError: (e) => toast.error(inboxErrorMessage(e, 'Could not update the conversation')),
  })

  const openConversation = (c: Conversation) => {
    setSelectedId(c.id)
    if (c.unreadCount > 0) patch.mutate({ id: c.id, patch: { read: true } })
  }

  const stats = statsQuery.data

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Stats strip — compact, only numbers the backend reported */}
      {stats && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b px-3 py-1.5 text-xs text-muted-foreground">
          {stats.openCount !== undefined && <span>Open: {stats.openCount}</span>}
          {stats.unreadCount !== undefined && <span>Unread: {stats.unreadCount}</span>}
          {stats.pendingCount !== undefined && <span>Pending: {stats.pendingCount}</span>}
          {stats.unassignedCount !== undefined && (
            <span>Unassigned: {stats.unassignedCount}</span>
          )}
          <span className="ml-auto">{realtime ? 'Live' : 'Auto-refresh on'}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        {/* Conversation list */}
        <section
          aria-label="Conversations"
          className={cn(
            'flex w-full flex-col border-r md:w-80 md:shrink-0 lg:w-96',
            selected && 'hidden md:flex',
          )}
        >
          <div className="space-y-2 border-b p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search conversations"
                aria-label="Search conversations"
                className="h-8 pl-8"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              <FilterChip active={!channel} onClick={() => setChannel('')} label="All channels" />
              {visibleChannels.map((ch) => (
                <FilterChip
                  key={ch}
                  active={channel === ch}
                  onClick={() => setChannel(channel === ch ? '' : ch)}
                  label={CHANNEL_LABELS[ch]}
                />
              ))}
            </div>
            <div className="flex flex-wrap gap-1">
              <FilterChip active={!status} onClick={() => setStatus('')} label="All statuses" />
              {CONVERSATION_STATUSES.map((s) => (
                <FilterChip
                  key={s}
                  active={status === s}
                  onClick={() => setStatus(status === s ? '' : s)}
                  label={STATUS_LABELS[s]}
                />
              ))}
              <FilterChip
                active={unreadOnly}
                onClick={() => setUnreadOnly(!unreadOnly)}
                label="Unread only"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              <Button
                variant="outline"
                className="h-7 px-2 text-xs"
                aria-label="Manage saved replies"
                onClick={() => setSavedOpen(true)}
              >
                <Bookmark className="h-3.5 w-3.5" /> Saved replies
              </Button>
              <Button
                variant="outline"
                className="h-7 px-2 text-xs"
                aria-label="View conversation tags"
                onClick={() => setTagsOpen(true)}
              >
                <Tag className="h-3.5 w-3.5" /> Tags
                {tagCounts.length > 0 && (
                  <span className="text-muted-foreground">({tagCounts.length})</span>
                )}
              </Button>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {conversationsQuery.isLoading ? (
              <p className="p-4 text-sm text-muted-foreground">Loading conversations…</p>
            ) : conversationsQuery.isError ? (
              <div className="p-4 text-sm">
                <p className="text-muted-foreground">Conversations could not be loaded.</p>
                <Button
                  variant="outline"
                  className="mt-2 h-8 px-3"
                  onClick={() => conversationsQuery.refetch()}
                >
                  Try again
                </Button>
              </div>
            ) : conversations.length === 0 ? (
              <div className="flex flex-col items-center px-4 py-8 text-center">
                <InboxIcon className="h-8 w-8 text-muted-foreground" />
                <p className="mt-2 text-sm font-medium">No conversations yet</p>
                {!anyConfigured && (
                  <>
                    <p className="mt-1 text-sm text-muted-foreground">
                      Connect your own Meta app or WhatsApp number to start
                      receiving messages here.
                    </p>
                    <Button asChild className="mt-3 h-8 px-3">
                      <Link to="/mon/settings/inbox">Set up channels</Link>
                    </Button>
                  </>
                )}
                <p className="mt-4 text-sm text-muted-foreground">
                  Prepare saved replies and review tags while you wait for
                  the first message.
                </p>
                <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                  <Button
                    variant="outline"
                    className="h-8 px-3"
                    aria-label="Manage saved replies"
                    onClick={() => setSavedOpen(true)}
                  >
                    <Bookmark className="h-4 w-4" /> Saved replies
                  </Button>
                  <Button
                    variant="outline"
                    className="h-8 px-3"
                    aria-label="View conversation tags"
                    onClick={() => setTagsOpen(true)}
                  >
                    <Tag className="h-4 w-4" /> Tags
                  </Button>
                </div>
              </div>
            ) : (
              conversations.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openConversation(c)}
                  className={cn(
                    'flex w-full flex-col gap-1 border-b px-3 py-2.5 text-left hover:bg-surface-hover',
                    c.id === selectedId && 'bg-muted',
                  )}
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {c.customerName}
                    </span>
                    <span className="shrink-0 text-[11px] text-muted-foreground">
                      {timeLabel(c.lastMessageAt)}
                    </span>
                  </span>
                  <span className="flex items-center gap-2">
                    <ChannelBadge channel={c.channel} />
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {c.lastMessagePreview ?? ''}
                    </span>
                    {c.unreadCount > 0 && (
                      <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-primary-foreground">
                        {c.unreadCount}
                      </span>
                    )}
                  </span>
                  {(c.assigneeName || c.tags.length > 0) && (
                    <span className="flex flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                      {c.assigneeName && <span className="min-w-0 max-w-full truncate">{c.assigneeName}</span>}
                      {c.tags.map((t) => (
                        <Badge key={t} variant="secondary" className="max-w-full rounded px-1 py-0 text-[11px]">
                          <span className="min-w-0 truncate">{t}</span>
                        </Badge>
                      ))}
                    </span>
                  )}
                </button>
              ))
            )}
          </div>
        </section>

        {/* Thread */}
        <section
          aria-label="Conversation thread"
          className={cn('min-w-0 flex-1 flex-col', selected ? 'flex' : 'hidden md:flex')}
        >
          {selected ? (
            <Thread
              key={selected.id}
              conversation={selected}
              myId={me?.id}
              refetchInterval={refetchInterval}
              onBack={() => setSelectedId(null)}
              onPatch={(p) => patch.mutate({ id: selected.id, patch: p })}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground">
              <p>Select a conversation to read and reply.</p>
              <div className="flex flex-wrap justify-center gap-1.5">
                <Button
                  variant="outline"
                  className="h-8 px-3"
                  aria-label="Manage saved replies"
                  onClick={() => setSavedOpen(true)}
                >
                  <Bookmark className="h-4 w-4" /> Saved replies
                </Button>
                <Button
                  variant="outline"
                  className="h-8 px-3"
                  aria-label="View conversation tags"
                  onClick={() => setTagsOpen(true)}
                >
                  <Tag className="h-4 w-4" /> Tags
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Management entry points — usable with no conversation open */}
      <SavedRepliesDialog open={savedOpen} onOpenChange={setSavedOpen} />
      <Dialog open={tagsOpen} onOpenChange={setTagsOpen}>
        <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Conversation tags</DialogTitle>
          </DialogHeader>
          {tagCounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No tags yet. Tags are added to a conversation from its thread
              once messages arrive, and will be listed here.
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {tagCounts.map(({ name, count }) => (
                <Badge key={name} variant="secondary" className="max-w-full rounded px-2 py-1">
                  <span className="min-w-0 truncate">{name}</span>
                  <span className="ml-1 text-muted-foreground">
                    {count} conversation{count === 1 ? '' : 's'}
                  </span>
                </Badge>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">
            Add or remove a tag from the tag row at the top of any
            conversation thread.
          </p>
          <DialogFooter>
            <Button variant="outline" className="h-8 px-3" onClick={() => setTagsOpen(false)}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

function FilterChip({
  active,
  onClick,
  label,
}: {
  active: boolean
  onClick: () => void
  label: string
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'rounded border px-2 py-1 text-xs font-medium leading-none',
        active
          ? 'border-primary bg-primary text-primary-foreground'
          : 'border-border bg-background text-muted-foreground hover:text-foreground',
      )}
    >
      {label}
    </button>
  )
}

function Thread({
  conversation,
  myId,
  refetchInterval,
  onBack,
  onPatch,
}: {
  conversation: Conversation
  myId?: string
  refetchInterval: number
  onBack: () => void
  onPatch: (patch: Parameters<typeof inboxApi.patchConversation>[1]) => void
}) {
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState('')
  const [noteMode, setNoteMode] = useState(false)
  const [tagInput, setTagInput] = useState('')
  const [savedOpen, setSavedOpen] = useState(false)
  const [reactingTo, setReactingTo] = useState<string | null>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const longPress = useRef<number | null>(null)

  const messagesQuery = useQuery({
    queryKey: ['inbox-messages', conversation.id],
    queryFn: () => inboxApi.messages(conversation.id),
    refetchInterval,
  })
  const messages = messagesQuery.data ?? []

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight })
  }, [messages.length])

  const send = useMutation({
    mutationFn: () =>
      inboxApi.sendMessage(conversation.id, draft.trim(), noteMode ? 'note' : 'reply'),
    onSuccess: () => {
      setDraft('')
      queryClient.invalidateQueries({ queryKey: ['inbox-messages', conversation.id] })
      queryClient.invalidateQueries({ queryKey: ['inbox-conversations'] })
    },
    onError: (e) => toast.error(inboxErrorMessage(e, 'Message could not be sent')),
  })

  const react = useMutation({
    mutationFn: (input: { messageId: string; emoji: string }) =>
      inboxApi.react(conversation.id, input.messageId, input.emoji),
    onSuccess: () => {
      setReactingTo(null)
      queryClient.invalidateQueries({ queryKey: ['inbox-messages', conversation.id] })
    },
    onError: () => {
      setReactingTo(null)
      toast.error('Reactions are not available on this channel yet.')
    },
  })

  const startLongPress = (messageId: string) => {
    longPress.current = window.setTimeout(() => setReactingTo(messageId), 450)
  }
  const cancelLongPress = () => {
    if (longPress.current) window.clearTimeout(longPress.current)
    longPress.current = null
  }

  const assignedToMe = Boolean(myId && conversation.assigneeId === myId)

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Thread header: identity, status, assign, read */}
      <div className="flex flex-wrap items-center gap-2 border-b px-3 py-2">
        <Button
          variant="ghost"
          className="h-8 w-8 p-0 md:hidden"
          aria-label="Back to conversation list"
          onClick={onBack}
        >
          <ArrowLeft className="h-4 w-4" />
        </Button>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{conversation.customerName}</p>
          {conversation.customerPhone && (
            <p className="truncate text-xs text-muted-foreground">
              {conversation.customerPhone}
            </p>
          )}
        </div>
        <ChannelBadge channel={conversation.channel} />
        <div className="ml-auto flex flex-wrap items-center gap-1">
          {CONVERSATION_STATUSES.map((s: ConversationStatus) => (
            <FilterChip
              key={s}
              active={conversation.status === s}
              onClick={() => onPatch({ status: s })}
              label={STATUS_LABELS[s]}
            />
          ))}
          {myId &&
            (assignedToMe ? (
              <Button
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => onPatch({ assigneeId: null })}
              >
                Unassign
              </Button>
            ) : (
              <Button
                variant="outline"
                className="h-7 px-2 text-xs"
                onClick={() => onPatch({ assignToMe: true })}
              >
                <UserCheck className="h-3.5 w-3.5" /> Assign to me
              </Button>
            ))}
          <Button
            variant="outline"
            className="h-7 px-2 text-xs"
            onClick={() => onPatch({ read: true })}
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark as read
          </Button>
        </div>
      </div>

      {/* Tags */}
      <div className="flex flex-wrap items-center gap-1 border-b px-3 py-1.5">
        {conversation.tags.map((t) => (
          <Badge key={t} variant="secondary" className="max-w-full gap-1 rounded px-1.5 py-0.5">
            <span className="min-w-0 truncate">{t}</span>
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={() =>
                onPatch({ tags: conversation.tags.filter((x) => x !== t) })
              }
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
        <Input
          value={tagInput}
          onChange={(e) => setTagInput(e.target.value)}
          onKeyDown={(e) => {
            const tag = tagInput.trim()
            if (e.key === 'Enter' && tag && !conversation.tags.includes(tag)) {
              onPatch({ tags: [...conversation.tags, tag] })
              setTagInput('')
            }
          }}
          placeholder="Add a tag and press Enter"
          aria-label="Add a tag"
          className="h-7 w-36 sm:w-44 border-none text-xs shadow-none focus-visible:ring-0"
        />
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-3">
        {messagesQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading messages…</p>
        ) : messagesQuery.isError ? (
          <div className="text-sm">
            <p className="text-muted-foreground">Messages could not be loaded.</p>
            <Button
              variant="outline"
              className="mt-2 h-8 px-3"
              onClick={() => messagesQuery.refetch()}
            >
              Try again
            </Button>
          </div>
        ) : messages.length === 0 ? (
          <p className="text-sm text-muted-foreground">No messages in this conversation yet.</p>
        ) : (
          messages.map((m) => {
            const inbound = m.kind === 'inbound'
            const note = m.kind === 'note'
            return (
              <div
                key={m.id}
                className={cn('flex flex-col', inbound ? 'items-start' : 'items-end')}
              >
                <div
                  role="button"
                  tabIndex={0}
                  aria-label="Message. Long press to react."
                  onPointerDown={() => startLongPress(m.id)}
                  onPointerUp={cancelLongPress}
                  onPointerLeave={cancelLongPress}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setReactingTo(m.id)
                  }}
                  className={cn(
                    'max-w-[85%] select-none rounded px-2.5 py-1.5 text-sm sm:max-w-[70%]',
                    inbound && 'bg-muted text-foreground',
                    !inbound && !note && 'bg-primary text-primary-foreground',
                    note && 'border border-dashed border-warning/40 bg-warning-soft text-foreground',
                  )}
                >
                  {note && (
                    <p className="mb-0.5 text-[11px] font-medium text-muted-foreground">
                      Internal note
                    </p>
                  )}
                  {m.attachmentUrl && (
                    <a
                      href={m.attachmentUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="mb-1 block break-all text-xs underline"
                    >
                      {m.attachmentUrl}
                    </a>
                  )}
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  {m.lastError && (
                    <p className="mt-1 break-words [overflow-wrap:anywhere] text-[11px] text-destructive">{m.lastError}</p>
                  )}
                </div>
                <span className="mt-0.5 flex max-w-full flex-wrap items-center gap-1 text-[11px] text-muted-foreground">
                  {m.senderName && <span className="min-w-0 truncate">{m.senderName}</span>}
                  <span>{timeLabel(m.createdAt)}</span>
                  {m.reactions?.map((r, i) => (
                    <span key={i}>{r.emoji}</span>
                  ))}
                </span>
                {reactingTo === m.id && (
                  <div className="mt-1 flex gap-1 rounded border bg-popover p-1 shadow">
                    {REACTION_EMOJIS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={`React with ${emoji}`}
                        className="rounded px-1.5 py-0.5 text-base hover:bg-surface-hover"
                        onClick={() => react.mutate({ messageId: m.id, emoji })}
                      >
                        {emoji}
                      </button>
                    ))}
                    <button
                      type="button"
                      aria-label="Close reactions"
                      className="rounded px-1 text-muted-foreground hover:bg-surface-hover"
                      onClick={() => setReactingTo(null)}
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      {/* Composer */}
      <div className="border-t p-2.5">
        <div className="mb-1.5 flex items-center gap-1">
          <FilterChip active={!noteMode} onClick={() => setNoteMode(false)} label="Reply" />
          <FilterChip
            active={noteMode}
            onClick={() => setNoteMode(true)}
            label="Internal note"
          />
          <Button
            variant="ghost"
            className="ml-auto h-7 px-2 text-xs"
            onClick={() => setSavedOpen(true)}
          >
            <Bookmark className="h-3.5 w-3.5" /> Saved replies
          </Button>
        </div>
        <div className="flex items-end gap-2">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault()
                if (draft.trim() && !send.isPending) send.mutate()
              }
            }}
            placeholder={noteMode ? 'Write an internal note' : 'Write a reply'}
            aria-label={noteMode ? 'Write an internal note' : 'Write a reply'}
            rows={2}
            className="min-h-9 flex-1 resize-none"
          />
          <Button
            className="h-9 px-3"
            disabled={!draft.trim() || send.isPending}
            onClick={() => send.mutate()}
          >
            <Send className="h-4 w-4" />
            <span className="hidden sm:inline">Send</span>
          </Button>
        </div>
      </div>

      <SavedRepliesDialog
        open={savedOpen}
        onOpenChange={setSavedOpen}
        onPick={(reply) => {
          setDraft(reply.body)
          setSavedOpen(false)
        }}
      />
    </div>
  )
}

function SavedRepliesDialog({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Absent in manage-only mode (opened with no conversation): rows
  // are display + edit/delete, there is no draft to pick into.
  onPick?: (reply: SavedReply) => void
}) {
  const queryClient = useQueryClient()
  const [editing, setEditing] = useState<SavedReply | null>(null)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [shortcut, setShortcut] = useState('')

  const listQuery = useQuery({
    queryKey: ['inbox-saved-replies'],
    queryFn: inboxApi.savedReplies.list,
    enabled: open,
  })

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: ['inbox-saved-replies'] })

  const save = useMutation({
    mutationFn: () =>
      editing
        ? inboxApi.savedReplies.update(editing.id, { title, body, shortcut: shortcut || undefined })
        : inboxApi.savedReplies.create({ title, body, shortcut: shortcut || undefined }),
    onSuccess: () => {
      toast.success('Saved reply saved')
      setEditing(null)
      setTitle('')
      setBody('')
      setShortcut('')
      invalidate()
    },
    onError: (e) => toast.error(inboxErrorMessage(e, 'Saved reply could not be saved')),
  })

  const remove = useMutation({
    mutationFn: (id: string) => inboxApi.savedReplies.remove(id),
    onSuccess: () => {
      toast.success('Saved reply deleted')
      invalidate()
    },
    onError: (e) => toast.error(inboxErrorMessage(e, 'Saved reply could not be deleted')),
  })

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Saved replies</DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          {listQuery.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading saved replies…</p>
          ) : (listQuery.data ?? []).length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No saved replies yet. Add one below.
            </p>
          ) : (
            (listQuery.data ?? []).map((r) => (
              <div key={r.id} className="flex items-start gap-2 rounded border p-2">
                {onPick ? (
                  <button type="button" className="min-w-0 flex-1 text-left" onClick={() => onPick(r)}>
                    <p className="truncate text-sm font-medium">
                      {r.title}
                      {r.shortcut && (
                        <span className="ml-2 text-xs text-muted-foreground">/{r.shortcut}</span>
                      )}
                    </p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{r.body}</p>
                  </button>
                ) : (
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">
                      {r.title}
                      {r.shortcut && (
                        <span className="ml-2 text-xs text-muted-foreground">/{r.shortcut}</span>
                      )}
                    </p>
                    <p className="line-clamp-2 text-xs text-muted-foreground">{r.body}</p>
                  </div>
                )}
                <Button
                  variant="ghost"
                  className="h-7 px-2 text-xs"
                  onClick={() => {
                    setEditing(r)
                    setTitle(r.title)
                    setBody(r.body)
                    setShortcut(r.shortcut ?? '')
                  }}
                >
                  Edit
                </Button>
                <Button
                  variant="ghost"
                  className="h-7 w-7 p-0 text-destructive"
                  aria-label={`Delete saved reply ${r.title}`}
                  onClick={() => remove.mutate(r.id)}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))
          )}
        </div>
        <div className="space-y-2 border-t pt-3">
          <p className="text-sm font-medium">
            {editing ? 'Edit saved reply' : 'New saved reply'}
          </p>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="space-y-1">
              <Label htmlFor="saved-reply-title">Title</Label>
              <Input
                id="saved-reply-title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="h-8"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="saved-reply-shortcut">Shortcut</Label>
              <Input
                id="saved-reply-shortcut"
                value={shortcut}
                onChange={(e) => setShortcut(e.target.value)}
                className="h-8"
              />
            </div>
          </div>
          <div className="space-y-1">
            <Label htmlFor="saved-reply-body">Saved reply text</Label>
            <Textarea
              id="saved-reply-body"
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={3}
            />
          </div>
        </div>
        <DialogFooter>
          {editing && (
            <Button
              variant="outline"
              className="h-8 px-3"
              onClick={() => {
                setEditing(null)
                setTitle('')
                setBody('')
                setShortcut('')
              }}
            >
              Cancel edit
            </Button>
          )}
          <Button
            className="h-8 px-3"
            disabled={!title.trim() || !body.trim() || save.isPending}
            onClick={() => save.mutate()}
          >
            <Plus className="h-4 w-4" /> {editing ? 'Save changes' : 'Add saved reply'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
