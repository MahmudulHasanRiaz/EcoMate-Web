import { useLayout } from '@/context/layout-provider'
import { usePanel } from '@/context/panel-provider'
import { Sidebar, SidebarContent, SidebarFooter, SidebarHeader, SidebarRail } from '@/components/ui/sidebar'
import { sidebarData } from './data/sidebar-data'
import { NavGroup } from './nav-group'
import { TeamSwitcher } from './team-switcher'
import { useLicenseStore } from '@/stores/license-store'
import { useAuthStore } from '@/stores/auth-store'
import { filterNavItems } from './data/sidebar-filter'
import { NavUser } from './nav-user'
import { useIsMobile } from '@/hooks/use-mobile'
import { useAttendancePresence } from '@/lib/attendance-presence'

const EMPTY_PERMISSIONS: string[] = []

export function AppSidebar() {
  const { collapsible, variant } = useLayout()
  const { activePanel } = usePanel()
  const features = useLicenseStore((s) => s.features)
  const permissions = useAuthStore((s) => s.auth.user?.permissions) ?? EMPTY_PERMISSIONS
  const isMobile = useIsMobile()
  const clockApplicable = useAttendancePresence((s) => s.clockApplicable)

  // Support Enquiries is licence-gated (admin_support_enquiries); the
  // static sidebar data predates that key, so attach the gate here.
  const gateSupportEnquiries = (items: typeof sidebarData.navGroups[number]['items']) =>
    items.map((item) =>
      'url' in item && item.url === '/op/support-enquiries'
        ? { ...item, feature: 'admin_support_enquiries' }
        : item,
    )

  const mainGroups = sidebarData.navGroups
    .filter((g) => g.title !== 'Secondary' && (!g.panel || g.panel === activePanel))
    .map((g) => ({ ...g, items: filterNavItems(gateSupportEnquiries(g.items), features, permissions) }))
    .filter((g) => g.items.length > 0)

  const secondaryGroup = sidebarData.navGroups.find((g) => g.title === 'Secondary')
  const footerItems = secondaryGroup?.items.filter(
    (item) => !item.panel || item.panel === activePanel
  )
  const filteredFooter = footerItems ? filterNavItems(footerItems, features, permissions) : []

  return (
    <Sidebar collapsible={collapsible} variant={variant}>
      <SidebarHeader>
        <TeamSwitcher />
      </SidebarHeader>
      <SidebarContent>
        {/* No scroll-fade mask here: the old `sidebar-fade` sticky
            gradient pseudo-elements permanently overlaid the top and
            bottom 1.25rem of the nav, making the first/last items look
            clipped. The content scrolls (overflow-y-auto) between the
            pinned header/footer instead. */}
        <nav aria-label='Primary' className='min-h-0 pb-3'>
          {mainGroups.map((props, idx) => (
            <NavGroup key={props.title || props.panel || idx} {...props} />
          ))}
        </nav>
      </SidebarContent>
      <SidebarFooter>
        {filteredFooter.length > 0 && (
          <NavGroup title='' items={filteredFooter} />
        )}
        {/* Mobile + attendance clock in the header → account widget
            lives here at the sidebar bottom instead (Boss 2026-12-21).
            Desktop keeps account in the header beside the clock. */}
        {isMobile && clockApplicable === true && (
          <div className='border-t border-border/60 pt-1.5'>
            <NavUser variant='sidebar' />
          </div>
        )}
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  )
}
