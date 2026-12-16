/**
 * WooCommerce REST client — Phase 7 WS-C.
 *
 * Adapted from MT `stores/providers/woocommerce.provider.ts`
 * (main b2ebc593): Basic auth consumerKey:consumerSecret over
 * `{siteUrl}/wp-json/wc/v3`, 30s timeout on every call (a hung Woo
 * host must not hang the sync job), X-WP-TotalPages pagination,
 * per-status product listing (Woo rejects comma-joined status),
 * idempotent ensureWebhooks, dual-number meta write-back.
 *
 * `fetchFn` is injectable — tests mock it; no live Woo in CI.
 * Secrets never appear in errors/logs: error messages carry
 * method/path/status + a truncated provider body only.
 */
import {
  WOO_ECOMATE_ORDER_META_KEY,
  WOO_WEBHOOK_TOPICS,
  type WooSettings,
} from './woo-settings';
import { wooStockPayload } from './woo-mapping';

export type WooFetch = (
  url: string,
  init: {
    method: string;
    headers: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<{
  ok: boolean;
  status: number;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
}>;

export type WooErrorKind =
  | 'not-configured'
  | 'auth' // 401/403 — keys wrong or lack Read/Write
  | 'rate-limited' // 429 — back off, do not hammer
  | 'retryable' // 5xx / timeout / network
  | 'invalid'; // other 4xx — fix the request, retrying won't help

export class WooClientError extends Error {
  constructor(
    message: string,
    readonly kind: WooErrorKind,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'WooClientError';
  }
}

export function classifyWooStatus(status: number): WooErrorKind {
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate-limited';
  if (status >= 500) return 'retryable';
  return 'invalid';
}

export interface WooPage<T> {
  items: T[];
  total: number | null;
  totalPages: number | null;
  hasMore: boolean;
}

export class WooClient {
  constructor(
    private readonly settings: WooSettings,
    private readonly fetchFn: WooFetch = globalThis.fetch as WooFetch,
  ) {}

  private ctx(): { base: string; auth: string } {
    const { siteUrl, consumerKey, consumerSecret } = this.settings;
    if (!siteUrl || !consumerKey || !consumerSecret) {
      throw new WooClientError(
        '[woocommerce] missing connection settings (siteUrl/consumerKey/consumerSecret)',
        'not-configured',
      );
    }
    const basic = Buffer.from(`${consumerKey}:${consumerSecret}`).toString(
      'base64',
    );
    return {
      base: `${siteUrl.replace(/\/+$/, '')}/wp-json/wc/v3`,
      auth: `Basic ${basic}`,
    };
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ data: T; total: number | null; totalPages: number | null }> {
    const { base, auth } = this.ctx();
    let res;
    try {
      res = await this.fetchFn(`${base}${path}`, {
        method,
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new WooClientError(
        `[woocommerce] ${method} ${path} network/timeout: ${(err as Error).name}`,
        'retryable',
      );
    }
    let parsed: unknown = null;
    try {
      parsed = await res.json();
    } catch {
      parsed = null;
    }
    if (!res.ok) {
      throw new WooClientError(
        `[woocommerce] ${method} ${path} → http-${res.status}: ${JSON.stringify(parsed ?? null).slice(0, 300)}`,
        classifyWooStatus(res.status),
        res.status,
      );
    }
    const total = Number(res.headers?.get('X-WP-Total'));
    const totalPages = Number(res.headers?.get('X-WP-TotalPages'));
    return {
      data: parsed as T,
      total: Number.isFinite(total) ? total : null,
      totalPages: Number.isFinite(totalPages) ? totalPages : null,
    };
  }

  /** Probe: GET /system_status. Never throws for missing config. */
  async testConnection(): Promise<{
    reachable: boolean;
    authenticated: boolean;
    siteUrl: string | null;
    error: string | null;
  }> {
    try {
      const { data } = await this.request<any>('GET', '/system_status');
      return {
        reachable: true,
        authenticated: true,
        siteUrl: data?.settings?.site_url ?? null,
        error: null,
      };
    } catch (err) {
      const e = err as WooClientError;
      return {
        reachable: e.kind === 'auth' || e.kind === 'invalid',
        authenticated: false,
        siteUrl: null,
        error: e.message,
      };
    }
  }

  /**
   * List products, one request per status (Woo 11.x rejects
   * comma-joined status with rest_invalid_param — MT-proven).
   * Default publish+draft; private/trash are never imported.
   */
  async listProducts(opts: {
    page: number;
    pageSize?: number;
    modifiedAfter?: Date;
    statuses?: string[];
  }): Promise<WooPage<any>> {
    const perPage = Math.min(Math.max(1, opts.pageSize ?? 100), 100);
    const statuses = [...new Set(opts.statuses ?? ['publish', 'draft'])];
    const seen = new Set<string>();
    const items: any[] = [];
    let total: number | null = 0;
    let hasMore = false;
    for (const status of statuses) {
      const params = new URLSearchParams({
        page: String(Math.max(1, opts.page)),
        per_page: String(perPage),
        status,
      });
      if (opts.modifiedAfter) {
        params.set('modified_after', opts.modifiedAfter.toISOString());
        params.set('orderby', 'modified');
        params.set('order', 'asc');
      }
      const page = await this.request<any[]>(
        'GET',
        `/products?${params.toString()}`,
      );
      for (const item of page.data ?? []) {
        const id = String(item?.id);
        if (!seen.has(id)) {
          seen.add(id);
          items.push(item);
        }
      }
      total =
        total !== null && page.total !== null ? total + page.total : null;
      hasMore =
        hasMore ||
        (page.totalPages !== null
          ? opts.page < page.totalPages
          : (page.data?.length ?? 0) === perPage);
    }
    return { items, total, totalPages: null, hasMore };
  }

  async findProductBySku(sku: string): Promise<any | null> {
    const { data } = await this.request<any[]>(
      'GET',
      `/products?sku=${encodeURIComponent(sku)}&per_page=1`,
    );
    return data?.[0] ?? null;
  }

  /** Create (no externalId) or update. Caller resolves adopt-by-SKU first. */
  async upsertProduct(
    externalId: string | null,
    payload: Record<string, unknown>,
  ): Promise<{ externalId: string }> {
    const { data } = externalId
      ? await this.request<any>(
          'PUT',
          `/products/${encodeURIComponent(externalId)}`,
          payload,
        )
      : await this.request<any>('POST', '/products', payload);
    return { externalId: String(data.id) };
  }

  async publishStock(
    externalId: string,
    quantity: number,
    variationId?: string | null,
  ): Promise<void> {
    const payload = wooStockPayload(
      quantity,
      this.settings.stockExactThreshold,
    );
    const path = variationId
      ? `/products/${encodeURIComponent(externalId)}/variations/${encodeURIComponent(variationId)}`
      : `/products/${encodeURIComponent(externalId)}`;
    await this.request('PUT', path, payload);
  }

  /**
   * Pull orders modified in a window (incremental sync + webhook
   * reconciliation). `dates_are_gmt=true` so the cursor is unambiguous.
   */
  async listOrders(opts: {
    modifiedAfter: Date;
    page: number;
    pageSize?: number;
  }): Promise<WooPage<any>> {
    const perPage = Math.min(Math.max(1, opts.pageSize ?? 100), 100);
    const params = new URLSearchParams({
      modified_after: opts.modifiedAfter.toISOString(),
      dates_are_gmt: 'true',
      orderby: 'modified',
      order: 'asc',
      page: String(Math.max(1, opts.page)),
      per_page: String(perPage),
    });
    const page = await this.request<any[]>(
      'GET',
      `/orders?${params.toString()}`,
    );
    return {
      items: page.data ?? [],
      total: page.total,
      totalPages: page.totalPages,
      hasMore:
        page.totalPages !== null
          ? opts.page < page.totalPages
          : (page.data?.length ?? 0) === perPage,
    };
  }

  async getOrder(externalId: string): Promise<any> {
    const { data } = await this.request<any>(
      'GET',
      `/orders/${encodeURIComponent(externalId)}`,
    );
    return data;
  }

  /** Push ST status → Woo (cancelled/completed/on-hold only). */
  async pushOrderStatus(
    externalId: string,
    target: 'cancelled' | 'completed' | 'on-hold',
  ): Promise<void> {
    await this.request('PUT', `/orders/${encodeURIComponent(externalId)}`, {
      status: target,
    });
  }

  /**
   * Dual-number tracking write-back: EcoMate displayId into Woo order
   * meta `_ecomate_order_number`, so the customer can track with
   * phone + Woo number OR phone + EcoMate number (Boss 2026-12-15).
   * Idempotent: same value re-written is a no-op upstream.
   */
  async writeOrderNumber(
    externalId: string,
    ecomateOrderNumber: string,
  ): Promise<void> {
    await this.request('PUT', `/orders/${encodeURIComponent(externalId)}`, {
      meta_data: [{ key: WOO_ECOMATE_ORDER_META_KEY, value: ecomateOrderNumber }],
    });
  }

  /**
   * Idempotent webhook registration: exactly one active hook per
   * topic pointing at our delivery URL. Disabled/duplicate hooks of
   * OURS (same delivery path) are deleted and recreated; hooks
   * belonging to other plugins (WooMate, companion, anything) are
   * never listed for deletion, never touched.
   */
  async ensureWebhooks(deliveryUrl: string): Promise<{
    created: string[];
    recreated: string[];
    skipped: string[];
  }> {
    const secret = this.settings.webhookSecret;
    if (!secret) {
      throw new WooClientError(
        '[woocommerce] cannot register webhooks: no webhook secret configured (save settings first)',
        'not-configured',
      );
    }
    const existing: any[] = [];
    for (let page = 1; page <= 10; page++) {
      const { data } = await this.request<any[]>(
        'GET',
        `/webhooks?per_page=100&page=${page}`,
      );
      existing.push(...(data ?? []));
      if ((data?.length ?? 0) < 100) break;
    }
    const created: string[] = [];
    const recreated: string[] = [];
    const skipped: string[] = [];
    for (const topic of WOO_WEBHOOK_TOPICS) {
      const ours = existing.filter(
        (h) => h.topic === topic && String(h.delivery_url ?? '') === deliveryUrl,
      );
      const active = ours.filter((h) => h.status === 'active');
      if (active.length === 1 && ours.length === 1) {
        skipped.push(topic);
        continue;
      }
      for (const hook of ours) {
        await this.request(
          'DELETE',
          `/webhooks/${encodeURIComponent(String(hook.id))}?force=true`,
        );
      }
      await this.request('POST', '/webhooks', {
        name: `EcoMate ${topic}`,
        topic,
        delivery_url: deliveryUrl,
        secret,
        status: 'active',
      });
      (ours.length > 0 ? recreated : created).push(topic);
    }
    return { created, recreated, skipped };
  }
}
