import { describe, expect, it } from 'vitest'
import {
  brandAccentVars,
  onBrandForeground,
  resolveBrandPrimary,
  resolveInitialTheme,
} from './brand-paint'

describe('resolveBrandPrimary', () => {
  it('accepts #rgb and #rrggbb, trimmed', () => {
    expect(resolveBrandPrimary('#1446CB')).toBe('#1446CB')
    expect(resolveBrandPrimary(' #abc ')).toBe('#abc')
  })

  it('returns null when absent or invalid (absent = theme default)', () => {
    expect(resolveBrandPrimary(undefined)).toBeNull()
    expect(resolveBrandPrimary(null)).toBeNull()
    expect(resolveBrandPrimary('')).toBeNull()
    expect(resolveBrandPrimary('blue')).toBeNull()
    expect(resolveBrandPrimary('#12345')).toBeNull()
    expect(resolveBrandPrimary('1446CB')).toBeNull()
  })
})

describe('brandAccentVars', () => {
  it('returns null when no colour is configured', () => {
    expect(brandAccentVars(undefined)).toBeNull()
    expect(brandAccentVars('')).toBeNull()
  })

  it('drives primary/ring/sidebar from the configured colour only', () => {
    const vars = brandAccentVars('#1446CB')
    expect(vars).not.toBeNull()
    expect(vars?.['--brand-accent']).toBe('#1446CB')
    expect(vars?.['--primary']).toBe('#1446CB')
    expect(vars?.['--sidebar-primary']).toBe('#1446CB')
    expect(vars?.['--primary-soft']).toContain('#1446CB')
    expect(vars?.['--ring']).toContain('#1446CB')
    // Semantic colours are never owned by the accent.
    expect(vars).not.toHaveProperty('--destructive')
    expect(vars).not.toHaveProperty('--success')
    expect(vars).not.toHaveProperty('--warning')
  })
})

describe('onBrandForeground', () => {
  it('picks white on dark brands and black on light brands', () => {
    expect(onBrandForeground('#1446CB')).toBe('#ffffff')
    expect(onBrandForeground('#000000')).toBe('#ffffff')
    expect(onBrandForeground('#ffffff')).toBe('#000000')
    expect(onBrandForeground('#facc15')).toBe('#000000')
  })
})

describe('resolveInitialTheme', () => {
  it('honours the stored cookie over the OS setting', () => {
    expect(resolveInitialTheme('dark', false)).toBe('dark')
    expect(resolveInitialTheme('light', true)).toBe('light')
  })

  it('falls back to the OS setting for system/absent', () => {
    expect(resolveInitialTheme('system', true)).toBe('dark')
    expect(resolveInitialTheme('system', false)).toBe('light')
    expect(resolveInitialTheme(null, true)).toBe('dark')
    expect(resolveInitialTheme(null, false)).toBe('light')
  })
})
