/**
 * Website live chat (Unified Inbox) — pure logic + API client.
 *
 * Shared contract (Phase 6):
 *   GET  /inbox/website/config    -> WebsiteChatPublicConfig (proposed, see below)
 *   POST /inbox/website/session   { name?, phone? } -> { visitorToken, conversationId? }
 *   GET  /inbox/website/messages  visitor token -> { items, nextCursor? }
 *   POST /inbox/website/messages  visitor token { body, clientMessageId } -> message
 *   Realtime: Socket.IO namespace `/inbox`, event `message.created`,
 *             auth { visitorToken }; polling is the fallback.
 *
 * The visitor token travels in BOTH `Authorization: Bearer <token>` and
 * `x-visitor-token` so the backend may honour either; it is never put in
 * a URL. Calls use plain fetch, NOT apiClient: apiClient's 401 recovery
 * would treat an expired visitor token as a customer logout.
 *
 * Proposed GET /inbox/website/config shape (server is the authority —
 * `enabled` must already fold in licence `storefront_live_chat` +
 * `inbox_website_chat`, the website channel switch and BYO config):
 *   {
 *     enabled: boolean,               // false/absent => widget hidden
 *     brandColor?: string | null,     // hex; falls back to branding primary
 *     storeName?: string | null,      // falls back to storefront config name
 *     greeting?: string | null,       // shown only when configured
 *     awayMessage?: string | null,    // shown only when configured + offline
 *     online?: boolean | null,        // null/absent => no presence claim at all
 *     locale?: "en" | "bn" | null,    // falls back to <html lang>
 *     maxMessageLength?: number | null,
 *     pollIntervalMs?: number | null  // polling-fallback cadence hint
 *   }
 * Nothing customer-facing is invented here: absent greeting/away/online
 * renders nothing, never a hardcoded claim.
 */

export const VISITOR_TOKEN_KEY = "ecomate.websiteChat.visitorToken";
export const CONVERSATION_KEY = "ecomate.websiteChat.conversationId";
export const LAST_READ_KEY = "ecomate.websiteChat.lastReadAt";

export interface WebsiteChatPublicConfig {
  enabled: boolean;
  brandColor: string | null;
  storeName: string | null;
  greeting: string | null;
  awayMessage: string | null;
  online: boolean | null;
  locale: "en" | "bn" | null;
  maxMessageLength: number;
  pollIntervalMs: number;
}

export interface WebsiteChatMessage {
  id: string;
  body: string;
  /** true = sent by this visitor, false = store reply. */
  mine: boolean;
  createdAt: string | null;
  clientMessageId: string | null;
  pending?: boolean;
  failed?: boolean;
}

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === "object" ? (value as Raw) : {};
}

