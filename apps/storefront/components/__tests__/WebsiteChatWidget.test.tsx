// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import React, { act } from "react";
import { createRoot, Root } from "react-dom/client";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockConfig = vi.hoisted(() => ({ current: null as any }));
const socketHandlers = vi.hoisted(() => ({ current: {} as Record<string, (e: any) => void> }));

vi.mock("@/context/StorefrontConfigContext", () => ({
  useStorefrontConfig: () => ({ config: mockConfig.current }),
}));
vi.mock("socket.io-client", () => ({
  io: () => ({
    on: (event: string, handler: (e: any) => void) => {
      socketHandlers.current[event] = handler;
    },
    disconnect: vi.fn(),
  }),
}));

import WebsiteChatWidget from "../WebsiteChatWidget";

function baseConfig(licenseFeatures: string[]) {
  return {
    store: { name: "Test Store" },
    branding: { colors: { primary: "#1446CB" } },
    licenseFeatures,
  };
}

let container: HTMLDivElement;
let root: Root;
let fetchMock: ReturnType<typeof vi.fn>;

function jsonResponse(body: unknown, ok = true, status = 200) {
  return Promise.resolve({
    ok,
    status,
    json: () => Promise.resolve(body),
  } as Response);
}

async function renderWidget() {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(<WebsiteChatWidget />);
  });
  return container;
}

function setValue(el: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto =
    el instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("WebsiteChatWidget gating", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.ecomateSupport;
    delete document.documentElement.dataset.ecomateLiveChat;
    socketHandlers.current = {};
    fetchMock = vi.fn((url: string) => {
      if (url.includes("/inbox/website/config"))
        return jsonResponse({ enabled: true, greeting: "Assalamu alaikum!" });
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    vi.unstubAllGlobals();
  });

  it("renders nothing and makes no request without both licence features", async () => {
    mockConfig.current = baseConfig(["storefront_live_chat"]);
    const html = (await renderWidget()).innerHTML;
    expect(html).toBe("");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("renders nothing when the server config says disabled", async () => {
    mockConfig.current = baseConfig(["storefront_live_chat", "inbox_website_chat"]);
    fetchMock.mockImplementation(() => jsonResponse({ enabled: false }));
    expect((await renderWidget()).innerHTML).toBe("");
    expect(document.documentElement.dataset.ecomateLiveChat).toBeUndefined();
  });

  it("announces availability to the support menu instead of stacking a launcher", async () => {
    mockConfig.current = baseConfig(["storefront_live_chat", "inbox_website_chat"]);
    document.documentElement.dataset.ecomateSupport = "1";
    const el = await renderWidget();
    expect(document.documentElement.dataset.ecomateLiveChat).toBe("1");
    expect(el.querySelector("button")).toBeNull(); // no own launcher
    await act(async () => {
      window.dispatchEvent(new Event("ecomate:open-live-chat"));
    });
    expect(el.querySelector('[role="dialog"]')).not.toBeNull();
    expect(el.textContent).toContain("Assalamu alaikum!"); // config greeting only
    expect(el.textContent).not.toContain("Online"); // no presence claim
  });

  it("shows its own launcher when no support menu is present", async () => {
    mockConfig.current = baseConfig(["*"]);
    const el = await renderWidget();
    const launcher = el.querySelector('button[aria-label="Open live chat"]');
    expect(launcher).not.toBeNull();
  });
});

describe("WebsiteChatWidget session + messages", () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset.ecomateSupport;
    socketHandlers.current = {};
    mockConfig.current = baseConfig(["storefront_live_chat", "inbox_website_chat"]);
  });

  afterEach(async () => {
    await act(async () => root?.unmount());
    container?.remove();
    vi.unstubAllGlobals();
  });

  it("creates a guest session on first send and persists the visitor token", async () => {
    fetchMock = vi.fn((url: string, init?: RequestInit) => {
      if (url.includes("/inbox/website/config")) return jsonResponse({ enabled: true });
      if (url.includes("/inbox/website/session"))
        return jsonResponse({ visitorToken: "vt-1", conversationId: "c-1" });
      if (url.includes("/inbox/website/messages") && init?.method === "POST")
        return jsonResponse({
          id: "m-1",
          body: "Hello",
          direction: "INBOUND",
          clientMessageId: JSON.parse(String(init.body)).clientMessageId,
        });
      return jsonResponse({ items: [] });
    });
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderWidget();
    await act(async () => {
      el.querySelector<HTMLButtonElement>('button[aria-label="Open live chat"]')?.click();
    });
    // Guest name/phone are optional: send with both blank.
    const textarea = el.querySelector<HTMLTextAreaElement>("#website-chat-message")!;
    await act(async () => setValue(textarea, "Hello"));
    await act(async () => {
      el.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')?.click();
    });
    expect(localStorage.getItem("ecomate.websiteChat.visitorToken")).toBe("vt-1");
    expect(el.textContent).toContain("Hello");
    const messageCall = fetchMock.mock.calls.find(
      ([url, init]: any[]) => url.includes("/messages") && init?.method === "POST",
    );
    expect(messageCall![1].headers.Authorization).toBe("Bearer vt-1");
    expect(messageCall![1].headers["x-visitor-token"]).toBe("vt-1");
  });

  it("restores history for a returning visitor and badges unread store replies", async () => {
    localStorage.setItem("ecomate.websiteChat.visitorToken", "vt-9");
    localStorage.setItem("ecomate.websiteChat.lastReadAt", "2026-12-16T00:00:00Z");
    fetchMock = vi.fn((url: string) => {
      if (url.includes("/inbox/website/config")) return jsonResponse({ enabled: true });
      if (url.includes("/inbox/website/messages"))
        return jsonResponse({
          items: [
            { id: "m-2", body: "Your order is ready", direction: "OUTBOUND", createdAt: "2026-12-16T01:00:00Z" },
          ],
        });
      return jsonResponse({});
    });
    vi.stubGlobal("fetch", fetchMock);
    const el = await renderWidget();
    expect(document.documentElement.dataset.ecomateLiveChatUnread).toBe("1");
    expect(el.textContent).toContain("1"); // badge on own launcher
    await act(async () => {
      el.querySelector<HTMLButtonElement>('button[aria-label^="Open live chat"]')?.click();
    });
    expect(el.textContent).toContain("Your order is ready");
    expect(document.documentElement.dataset.ecomateLiveChatUnread).toBe("0");
  });

  it("clears a dead visitor token on 401 instead of erroring forever", async () => {
    localStorage.setItem("ecomate.websiteChat.visitorToken", "vt-dead");
    fetchMock = vi.fn((url: string) => {
      if (url.includes("/inbox/website/config")) return jsonResponse({ enabled: true });
      return jsonResponse({}, false, 401);
    });
    vi.stubGlobal("fetch", fetchMock);
    await renderWidget();
    expect(localStorage.getItem("ecomate.websiteChat.visitorToken")).toBeNull();
  });
});
