import { describe, expect, it } from 'vitest'
import {
  buildCredentials, canManageSalesChannels, canViewSalesChannels, channelVisibility,
  defaultImportAction, isProblemStore, isValidStoreDomain,
  lockedCardCopy, providerFeature, storeStatusLabel, unwrapList, type StoreResponse,
} from './api'

const store = (patch: Partial<StoreResponse>): StoreResponse => ({
  id: 's1', kind: 'SHOPIFY', name: 'Shop', status: 'CONNECTED',
  autoSyncEnabled: true, createdAt: '', updatedAt: '', ...patch,
})

describe('channel visibility (MT parity acceptance matrix)', () => {
  const vis = (features: string[]) =>
    channelVisibility((f) => features.includes('*') || features.includes(f))
  it('internal-only: Website open internal, external absent', () => {
    const v = vis(['storefront'])
    expect(v.website).toBe(true)
    expect(v.internalWebsite).toBe(true)
    expect(v.externalWebsites).toBe(false)
  })
  it('external-only: Website open external, internal absent', () => {
    const v = vis(['admin_stores'])
    expect(v.website).toBe(true)
    expect(v.internalWebsite).toBe(false)
    expect(v.externalWebsites).toBe(true)
  })
  it('both: both sides open', () => {
    const v = vis(['storefront', 'admin_stores'])
    expect(v).toMatchObject({ website: true, internalWebsite: true, externalWebsites: true })
  })
  it('neither: Website hidden, Overview + Phone Call still ungated', () => {
    const v = vis([])
    expect(v.website).toBe(false)
    expect(v.overview).toBe(true)
    expect(v.phoneCall).toBe(true)
  })
  it('POS on / external off: POS unaffected by admin_stores', () => {
    const v = vis(['pos_system'])
    expect(v.pos).toBe(true)
    expect(v.website).toBe(false)
  })
  it('POS off / Website on: POS hidden, Website open', () => {
    const v = vis(['storefront', 'admin_stores'])
    expect(v.pos).toBe(false)
    expect(v.website).toBe(true)
  })
  it('Messaging follows only its own entitlement', () => {
    expect(vis(['admin_unified_inbox']).messaging).toBe(true)
    expect(vis(['storefront', 'admin_stores', 'pos_system']).messaging).toBe(false)
  })
})

describe('sales-channels api helpers', () => {
  it('maps providers to licence micros', () => {
    expect(providerFeature('SHOPIFY')).toBe('admin_shopify_stores')
    expect(providerFeature('WOOCOMMERCE')).toBe('admin_woocommerce_stores')
    expect(providerFeature('CUSTOM')).toBe('admin_custom_stores')
    expect(providerFeature('NATIVE')).toBeNull()
  })
  it('locked copy: external-only, internal Website never locked (Boss rule)', () => {
    const ext = lockedCardCopy('admin_stores')
    expect(ext.title).toContain('External websites')
    expect(ext.body).toContain('internal Website channel stays open')
    expect(lockedCardCopy('admin_shopify_stores', 'SHOPIFY').title)
      .toContain('Shopify is not in your licence')
  })
  it('permission keys: view vs manage, admin bypass', () => {
    expect(canViewSalesChannels({ role: 'employee', permissions: ['view_stores'] })).toBe(true)
    expect(canManageSalesChannels({ role: 'employee', permissions: ['view_stores'] })).toBe(false)
    expect(canManageSalesChannels({ role: 'employee', permissions: ['manage_stores'] })).toBe(true)
    expect(canManageSalesChannels({ role: 'admin', permissions: [] })).toBe(true)
    expect(canViewSalesChannels(null)).toBe(false)
  })
  it('validates domains per provider', () => {
    expect(isValidStoreDomain('SHOPIFY', 'my-shop.myshopify.com')).toBe(true)
    expect(isValidStoreDomain('SHOPIFY', 'https://example.com')).toBe(false)
    expect(isValidStoreDomain('WOOCOMMERCE', 'https://shop.example.com')).toBe(true)
    expect(isValidStoreDomain('CUSTOM', 'not a url')).toBe(false)
  })
  it('builds MT credential shapes, trimmed', () => {
    expect(buildCredentials('SHOPIFY', ' a.myshopify.com ', ' id ', ' sec '))
      .toEqual({ shop: 'a.myshopify.com', clientId: 'id', clientSecret: 'sec' })
    expect(buildCredentials('WOOCOMMERCE', 'https://s.example.com', 'ck_1', 'cs_1'))
      .toEqual({ baseUrl: 'https://s.example.com', consumerKey: 'ck_1', consumerSecret: 'cs_1' })
    expect(buildCredentials('CUSTOM', 'https://s.example.com', 'bk', 'wh'))
      .toEqual({ baseUrl: 'https://s.example.com', bridgeKey: 'bk', webhookSecret: 'wh' })
  })
  it('status labels and problem detection', () => {
    expect(storeStatusLabel(store({}))).toBe('Connected')
    expect(storeStatusLabel(store({ autoSyncEnabled: false }))).toBe('Sync off')
    expect(storeStatusLabel(store({ status: 'DISCONNECTED' }))).toBe('Disconnected')
    expect(isProblemStore(store({ openIssues: 2 }))).toBe(true)
    expect(isProblemStore(store({}))).toBe(false)
  })
  it('unwrapList accepts bare array and {data}', () => {
    expect(unwrapList([1, 2])).toEqual([1, 2])
    expect(unwrapList({ data: [3] })).toEqual([3])
    expect(unwrapList({ stores: [4] })).toEqual([4])
    expect(unwrapList(null)).toEqual([])
  })
  it('import defaults: linked/skipped skip, matched link, else create', () => {
    expect(defaultImportAction({ remoteId: '1', name: 'A', alreadyLinked: true })).toBe('skip')
    expect(defaultImportAction({ remoteId: '2', name: 'B', match: { productId: 'p1' } })).toBe('link')
    expect(defaultImportAction({ remoteId: '3', name: 'C' })).toBe('create')
  })
})
