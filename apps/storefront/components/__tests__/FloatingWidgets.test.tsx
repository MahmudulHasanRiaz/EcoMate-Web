// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const mockConfig = vi.hoisted(() => ({
  current: null as any,
}));

vi.mock('next/navigation', () => ({ usePathname: () => '/' }));
vi.mock('@/context/CartContext', () => ({
  useCart: () => ({ cartCount: 0, cartTotal: 0, cartLoaded: true, setIsCartOpen: vi.fn() }),
}));
vi.mock('@/context/StorefrontConfigContext', () => ({
  useStorefrontConfig: () => ({ config: mockConfig.current }),
}));
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: any) => <>{children}</>,
  motion: {
    div: ({ children, initial, animate, exit, transition, ...props }: any) => <div {...props}>{children}</div>,
    a: ({ children, initial, animate, exit, transition, ...props }: any) => <a {...props}>{children}</a>,
    button: ({ children, initial, animate, exit, transition, ...props }: any) => <button {...props}>{children}</button>,
  },
}));

import FloatingWidgets from '../FloatingWidgets';

function baseConfig(overrides: any = {}) {
  return {
    social: { whatsapp: '', messengerUsername: '' },
    store: { phone: '' },
    currency: { symbol: 'Tk ' },
    branding: { colors: { primary: '#123456', accent: '#abcdef' } },
    ...overrides,
  };
}

let container: HTMLDivElement;
let root: Root;

function renderWidget() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => {
    root.render(<FloatingWidgets />);
  });
  return container;
}

describe('FloatingWidgets viewport placement', () => {
  beforeEach(() => {
    mockConfig.current = baseConfig({
      social: { whatsapp: '8801000000000', messengerUsername: 'shop' },
      store: { phone: '8801000000000' },
    });
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
  });

  it('stacks above the live-chat corner via the offset variable and respects safe areas', () => {
    const html = renderWidget().innerHTML;
    expect(html).toContain('var(--ecomate-live-chat-offset,0px)');
    expect(html).toContain('env(safe-area-inset-bottom)');
    expect(html).toContain('safe-area-inset-right');
    expect(html).toContain('5.75rem+env(safe-area-inset-bottom)');
    const cart = container.querySelector('#floating-cart');
    expect(cart?.tagName).toBe('BUTTON');
    expect(cart).toHaveAttribute('tabindex', '-1');
  });
});

describe('FloatingWidgets live chat integration', () => {
  beforeEach(() => {
    mockConfig.current = baseConfig(); // no contact channels configured
    delete document.documentElement.dataset.ecomateLiveChat;
    delete document.documentElement.dataset.ecomateLiveChatUnread;
  });

  afterEach(() => {
    act(() => root?.unmount());
    container?.remove();
    delete document.documentElement.dataset.ecomateLiveChat;
    delete document.documentElement.dataset.ecomateLiveChatUnread;
  });

  it('stays hidden with no channels and no live chat', () => {
    expect(renderWidget().innerHTML).not.toContain('Open chat options');
  });

  it('shows the single support entry with a Live Chat row + unread badge when announced', () => {
    document.documentElement.dataset.ecomateLiveChat = '1';
    document.documentElement.dataset.ecomateLiveChatUnread = '3';
    const el = renderWidget();
    const toggle = el.querySelector('button[aria-label*="3 unread"]');
    expect(toggle).not.toBeNull();
    act(() => { (toggle as HTMLButtonElement).click(); });
    const liveChat = el.querySelector('button[aria-label^="Live Chat"]');
    expect(liveChat).not.toBeNull();
    let opened = false;
    const onOpen = () => { opened = true; };
    window.addEventListener('ecomate:open-live-chat', onOpen);
    act(() => { (liveChat as HTMLButtonElement).click(); });
    window.removeEventListener('ecomate:open-live-chat', onOpen);
    expect(opened).toBe(true);
  });

  it('announces support presence for the chat widget handshake', () => {
    renderWidget();
    expect(document.documentElement.dataset.ecomateSupport).toBe('1');
  });
});
