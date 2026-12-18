import { describe, expect, it } from 'vitest'
import { licenseFeatureForPath } from './license-route-map'

describe('licenseFeatureForPath', () => {
  it('maps direct routes to their licence feature', () => {
    expect(licenseFeatureForPath('/op/print/invoice/123')).toBe('admin_print')
    expect(licenseFeatureForPath('/op/print/price-labels')).toBe('admin_price_tags')
    expect(licenseFeatureForPath('/op/import-products')).toBe('admin_import_products')
    expect(licenseFeatureForPath('/op/import-orders')).toBe('admin_order_import')
    expect(licenseFeatureForPath('/op/shipments')).toBe('admin_shipments')
    expect(licenseFeatureForPath('/mon/backup')).toBe('db_backup')
    expect(licenseFeatureForPath('/mon/settings/smtp')).toBe('smtp_server')
    expect(licenseFeatureForPath('/mon/settings/storage')).toBe('s3_storage')
    expect(licenseFeatureForPath('/op/orders/incomplete-leads')).toBe(
      'admin_incomplete_orders',
    )
    expect(licenseFeatureForPath('/op/orders/123')).toBe('admin_orders')
    expect(licenseFeatureForPath('/hr/careers')).toBe('admin_hr_careers')
    // Employees is its own main feature (sidebar + backend controller gate),
    // distinct from the broader HR panel feature.
    expect(licenseFeatureForPath('/hr/employees')).toBe('admin_employees')
    expect(licenseFeatureForPath('/op/employees')).toBe('admin_employees')
    expect(licenseFeatureForPath('/hr/leave')).toBe('admin_hr')
  })

  it('leaves recovery and overview routes exempt', () => {
    expect(licenseFeatureForPath('/mon/settings/license')).toBeNull()
    expect(licenseFeatureForPath('/mon/settings/auth')).toBeNull()
    expect(licenseFeatureForPath('/op/overview')).toBeNull()
    expect(licenseFeatureForPath('/mon/overview')).toBeNull()
    expect(licenseFeatureForPath('/op/settings/personal')).toBeNull()
    expect(licenseFeatureForPath('/op/my-profile')).toBeNull()
    expect(licenseFeatureForPath('/mon/security')).toBeNull()
  })

  it('does not match sibling prefixes', () => {
    expect(licenseFeatureForPath('/op/orders-archive')).toBeNull()
    expect(licenseFeatureForPath('/op/printers')).toBeNull()
  })
})
