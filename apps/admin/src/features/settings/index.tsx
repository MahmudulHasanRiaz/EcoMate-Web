import { useState } from 'react'
import { Outlet, useLocation } from '@tanstack/react-router'
import { Monitor, Palette, UserCog, HardDrive, CreditCard, Settings as SettingsIcon, Truck, RefreshCw, Store, Package, FileText, Radio, List, Mail, Key, Shield, Printer, Smartphone, MessageSquareText } from 'lucide-react'
import { Separator } from '@/components/ui/separator'
import { Header } from '@/components/layout/header'
import { Main } from '@/components/layout/main'
import { ProfileDropdown } from '@/components/profile-dropdown'
import { GlobalSearchBar } from '@/components/global-search-bar'
import { ThemeSwitch } from '@/components/theme-switch'
import { Skeleton } from '@/components/ui/skeleton'
import { SidebarNav } from './components/sidebar-nav'
import { useAuthStore } from '@/stores/auth-store'
import { canAccessLicense } from '@/lib/license-access'

export function Settings() {
  const { pathname } = useLocation()
  const authUser = useAuthStore((s) => s.auth.user)
  const showLicense = canAccessLicense(authUser?.role, authUser?.permissions)
  const isMon = pathname.includes('/mon/')
  const [isLoading] = useState(false)

  const opNavGroups = [
    {
      groupLabel: 'Profile',
      items: [
        { title: 'Profile', href: '/op/settings/personal', icon: <UserCog size={18} /> },
      ],
    },
  ]

  const monNavGroups = [
    {
      groupLabel: 'General',
      items: [
        { title: 'System Settings', href: '/mon/settings/general', icon: <SettingsIcon size={18} /> },
      ],
    },
    {
      groupLabel: 'Storefront',
      items: [
      { title: 'Storefront', href: '/mon/settings/storefront', icon: <Store size={18} />, feature: 'storefront', lockedWhenUnlicensed: true },
      { title: 'Homepage Sections', href: '/mon/settings/homepage', icon: <Monitor size={18} />, feature: 'admin_cms', lockedWhenUnlicensed: true },
      { title: 'Branding & Identity', href: '/mon/settings/branding', icon: <Palette size={18} /> },
      ],
    },
    {
      groupLabel: 'Integrations',
      items: [
        { title: 'Payment Gateways', href: '/mon/settings/gateways', icon: <CreditCard size={18} />, feature: 'admin_payments', lockedWhenUnlicensed: true },
        { title: 'Inventory', href: '/mon/settings/inventory', icon: <Package size={18} /> },
        { title: 'Courier', href: '/mon/settings/courier', icon: <Truck size={18} />, feature: 'admin_courier', lockedWhenUnlicensed: true },
        { title: 'Shipping', href: '/mon/settings/shipping', icon: <Package size={18} /> },
        { title: 'Tracking & Analytics', href: '/mon/settings/tracking', icon: <Radio size={18} />, feature: 'admin_tracking', lockedWhenUnlicensed: true },
        { title: 'SMTP / Email', href: '/mon/settings/smtp', icon: <Mail size={18} />, feature: 'smtp_server', lockedWhenUnlicensed: true },
        { title: 'Auth & Integrations', href: '/mon/settings/auth', icon: <Shield size={18} /> },
        { title: 'Unified Inbox', href: '/mon/settings/inbox', icon: <MessageSquareText size={18} />, feature: 'admin_unified_inbox', lockedWhenUnlicensed: true },
      ],
    },
    {
      groupLabel: 'Content',
      items: [
        { title: 'Menu', href: '/mon/settings/menu', icon: <List size={18} />, feature: 'admin_cms', lockedWhenUnlicensed: true },
        { title: 'Storage', href: '/mon/settings/storage', icon: <HardDrive size={18} />, feature: 's3_storage', lockedWhenUnlicensed: true },
      ],
    },
    {
      groupLabel: 'System',
      items: [
        { title: 'Order Statuses', href: '/mon/settings/order-statuses', icon: <RefreshCw size={18} /> },
        ...(showLicense ? [{ title: 'License Settings', href: '/mon/settings/license', icon: <Key size={18} /> }] : []),
        { title: 'Mobile App', href: '/mon/settings/mobile', icon: <Smartphone size={18} />, feature: 'mobile_distribution', lockedWhenUnlicensed: true },
        { title: 'Price Label', href: '/mon/settings/price-label', icon: <Printer size={18} />, feature: 'admin_price_tags', lockedWhenUnlicensed: true },
      ],
    },
  ]

  const navGroups = isMon ? monNavGroups : opNavGroups

  if (isLoading) {
    return (
      <Main>
        <div className='p-6 space-y-4'>
          <Skeleton className='h-8 w-48' />
          <Skeleton className='h-96 w-full rounded-lg' />
        </div>
      </Main>
    )
  }

  return (
    <>
      <Header>
        <GlobalSearchBar className='me-auto' />
        <ThemeSwitch />
        <ProfileDropdown />
      </Header>

      <Main fixed>
        <h1 className='text-xl font-bold tracking-tight'>Settings</h1>
        <Separator className='my-3' />
        {/* Single-nav settings: the main sidebar is the only rail. Settings
            sections are one compact horizontal bar (grouped, scrollable),
            so the form gets the full content width on every screen. */}
        <SidebarNav groups={navGroups} />
        <div className='mt-3 flex w-full min-w-0 flex-1 overflow-y-auto'>
          <Outlet />
        </div>
      </Main>
    </>
  )
}
