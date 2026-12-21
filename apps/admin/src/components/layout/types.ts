import { type LinkProps } from '@tanstack/react-router'

type User = {
  name: string
  email: string
  avatar: string
}

type Team = {
  name: string
  logo: React.ElementType
  plan: string
}

/** Group hue — drives the 20px icon chip tint. From the fixed palette. */
export type HueName = 'info' | 'success' | 'warning' | 'danger' | 'violet' | 'cyan' | 'pink' | 'neutral'

type BaseNavItem = {
  title: string
  badge?: string
  icon?: React.ElementType
  feature?: string
  /** OR-gate: visible when ANY listed licence feature is present (e.g. Website = internal storefront OR external stores). */
  anyFeature?: string[]
  /**
   * Q-L7: when true, an unlicensed item stays visible as a locked entry
   * linking to /license-denied (upgrade path) instead of being hidden.
   * Opt-in per item so existing entries keep today's hide behaviour until
   * grandfather licences (Q-L5) are issued — demo must not change.
   */
  lockedWhenUnlicensed?: boolean
  /** Set by filterNavItems on the locked copy it returns. */
  locked?: boolean
  /** Search params for the link (locked entries carry { feature }). */
  search?: Record<string, string>
  permissions?: string[]
  panel?: 'operational' | 'monitoring' | 'hr'
  /** Presentational section grouping (label + icon-chip hue). */
  section?: { label: string; hue: HueName }
}

type NavLink = BaseNavItem & {
  url: LinkProps['to'] | (string & {})
  items?: never
}

type NavCollapsible = BaseNavItem & {
  items: (BaseNavItem & { url: LinkProps['to'] | (string & {}) })[]
  url?: never
}

type NavItem = NavCollapsible | NavLink

type NavGroup = {
  title: string
  panel?: string
  icon?: React.ElementType
  items: NavItem[]
}

type SidebarData = {
  user: User
  teams: Team[]
  navGroups: NavGroup[]
}

export type { SidebarData, NavGroup, NavItem, NavCollapsible, NavLink }