function cleanString(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function normalizeWebsiteChatConfig(raw: unknown): WebsiteChatPublicConfig {
  const data = asRecord(raw);
  const brandColor = cleanString(data.brandColor);
  const max = Number(data.maxMessageLength);
  const poll = Number(data.pollIntervalMs);
  return {
    enabled: data.enabled === true,
    brandColor: brandColor && HEX_COLOR.test(brandColor) ? brandColor : null,
    storeName: cleanString(data.storeName),
    greeting: cleanString(data.greeting),
    awayMessage: cleanString(data.awayMessage),
    online: typeof data.online === "boolean" ? data.online : null,
    locale: data.locale === "bn" ? "bn" : data.locale === "en" ? "en" : null,
    maxMessageLength: Number.isFinite(max) && max >= 100 && max <= 10000 ? Math.floor(max) : 2000,
    pollIntervalMs: Number.isFinite(poll) && poll >= 5000 && poll <= 120000 ? Math.floor(poll) : 15000,
  };
}

/**
 * Message direction tolerance: MT convention is direction INBOUND =
 * visitor, OUTBOUND = staff. Also accept senderType/actorType and an
 * explicit `mine` boolean. Internal notes never render.
 */
export function normalizeWebsiteChatMessage(raw: unknown): WebsiteChatMessage | null {
  const data = asRecord(raw);
  if (data.isInternal === true || data.internal === true || data.kind === "note") return null;
  const body = typeof data.body === "string" ? data.body : typeof data.text === "string" ? data.text : "";
  const id = cleanString(data.id) || cleanString(data.clientMessageId);
  if (!id || !body.trim()) return null;
  const direction = typeof data.direction === "string" ? data.direction.toUpperCase() : "";
  const sender = String(data.senderType ?? data.actorType ?? "").toLowerCase();
  const mine =
    typeof data.mine === "boolean"
      ? data.mine
      : direction
        ? direction === "INBOUND"
        : sender
          ? sender === "visitor" || sender === "customer" || sender === "guest"
          : false;
  return {
    id,
    body,
    mine,
    createdAt: cleanString(data.createdAt),
    clientMessageId: cleanString(data.clientMessageId),
  };
}

/** Merge by id and clientMessageId (optimistic row replaced by server row), oldest first. */
export function mergeWebsiteChatMessages(
  current: WebsiteChatMessage[],
  incoming: WebsiteChatMessage[],
): WebsiteChatMessage[] {
  const byKey = new Map<string, WebsiteChatMessage>();
  const keyOf = (m: WebsiteChatMessage) => m.clientMessageId || m.id;
  for (const message of current) byKey.set(keyOf(message), message);
  for (const message of incoming) {
    const existing = byKey.get(keyOf(message)) || byKey.get(message.id);
    if (existing && existing !== message) byKey.delete(keyOf(existing));
    byKey.set(keyOf(message), { ...existing, ...message, pending: false, failed: false });
  }
  return [...byKey.values()].sort((a, b) => {
    const at = a.createdAt ? Date.parse(a.createdAt) : Number.NaN;
    const bt = b.createdAt ? Date.parse(b.createdAt) : Number.NaN;
    if (Number.isFinite(at) && Number.isFinite(bt) && at !== bt) return at - bt;
    return 0; // stable: keep arrival order when timestamps tie/absent
  });
}

export function countUnread(messages: WebsiteChatMessage[], lastReadAt: string | null): number {
  const since = lastReadAt ? Date.parse(lastReadAt) : Number.NaN;
  return messages.filter((m) => {
    if (m.mine) return false;
    if (!Number.isFinite(since)) return true;
    const at = m.createdAt ? Date.parse(m.createdAt) : Number.NaN;
    return !Number.isFinite(at) || at > since;
  }).length;
}

/** Optional guest phone: empty is fine; if given it must look dialable. */
export function isAcceptableGuestPhone(input: string): boolean {
  const trimmed = input.trim();
  if (!trimmed) return true;
  const digits = trimmed.replace(/\D/g, "");
  return digits.length >= 7 && digits.length <= 15 && /^\+?[\d\s()-]+$/.test(trimmed);
}

/** Storefront is English today (html lang="en"); bn activates only when
 *  the server config or document language says so — one language per surface. */
export function resolveWebsiteChatLocale(
  configLocale: "en" | "bn" | null,
  documentLang: string | null | undefined,
): "en" | "bn" {
  if (configLocale) return configLocale;
  return documentLang?.toLowerCase().startsWith("bn") ? "bn" : "en";
}

export const WEBSITE_CHAT_STRINGS = {
  en: {
    liveChat: "Live Chat",
    close: "Close live chat",
    open: "Open live chat",
    online: "Online",
    offline: "Offline",
    typing: "Typing…",
    nameLabel: "Your name (optional)",
    phoneLabel: "Phone number (optional)",
    phoneInvalid: "Please enter a valid phone number, or leave it blank.",
    startHint: "Send us a message and we will reply here.",
    messageLabel: "Message",
    messagePlaceholder: "Type your message…",
    send: "Send message",
    sending: "Sending…",
    failed: "Could not send. Tap to retry.",
    loadEarlier: "Load earlier messages",
    error: "Live chat is unavailable right now. Please try again in a moment.",
    unread: (n: number) => `${n} unread message${n === 1 ? "" : "s"}`,
  },
  bn: {
    liveChat: "লাইভ চ্যাট",
    close: "লাইভ চ্যাট বন্ধ করুন",
    open: "লাইভ চ্যাট খুলুন",
    online: "অনলাইন",
    offline: "অফলাইন",
    typing: "টাইপ করছেন…",
    nameLabel: "আপনার নাম (ঐচ্ছিক)",
    phoneLabel: "ফোন নম্বর (ঐচ্ছিক)",
    phoneInvalid: "সঠিক ফোন নম্বর দিন, অথবা খালি রাখুন।",
    startHint: "মেসেজ পাঠান, আমরা এখানেই উত্তর দেব।",
    messageLabel: "মেসেজ",
    messagePlaceholder: "আপনার মেসেজ লিখুন…",
    send: "মেসেজ পাঠান",
    sending: "পাঠানো হচ্ছে…",
    failed: "পাঠানো যায়নি। আবার চেষ্টা করতে ট্যাপ করুন।",
    loadEarlier: "আগের মেসেজ দেখুন",
    error: "লাইভ চ্যাট এখন পাওয়া যাচ্ছে না। কিছুক্ষণ পর আবার চেষ্টা করুন।",
    unread: (n: number) => `${n}টি অপঠিত মেসেজ`,
  },
} as const;

/** Same base rule as lib/api-client getBaseUrl, without its auth interceptors. */
export function websiteChatApiBase(): string {
  if (typeof window !== "undefined" && !window.location.hostname.includes("localhost")) {
    return "/api";
  }
  return process.env.NEXT_PUBLIC_API_URL || "http://localhost:4000/api";
}

export async function websiteChatFetch(
  path: string,
  init: RequestInit & { visitorToken?: string } = {},
): Promise<{ ok: boolean; status: number; data: Raw }> {
  const { visitorToken, headers, ...rest } = init;
  const res = await fetch(`${websiteChatApiBase()}${path}`, {
    ...rest,
    headers: {
      "Content-Type": "application/json",
      ...(visitorToken
        ? { Authorization: `Bearer ${visitorToken}`, "x-visitor-token": visitorToken }
        : {}),
      ...(headers as Record<string, string> | undefined),
    },
  });
  let data: Raw = {};
  try {
    data = asRecord(await res.json());
  } catch {
    data = {};
  }
  return { ok: res.ok, status: res.status, data };
}

export function readStoredSession(): { visitorToken: string; conversationId: string } {
  try {
    return {
      visitorToken: window.localStorage.getItem(VISITOR_TOKEN_KEY) || "",
      conversationId: window.localStorage.getItem(CONVERSATION_KEY) || "",
    };
  } catch {
    return { visitorToken: "", conversationId: "" };
  }
}

export function storeSession(visitorToken: string, conversationId?: string | null) {
  try {
    window.localStorage.setItem(VISITOR_TOKEN_KEY, visitorToken);
    if (conversationId) window.localStorage.setItem(CONVERSATION_KEY, conversationId);
  } catch {
    /* private mode: chat still works for this page view */
  }
}

export function clearStoredSession() {
  try {
    window.localStorage.removeItem(VISITOR_TOKEN_KEY);
    window.localStorage.removeItem(CONVERSATION_KEY);
    window.localStorage.removeItem(LAST_READ_KEY);
  } catch {
    /* ignore */
  }
}
