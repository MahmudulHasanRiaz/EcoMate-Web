import { useEffect, useMemo, useState } from 'react'
import { EcoMateLoader } from '@/assets/ecomate-loader'
import { useBlocker } from '@tanstack/react-router'
import { Separator } from '@/components/ui/separator'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { useStorefrontSettings } from '@/features/settings/storefront/hooks/use-storefront-settings'
import { CommandPalette, useCommandPalette } from '@/features/settings/storefront/components/command-palette'
import { IdentityStoreSection } from '@/features/settings/storefront/components/sections/identity-store'
import { IdentityBrandsSection } from '@/features/settings/storefront/components/sections/identity-brands'
import { VisualsHeroSection } from '@/features/settings/storefront/components/sections/visuals-hero'
import { VisualsFooterSection } from '@/features/settings/storefront/components/sections/visuals-footer'
import { DiscoverySeoSection } from '@/features/settings/storefront/components/sections/discovery-seo'
import { DiscoverySocialSection } from '@/features/settings/storefront/components/sections/discovery-social'
import { CommerceCheckoutSection } from '@/features/settings/storefront/components/sections/commerce-checkout'
import { CommerceOrderSection } from '@/features/settings/storefront/components/sections/commerce-order'
import { CommerceDeliveryInfoSection } from '@/features/settings/storefront/components/sections/commerce-delivery-info'
import { CommerceThankYouSection } from '@/features/settings/storefront/components/sections/commerce-thank-you'
import { CatalogDisplaySection } from '@/features/settings/storefront/components/sections/catalog-display'
import {
  getAllSections,
  type SectionId,
} from '@/features/settings/storefront/lib/categories'
import { Button } from '@/components/ui/button'
import { PageInfo } from '@/components/page-info'

export function StorefrontSettings() {
  const hook = useStorefrontSettings()
  const palette = useCommandPalette()
  const [activeSectionId, setActiveSectionId] = useState<SectionId>('identity-store')

  const allSections = useMemo(() => getAllSections(), [])

  useEffect(() => {
    const sectionElements = allSections
      .map(s => document.querySelector(`[data-section-id="${s.id}"]`))
      .filter(Boolean) as HTMLElement[]

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const id = entry.target.getAttribute('data-section-id') as SectionId
            if (id) setActiveSectionId(id)
          }
        }
      },
      { rootMargin: '-10% 0px -60% 0px', threshold: 0.4 }
    )

    sectionElements.forEach(el => observer.observe(el))
    return () => observer.disconnect()
  }, [allSections])

  const dirtySectionIds = useMemo(() => {
    return new Set(allSections.filter(s => hook.isSectionDirty(s.id)).map(s => s.id))
  }, [allSections, hook])

  const blocker = useBlocker({
    shouldBlockFn: () => dirtySectionIds.size > 0,
    enableBeforeUnload: true,
  }) as any

  const handleBlockerProceed = () => {
    blocker.proceed?.()
  }

  const handleBlockerReset = () => {
    blocker.reset?.()
  }

  const handleSectionClick = (sectionId: SectionId) => {
    const el = document.querySelector(`[data-section-id="${sectionId}"]`)
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  if (hook.isLoading) {
    return (
      <div className='flex items-center justify-center min-h-[400px]'>
        <EcoMateLoader size="md" className='text-primary' />
      </div>
    )
  }

  return (
    <div className='space-y-3 w-full pb-6'>
      <div className='flex items-center gap-1.5'>
        <h2 className='text-lg font-bold tracking-tight'>Storefront Settings</h2>
      </div>
      <Separator className='my-3' />

      <div className='sticky top-0 z-10 flex overflow-x-auto gap-1.5 rounded-[4px] border bg-card p-1.5 no-scrollbar'>
        {allSections.map(section => {
          const Icon = section.icon
          const isActive = section.id === activeSectionId
          const isDirty = dirtySectionIds.has(section.id)
          return (
            <button
              key={section.id}
              onClick={() => handleSectionClick(section.id)}
              className={`snap-start shrink-0 flex items-center gap-1.5 px-2.5 h-8 text-xs rounded-[4px] border transition-colors ${
                isActive
                  ? 'bg-primary-soft text-primary-ink border-primary/30 font-medium'
                  : 'border-transparent text-foreground/70 hover:text-foreground hover:bg-surface-hover'
              }`}
            >
              <Icon className='h-3 w-3' />
              <span>{section.title}</span>
              {isDirty && <span className='w-1 h-1 rounded-full bg-current' />}
            </button>
          )
        })}
      </div>

      <div className='min-w-0 space-y-4'>
          <IdentityStoreSection hook={hook} />
          <IdentityBrandsSection hook={hook} />
          <VisualsHeroSection hook={hook} />
          <VisualsFooterSection hook={hook} />

          <DiscoverySeoSection hook={hook} />
          <DiscoverySocialSection hook={hook} />
          <CommerceCheckoutSection hook={hook} />
          <CommerceThankYouSection hook={hook} />
          <CatalogDisplaySection hook={hook} />
          <CommerceOrderSection hook={hook} />
          <CommerceDeliveryInfoSection hook={hook} />
      </div>

      <CommandPalette
        open={palette.open}
        onOpenChange={palette.setOpen}
        onNavigateToSection={handleSectionClick}
      />

      <ConfirmDialog
        open={blocker.status === 'blocked'}
        onOpenChange={(v) => { if (!v) handleBlockerReset() }}
        title='Unsaved Changes'
        desc='You have unsaved changes in one or more sections. What would you like to do?'
        confirmText='Discard & Leave'
        destructive
        handleConfirm={handleBlockerProceed}
      >
        <div className='flex flex-wrap gap-2 py-2'>
          <span className='text-xs text-muted-foreground'>
            {dirtySectionIds.size} section{dirtySectionIds.size > 1 ? 's' : ''} with unsaved changes.
          </span>
          <Button
            variant='outline'
            size='sm'
            className='w-full mt-2'
            onClick={() => {
              for (const id of dirtySectionIds) {
                hook.saveSection(id as SectionId)
              }
              handleBlockerProceed()
            }}
          >
            Save all sections &amp; leave
          </Button>
        </div>
      </ConfirmDialog>
    </div>
  )
}
