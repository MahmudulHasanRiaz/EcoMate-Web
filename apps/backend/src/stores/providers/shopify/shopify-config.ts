/**
 * BYO Shopify config (Phase 7 integrator): built per-store from the
 * ExternalStore row + its decrypted credentials (WS-A credential store
 * is the ONLY credential store — no SystemSetting row). Credentials
 * shape from the admin connect form: { shop, clientId, clientSecret }
 * plus optional { accessToken (legacy), webhookSecret, locationId,
 * callbackBaseUrl }. Store settings carry syncScope/stockMode/stockCap.
 */
import { BadRequestException } from '@nestjs/common';
import type { ShopifyAuthMode, ShopifyConfig } from './shopify.contract';

export const EMPTY_SHOPIFY_CONFIG: ShopifyConfig = {
  enabled: false,
  shopDomain: null,
  clientId: null,
  clientSecret: null,
  accessToken: null,
  webhookSecret: null,
  locationId: null,
  callbackBaseUrl: null,
  sync: { products: true, stock: true, orders: true },
  stockMode: 'exact',
  stockCap: 5,
};

/** Accept `store`, `store.myshopify.com`, `https://store.myshopify.com/…`
 *  → `store.myshopify.com`. Custom domains are rejected: the Admin API
 *  and webhook shop header always use the myshopify host. */
export function normalizeShopDomain(raw: unknown): string | null {
  const s = String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .replace(/\.$/, '');
  if (!s) return null;
  const host = s.includes('.') ? s : `${s}.myshopify.com`;
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) {
    throw new BadRequestException(
      'Shop domain must be your *.myshopify.com domain (e.g. mystore.myshopify.com)',
    );
  }
  return host;
}

export function authModeOf(c: ShopifyConfig): ShopifyAuthMode | null {
  if (c.clientId && c.clientSecret) return 'client_credentials';
  if (c.accessToken) return 'legacy_token';
  return null;
}

export function missingOf(c: ShopifyConfig): string[] {
  const missing: string[] = [];
  if (!c.shopDomain) missing.push('shopDomain');
  if (!authModeOf(c)) missing.push('clientId+clientSecret or accessToken');
  return missing;
}

const str = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() ? v.trim() : null;

/** ExternalStore + decrypted credentials → ShopifyConfig. Pure. */
export function shopifyConfigFromStore(
  store: { domainNormalised?: string | null; settings?: unknown; status?: string },
  credentials: Record<string, unknown> | null | undefined,
): ShopifyConfig {
  const cred = credentials ?? {};
  const settings = (store.settings ?? {}) as Record<string, any>;
  const scope = (settings.syncScope ?? {}) as Record<string, unknown>;
  let shopDomain: string | null = null;
  try {
    shopDomain = normalizeShopDomain(
      str(cred.shop) ?? str(cred.shopDomain) ?? store.domainNormalised,
    );
  } catch {
    shopDomain = null; // unconfigured state, never throw on read/probe
  }
  return {
    enabled: store.status !== 'DISCONNECTED',
    shopDomain,
    clientId: str(cred.clientId),
    clientSecret: str(cred.clientSecret),
    accessToken: str(cred.accessToken),
    webhookSecret: str(cred.webhookSecret),
    locationId: str(cred.locationId) ?? str(settings.locationId),
    callbackBaseUrl:
      str(cred.callbackBaseUrl) ?? str(settings.callbackBaseUrl),
    sync: {
      products: scope.products !== false,
      stock: scope.stock !== false,
      orders: scope.orders !== false,
    },
    stockMode: settings.stockMode === 'capped' ? 'capped' : 'exact',
    stockCap:
      Number(settings.stockCap) > 0 ? Math.floor(Number(settings.stockCap)) : 5,
  };
}

/** Scopes the client's custom app version must grant (UI checklist). */
export const SHOPIFY_REQUIRED_SCOPES = [
  'read_orders', 'write_orders', 'read_products', 'write_products',
  'read_inventory', 'write_inventory', 'read_locations',
  'read_merchant_managed_fulfillment_orders',
  'write_merchant_managed_fulfillment_orders',
];
