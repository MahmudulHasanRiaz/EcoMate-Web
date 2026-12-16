// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import {
  countUnread,
  isAcceptableGuestPhone,
  mergeWebsiteChatMessages,
  normalizeWebsiteChatConfig,
  normalizeWebsiteChatMessage,
  resolveWebsiteChatLocale,
} from "../website-chat";

describe("normalizeWebsiteChatConfig", () => {
  it("is disabled unless enabled is exactly true", () => {
    expect(normalizeWebsiteChatConfig({}).enabled).toBe(false);
    expect(normalizeWebsiteChatConfig({ enabled: "yes" }).enabled).toBe(false);
    expect(normalizeWebsiteChatConfig(null).enabled).toBe(false);
    expect(normalizeWebsiteChatConfig({ enabled: true }).enabled).toBe(true);
  });

  it("never invents greeting, away message or presence", () => {
    const config = normalizeWebsiteChatConfig({ enabled: true });
    expect(config.greeting).toBeNull();
    expect(config.awayMessage).toBeNull();
    expect(config.online).toBeNull();
    expect(config.brandColor).toBeNull();
  });

  it("accepts only hex brand colours and clamps numeric hints", () => {
    expect(normalizeWebsiteChatConfig({ brandColor: "red" }).brandColor).toBeNull();
    expect(normalizeWebsiteChatConfig({ brandColor: "#1446CB" }).brandColor).toBe("#1446CB");
    expect(normalizeWebsiteChatConfig({ maxMessageLength: 5 }).maxMessageLength).toBe(2000);
    expect(normalizeWebsiteChatConfig({ pollIntervalMs: 1 }).pollIntervalMs).toBe(15000);
  });
});

describe("normalizeWebsiteChatMessage", () => {
  it("maps INBOUND to visitor and OUTBOUND to store", () => {
    expect(
      normalizeWebsiteChatMessage({ id: "1", body: "hi", direction: "INBOUND" })?.mine,
    ).toBe(true);
    expect(
      normalizeWebsiteChatMessage({ id: "2", body: "hello", direction: "OUTBOUND" })?.mine,
    ).toBe(false);
  });

  it("hides internal notes and empty rows", () => {
    expect(
      normalizeWebsiteChatMessage({ id: "3", body: "note", isInternal: true }),
    ).toBeNull();
    expect(normalizeWebsiteChatMessage({ id: "4", body: "  " })).toBeNull();
    expect(normalizeWebsiteChatMessage(null)).toBeNull();
  });
});

describe("merge + unread", () => {
  it("replaces the optimistic row with the server row, no duplicates", () => {
    const optimistic = [
      { id: "web-1", body: "hi", mine: true, createdAt: null, clientMessageId: "web-1", pending: true },
    ];
    const merged = mergeWebsiteChatMessages(optimistic, [
      { id: "srv-1", body: "hi", mine: true, createdAt: "2026-12-16T00:00:00Z", clientMessageId: "web-1" },
      { id: "srv-1", body: "hi", mine: true, createdAt: "2026-12-16T00:00:00Z", clientMessageId: "web-1" },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe("srv-1");
    expect(merged[0].pending).toBe(false);
  });

  it("counts only store messages after last read", () => {
    const messages = [
      { id: "1", body: "a", mine: false, createdAt: "2026-12-16T00:00:00Z", clientMessageId: null },
      { id: "2", body: "b", mine: true, createdAt: "2026-12-16T01:00:00Z", clientMessageId: null },
      { id: "3", body: "c", mine: false, createdAt: "2026-12-16T02:00:00Z", clientMessageId: null },
    ];
    expect(countUnread(messages, "2026-12-16T00:30:00Z")).toBe(1);
    expect(countUnread(messages, null)).toBe(2);
  });
});

describe("guest phone + locale", () => {
  it("phone is optional but must be dialable when given", () => {
    expect(isAcceptableGuestPhone("")).toBe(true);
    expect(isAcceptableGuestPhone("01712345678")).toBe(true);
    expect(isAcceptableGuestPhone("+880 1712-345678")).toBe(true);
    expect(isAcceptableGuestPhone("abc")).toBe(false);
    expect(isAcceptableGuestPhone("123")).toBe(false);
  });

  it("locale follows config, then document language, else English", () => {
    expect(resolveWebsiteChatLocale("bn", "en")).toBe("bn");
    expect(resolveWebsiteChatLocale(null, "bn-BD")).toBe("bn");
    expect(resolveWebsiteChatLocale(null, "en")).toBe("en");
    expect(resolveWebsiteChatLocale(null, undefined)).toBe("en");
  });
});
