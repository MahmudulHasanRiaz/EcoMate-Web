"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { MessageCircle, Send, X } from "lucide-react";
import { useStorefrontConfig } from "@/context/StorefrontConfigContext";
import { hasLicenseFeature } from "@/lib/api/storefront-config";
import {
  LAST_READ_KEY,
  WEBSITE_CHAT_STRINGS,
  clearStoredSession,
  countUnread,
  isAcceptableGuestPhone,
  mergeWebsiteChatMessages,
  normalizeWebsiteChatConfig,
  normalizeWebsiteChatMessage,
  readStoredSession,
  resolveWebsiteChatLocale,
  storeSession,
  websiteChatFetch,
  type WebsiteChatMessage,
  type WebsiteChatPublicConfig,
} from "@/lib/website-chat";

/**
 * Website live chat (Unified Inbox, Phase 6 WS-D).
 *
 * Single support entry: this widget renders NO launcher while the
 * FloatingWidgets support menu is on the page — it announces
 * availability (`ecomate:live-chat-available` + dataset flag) and the
 * menu's "Live Chat" row dispatches `ecomate:open-live-chat`. Only when
 * no support menu is present (e.g. checkout, where FloatingWidgets
 * hides itself) does it render its own compact launcher, publishing
 * --ecomate-live-chat-offset so nothing stacks on top of it.
 *
 * Config-gated, hidden unless ALL of: licence `storefront_live_chat`,
 * licence `inbox_website_chat`, and GET /inbox/website/config says
 * enabled (server folds in channel switch + BYO configuration). The
 * config request is not even made without the licence features.
 * Greeting / away message / online state render only when the server
 * config supplies them — never a hardcoded claim. Typing shows only
 * on a realtime typing event.
 *
 * Visitor token + conversation id persist in localStorage so a
 * returning visitor keeps their thread and unread state.
 */

