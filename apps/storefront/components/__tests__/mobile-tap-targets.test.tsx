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
