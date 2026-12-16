import { Fragment } from 'react'
import * as shared from '@ecomate/shared-types'
import { Check, X } from 'lucide-react'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Badge } from '@/components/ui/badge'

function featureLabel(key: string): string {
  return key
    .replace(/^admin_/, '')
    .replace(/^courier_/, '')
    .replace(/^gateway_/, '')
    .replace(/^integration_/, '')
    .replace(/^storefront_/, '')
    .replace(/_/g, ' ')
    .replace(/\b\w/g, c => c.toUpperCase())
}

/** Catalogue group labels (shared catalogue groups A–Q). */
const GROUP_LABELS: Record<string, string> = {
  A: 'Storefront',
  B: 'Public Add-ons',
  C: 'Storefront Enhancements',
  D: 'Tracking & Analytics Integrations',
  E: 'Core Admin — Operations',
  F: 'Product Enhancement',
  G: 'Supply Chain',
  H: 'Financial',
  I: 'HR & Operations',
  J: 'Marketing & Content',
  K: 'Inventory & Fulfillment',
  L: 'Courier Services',
  M: 'Payment Gateways',
  N: 'Admin Tools',
  O: 'Infrastructure',
  P: 'External Stores',
  Q: 'Account & Security',
}

/**
 * Derived from the shared catalogue export so every catalogue key
 * (118) is covered and new keys appear automatically — never a
 * hand-maintained subset.
 */
const FEATURE_GROUPS: { label: string; keys: string[] }[] = Object.entries(
  Object.values(shared.FEATURES).reduce<Record<string, string[]>>((acc, feat) => {
    ;(acc[feat.group] ??= []).push(feat.key)
    return acc
  }, {}),
)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([group, keys]) => ({ label: GROUP_LABELS[group] ?? `Group ${group}`, keys }))

interface FeatureComparisonProps {
  activeFeatures: string[]
}

export function FeatureComparison({ activeFeatures }: FeatureComparisonProps) {
  const allOpen = activeFeatures.includes('*')
  const activeSet = new Set(activeFeatures)
  const isOpen = (key: string) => allOpen || activeSet.has(key)

  const totalCount = FEATURE_GROUPS.reduce((sum, g) => sum + g.keys.length, 0)
  const activeCount = FEATURE_GROUPS.reduce((sum, g) => sum + g.keys.filter(k => isOpen(k)).length, 0)

  return (
    <div className='space-y-4'>
      <div className='flex items-center justify-between'>
        <p className='text-sm text-muted-foreground'>
          Showing {activeCount} of {totalCount} features enabled
        </p>
        <Badge variant='outline' className='text-xs'>
          {Math.round((activeCount / totalCount) * 100)}% coverage
        </Badge>
      </div>
      <div className='rounded-lg border'>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className='w-[220px]'>Feature</TableHead>
              <TableHead className='w-[100px]'>Key</TableHead>
              <TableHead className='w-[80px] text-center'>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {FEATURE_GROUPS.map((group) => (
              <Fragment key={group.label}>
                <TableRow className='bg-muted/30'>
                  <TableCell colSpan={3} className='font-semibold text-xs uppercase tracking-wider text-muted-foreground py-2'>
                    {group.label}
                  </TableCell>
                </TableRow>
                {group.keys.map((key) => {
                  const feat = shared.FEATURES[key]
                  if (!feat) return null
                  const isActive = isOpen(key)

                  return (
                    <TableRow key={key}>
                      <TableCell className='font-medium'>
                        {featureLabel(key)}
                        {feat.dependencies && feat.dependencies.length > 0 && (
                          <span className='ml-2 text-[10px] text-muted-foreground'>
                            needs {feat.dependencies.map(d => d.replace(/^admin_/, '').replace(/^storefront_/, '')).join(', ')}
                          </span>
                        )}
                      </TableCell>
                      <TableCell>
                        <code className='text-xs text-muted-foreground'>{key}</code>
                      </TableCell>
                      <TableCell className='text-center'>
                        {isActive ? (
                          <Check className='inline h-4 w-4 text-green-500' />
                        ) : (
                          <X className='inline h-4 w-4 text-muted-foreground/40' />
                        )}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  )
}