export default function WebsiteChatWidget() {
  const { config } = useStorefrontConfig();
  const licensed =
    hasLicenseFeature(config, "storefront_live_chat") &&
    hasLicenseFeature(config, "inbox_website_chat");

  const [chatConfig, setChatConfig] = useState<WebsiteChatPublicConfig | null>(null);
  const [open, setOpen] = useState(false);
  const [supportPresent, setSupportPresent] = useState(false);
  const [messages, setMessages] = useState<WebsiteChatMessage[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [guestName, setGuestName] = useState("");
  const [guestPhone, setGuestPhone] = useState("");
  const [hasSession, setHasSession] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [storeTyping, setStoreTyping] = useState(false);
  const [presenceOnline, setPresenceOnline] = useState<boolean | null>(null);
  const [socketConnected, setSocketConnected] = useState(false);
  const [unread, setUnread] = useState(0);

  const openRef = useRef(open);
  openRef.current = open;
  const scrollRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const enabled = licensed && chatConfig?.enabled === true;
  const locale = resolveWebsiteChatLocale(
    chatConfig?.locale ?? null,
    typeof document !== "undefined" ? document.documentElement.lang : null,
  );
  const t = WEBSITE_CHAT_STRINGS[locale];
  const brandColor =
    chatConfig?.brandColor || config.branding?.colors?.primary || undefined;
  const storeName = chatConfig?.storeName || config.store?.name || t.liveChat;
  const online = presenceOnline ?? chatConfig?.online ?? null;

  // Availability gate.
  useEffect(() => {
    if (!licensed) {
      setChatConfig(null);
      return;
    }
    let cancelled = false;
    websiteChatFetch("/inbox/website/config")
      .then(({ ok, data }) => {
        if (!cancelled) setChatConfig(ok ? normalizeWebsiteChatConfig(data) : null);
      })
      .catch(() => {
        if (!cancelled) setChatConfig(null);
      });
    return () => {
      cancelled = true;
    };
  }, [licensed]);

  // Support-menu handshake (either mount order).
  useEffect(() => {
    const root = document.documentElement;
    const sync = () => setSupportPresent(root.dataset.ecomateSupport === "1");
    sync();
    const openChat = () => setOpen(true);
    window.addEventListener("ecomate:support-widget", sync);
    window.addEventListener("ecomate:open-live-chat", openChat);
    return () => {
      window.removeEventListener("ecomate:support-widget", sync);
      window.removeEventListener("ecomate:open-live-chat", openChat);
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (enabled) root.dataset.ecomateLiveChat = "1";
    else delete root.dataset.ecomateLiveChat;
    window.dispatchEvent(new Event("ecomate:live-chat-available"));
    return () => {
      delete root.dataset.ecomateLiveChat;
      window.dispatchEvent(new Event("ecomate:live-chat-available"));
    };
  }, [enabled]);

  // Own launcher only when no support menu: reserve its corner.
  useEffect(() => {
    const root = document.documentElement;
    if (enabled && !supportPresent) {
      root.style.setProperty("--ecomate-live-chat-offset", "4.5rem");
    } else {
      root.style.removeProperty("--ecomate-live-chat-offset");
    }
    return () => { root.style.removeProperty("--ecomate-live-chat-offset"); };
  }, [enabled, supportPresent]);

  const markRead = useCallback((list: WebsiteChatMessage[]) => {
    const latest = [...list].reverse().find((m) => !m.mine && m.createdAt);
    try {
      window.localStorage.setItem(LAST_READ_KEY, latest?.createdAt || new Date().toISOString());
    } catch {
      /* ignore */
    }
    setUnread(0);
  }, []);

  const applyMessages = useCallback(
    (incoming: WebsiteChatMessage[]) => {
      setMessages((current) => {
        const merged = mergeWebsiteChatMessages(current, incoming);
        if (openRef.current) {
          queueMicrotask(() => markRead(merged));
        } else {
          let lastRead: string | null = null;
          try {
            lastRead = window.localStorage.getItem(LAST_READ_KEY);
          } catch {
            /* ignore */
          }
          queueMicrotask(() => setUnread(countUnread(merged, lastRead)));
        }
        return merged;
      });
    },
    [markRead],
  );

  // Unread badge -> support menu (and own launcher below).
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.ecomateLiveChatUnread = String(unread);
    window.dispatchEvent(
      new CustomEvent("ecomate:live-chat-unread", { detail: { count: unread } }),
    );
  }, [unread]);

  const loadMessages = useCallback(
    async (cursor?: string) => {
      const { visitorToken } = readStoredSession();
      if (!visitorToken) return;
      const params = new URLSearchParams();
      if (cursor) params.set("cursor", cursor);
      const query = params.toString();
      const { ok, status, data } = await websiteChatFetch(
        `/inbox/website/messages${query ? `?${query}` : ""}`,
        { visitorToken },
      );
      if (!ok) {
        if (status === 401 || status === 403 || status === 404) {
          clearStoredSession();
          setHasSession(false);
          setMessages([]);
          setUnread(0);
        }
        return;
      }
      const items = Array.isArray(data.items) ? data.items : [];
      const page = items
        .map(normalizeWebsiteChatMessage)
        .filter((m): m is WebsiteChatMessage => m !== null);
      setNextCursor(typeof data.nextCursor === "string" ? data.nextCursor : null);
      applyMessages(page);
    },
    [applyMessages],
  );

  // Returning visitor: restore thread + unread without opening.
  useEffect(() => {
    if (!enabled) return;
    const { visitorToken } = readStoredSession();
    setHasSession(Boolean(visitorToken));
    if (visitorToken) loadMessages().catch(() => {});
  }, [enabled, loadMessages]);

  // Realtime: namespace /inbox, message.created. Polling fallback below
  // covers socket failure; both dedupe through applyMessages.
  useEffect(() => {
    if (!enabled || !hasSession) return;
    const { visitorToken } = readStoredSession();
    if (!visitorToken) return;
    let cancelled = false;
    let socket: any = null;
    import("socket.io-client")
      .then(({ io }) => {
        if (cancelled) return;
        socket = io("/inbox", {
          path: "/api/socket.io",
          auth: { visitorToken },
          transports: ["websocket", "polling"],
        });
        socket.on("connect", () => setSocketConnected(true));
        socket.on("disconnect", () => setSocketConnected(false));
        socket.on("connect_error", () => setSocketConnected(false));
        socket.on("message.created", (event: any) => {
          const message = normalizeWebsiteChatMessage(event?.message ?? event);
          if (message) applyMessages([message]);
          setStoreTyping(false);
        });
        const onTyping = (event: any) => {
          if (event?.mine) return;
          setStoreTyping(event?.typing !== false);
          if (typingTimer.current) clearTimeout(typingTimer.current);
          typingTimer.current = setTimeout(() => setStoreTyping(false), 4000);
        };
        socket.on("typing", onTyping);
        socket.on("message.typing", onTyping);
        socket.on("presence", (event: any) => {
          if (typeof event?.online === "boolean") setPresenceOnline(event.online);
        });
      })
      .catch(() => setSocketConnected(false));
    return () => {
      cancelled = true;
      socket?.disconnect();
      setSocketConnected(false);
    };
  }, [enabled, hasSession, applyMessages]);

  // Polling fallback: only while the socket is down, paused when hidden.
  useEffect(() => {
    if (!enabled || !hasSession || socketConnected) return;
    const intervalMs = open ? (chatConfig?.pollIntervalMs ?? 15000) : 30000;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") loadMessages().catch(() => {});
    }, intervalMs);
    return () => clearInterval(timer);
  }, [enabled, hasSession, socketConnected, open, chatConfig?.pollIntervalMs, loadMessages]);

  useEffect(() => {
    if (!open) return;
    markRead(messages);
    composerRef.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el && open) el.scrollTop = el.scrollHeight;
  }, [messages, open, storeTyping]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const ensureSession = useCallback(async (): Promise<string> => {
    const existing = readStoredSession().visitorToken;
    if (existing) return existing;
    const { ok, data } = await websiteChatFetch("/inbox/website/session", {
      method: "POST",
      body: JSON.stringify({
        ...(guestName.trim() ? { name: guestName.trim() } : {}),
        ...(guestPhone.trim() ? { phone: guestPhone.trim() } : {}),
      }),
    });
    const visitorToken =
      typeof data.visitorToken === "string"
        ? data.visitorToken
        : typeof data.token === "string"
          ? data.token
          : "";
    if (!ok || !visitorToken) throw new Error("session failed");
    storeSession(
      visitorToken,
      typeof data.conversationId === "string" ? data.conversationId : null,
    );
    setHasSession(true);
    return visitorToken;
  }, [guestName, guestPhone]);

  const send = useCallback(
    async (retry?: WebsiteChatMessage) => {
      const body = (retry?.body ?? draft).trim();
      if (!body || sending) return;
      if (!hasSession && !isAcceptableGuestPhone(guestPhone)) {
        setError(t.phoneInvalid);
        return;
      }
      setError("");
      setSending(true);
      const clientMessageId =
        retry?.clientMessageId ||
        `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      const optimistic: WebsiteChatMessage = {
        id: clientMessageId,
        body,
        mine: true,
        createdAt: new Date().toISOString(),
        clientMessageId,
        pending: true,
      };
      applyMessages([optimistic]);
      if (!retry) setDraft("");
      try {
        const visitorToken = await ensureSession();
        const { ok, data } = await websiteChatFetch("/inbox/website/messages", {
          method: "POST",
          visitorToken,
          body: JSON.stringify({ body, clientMessageId }),
        });
        if (!ok) throw new Error("send failed");
        const saved = normalizeWebsiteChatMessage(data.message ?? data);
        applyMessages([
          saved
            ? { ...saved, clientMessageId: saved.clientMessageId || clientMessageId }
            : { ...optimistic, pending: false },
        ]);
      } catch {
        setMessages((current) =>
          current.map((m) =>
            m.clientMessageId === clientMessageId ? { ...m, pending: false, failed: true } : m,
          ),
        );
        setError(t.error);
      } finally {
        setSending(false);
      }
    },
    [draft, sending, hasSession, guestPhone, t, applyMessages, ensureSession],
  );

  if (!enabled || !chatConfig) return null;

  // Panel sits above the support/launcher button in both modes.
  const panelBottom =
    "bottom-[calc(10.25rem+env(safe-area-inset-bottom))] md:bottom-[calc(max(6rem,env(safe-area-inset-bottom)+4.5rem))]";

  return (
    <>
      {!supportPresent && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={unread > 0 ? `${t.open}. ${t.unread(unread)}` : t.open}
          className="fixed bottom-[calc(5.75rem+env(safe-area-inset-bottom))] md:bottom-[max(1.5rem,env(safe-area-inset-bottom))] right-[max(1.5rem,env(safe-area-inset-right))] z-[60] w-14 h-14 rounded-full bg-brand-blue text-white shadow-2xl flex items-center justify-center hover:scale-105 transition-transform"
          style={brandColor ? { backgroundColor: brandColor } : undefined}
        >
          <MessageCircle size={26} aria-hidden="true" />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="absolute -top-1 -right-1 min-w-5 h-5 px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center ring-2 ring-white"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </button>
      )}

      {open && (
        <section
          role="dialog"
          aria-label={t.liveChat}
          className={`fixed ${panelBottom} right-[max(1rem,env(safe-area-inset-right))] z-[61] w-[min(92vw,360px)] h-[min(70dvh,520px)] flex flex-col bg-white rounded-md shadow-2xl border border-gray-200 overflow-hidden`}
        >
          <header
            className="flex items-center gap-2 px-3 py-2.5 bg-brand-blue text-white shrink-0"
            style={brandColor ? { backgroundColor: brandColor } : undefined}
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold leading-tight">{storeName}</p>
              {online !== null && (
                <p className="text-[11px] leading-tight text-white/85" role="status">
                  {online ? t.online : t.offline}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={t.close}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded hover:bg-white/15 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
            >
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <div
            ref={scrollRef}
            role="log"
            aria-live="polite"
            aria-label={t.liveChat}
            className="flex-1 overflow-y-auto px-3 py-3 space-y-2 bg-gray-50"
          >
            {chatConfig.greeting && (
              <div className="max-w-[85%] rounded bg-white border border-gray-200 px-3 py-2 text-sm text-gray-800">
                {chatConfig.greeting}
              </div>
            )}
            {online === false && chatConfig.awayMessage && (
              <div className="max-w-[85%] rounded bg-white border border-gray-200 px-3 py-2 text-sm text-gray-800">
                {chatConfig.awayMessage}
              </div>
            )}
            {!hasSession && messages.length === 0 && (
              <div className="space-y-2">
                <p className="text-sm text-gray-600">{t.startHint}</p>
                <label className="block text-xs font-medium text-gray-700">
                  {t.nameLabel}
                  <input
                    value={guestName}
                    onChange={(e) => setGuestName(e.target.value)}
                    autoComplete="name"
                    className="mt-1 w-full rounded border border-gray-300 px-2.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
                  />
                </label>
                <label className="block text-xs font-medium text-gray-700">
                  {t.phoneLabel}
                  <input
                    value={guestPhone}
                    onChange={(e) => setGuestPhone(e.target.value)}
                    autoComplete="tel"
                    inputMode="tel"
                    className="mt-1 w-full rounded border border-gray-300 px-2.5 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
                  />
                </label>
              </div>
            )}
            {nextCursor && (
              <button
                type="button"
                onClick={() => loadMessages(nextCursor).catch(() => {})}
                className="mx-auto block text-xs font-semibold text-brand-blue underline"
              >
                {t.loadEarlier}
              </button>
            )}
            {messages.map((message) => (
              <div
                key={message.clientMessageId || message.id}
                className={`flex ${message.mine ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[85%] rounded px-3 py-2 text-sm whitespace-pre-wrap break-words ${
                    message.mine
                      ? "bg-brand-blue text-white"
                      : "bg-white border border-gray-200 text-gray-800"
                  } ${message.pending ? "opacity-70" : ""}`}
                  style={
                    message.mine && brandColor ? { backgroundColor: brandColor } : undefined
                  }
                >
                  {message.body}
                  {message.failed && (
                    <button
                      type="button"
                      onClick={() => send(message)}
                      className="mt-1 block text-[11px] font-semibold underline"
                    >
                      {t.failed}
                    </button>
                  )}
                </div>
              </div>
            ))}
            {storeTyping && (
              <p className="text-[11px] text-gray-500" role="status">
                {t.typing}
              </p>
            )}
          </div>

          {error && (
            <p role="alert" className="px-3 pt-2 text-xs text-red-600 bg-white">
              {error}
            </p>
          )}
          <form
            className="flex items-end gap-2 px-3 py-2.5 bg-white border-t border-gray-200 shrink-0"
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <label className="sr-only" htmlFor="website-chat-message">
              {t.messageLabel}
            </label>
            <textarea
              id="website-chat-message"
              ref={composerRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send();
                }
              }}
              placeholder={t.messagePlaceholder}
              maxLength={chatConfig.maxMessageLength}
              rows={1}
              className="flex-1 resize-none rounded border border-gray-300 px-2.5 py-2 text-sm max-h-24 focus:outline-none focus:ring-2 focus:ring-brand-blue/40"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label={sending ? t.sending : t.send}
              className="p-2.5 rounded bg-brand-blue text-white disabled:opacity-40 focus-visible:outline focus-visible:outline-2"
              style={brandColor ? { backgroundColor: brandColor } : undefined}
            >
              <Send size={18} aria-hidden="true" />
            </button>
          </form>
        </section>
      )}
    </>
  );
}
