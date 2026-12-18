import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import BottomNav from '../BottomNav';
import HeroSlideshow from '../HeroSlideshow';

const nav = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => nav.pathname }));

describe('mobile tap targets', () => {
  it('bottom nav items are at least 44px and return after PDP', () => {
    nav.pathname = '/products/example';
    const { container, rerender } = render(<BottomNav />);
    expect(container.querySelector('nav')).toBeNull();

    nav.pathname = '/';
    rerender(<BottomNav />);
    for (const name of ['Home', 'Open menu', 'Shop', 'Search', 'Account']) {
      const el = screen.getByRole(name === 'Open menu' || name === 'Search' ? 'button' : 'link', { name: new RegExp(name) });
      expect(el.className).toContain('min-h-11');
      expect(el.className).toContain('min-w-11');
    }
    expect(screen.getByRole('link', { name: /Home/ })).toHaveAttribute('aria-current', 'page');
    // 299px: outer px-2 + item px-0.5 reclaims label room so the last
    // item ("Account") is not clipped by the pill edge; label contained.
    const account = screen.getByRole('link', { name: /Account/ });
    expect(account.className).toContain('px-0.5');
    expect(account.querySelector('span')?.className).toContain('max-w-full');
    expect(account.querySelector('span')?.className).toContain('truncate');
    expect(container.querySelector('nav')?.parentElement?.className).toContain('px-2');
  });

  it('hero carousel arrows and dots are at least 44px', () => {
    render(<HeroSlideshow slides={[{ image: '/a.jpg' }, { image: '/b.jpg' }]} />);
    for (const name of ['Previous slide', 'Next slide', 'Go to slide 1', 'Go to slide 2']) {
      const el = screen.getByRole('button', { name });
      expect(el.className).toContain('h-11');
      expect(el.className).toContain('w-11');
    }
  });
});
