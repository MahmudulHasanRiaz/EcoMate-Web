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
  useCart: () => ({ cartCount: 0, cartTotal: 0, setIsCartOpen: vi.fn() }),
}));
vi.mock('@/context/StorefrontConfigContext', () => ({
  useStorefrontConfig: () => ({ config: mockConfig.current }),
}));
vi.mock('motion/react', () => ({
  AnimatePresence: ({ children }: any) => <>{children}</>,
  motion: {
    div: ({ children, initial, animate, exit, transition, ...props }: any) => <div {...props}>{children}</div>,
    a: ({ children, initial, animate, exit, transition, ...props }: any) => <a {...props}>{children}</a>,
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
  });
});
