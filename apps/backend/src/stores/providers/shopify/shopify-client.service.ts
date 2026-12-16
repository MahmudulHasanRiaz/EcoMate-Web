/**
 * Shopify Admin API HTTP client (Phase 7 WS-B).
 *
 * - Token: Client Credentials Grant exchange, cached until 60s before
 *   the 24h expiry, single-flight; legacy `shpat_…` used as-is.
 *   A 401 on a client-credentials token forces ONE re-exchange + retry
 *   (rotated secret / revoked token), never a loop.
 * - Rate limits: REST leaky bucket (429 + Retry-After) and GraphQL
 *   cost throttle (THROTTLED + extensions.cost) both back off with
 *   exponential wait + jitter, capped; after the retry budget the call
 *   throws `rate_limited` so the caller's queue re-runs it later.
 * - 5xx/network retried ONLY for idempotent methods (GET/PUT/DELETE);
 *   a POST create is never blind-retried (duplicate product/order risk)
 *   — it throws `retryable` and the job layer decides with its
 *   idempotency keys. 429 is safe to retry for any method (Shopify
 *   did not process the request).
 * - fetch/sleep are injectable seams for mocked-HTTP tests.
 */
import { Logger } from '@nestjs/common';
import { authModeOf, missingOf } from './shopify-config';
import {
  SHOPIFY_API_VERSION,
  ShopifyError,
  type ShopifyConfig,
} from './shopify.contract';

export type FetchFn = typeof fetch;
export const SHOPIFY_FETCH = 'SHOPIFY_FETCH';
export const MAX_RATE_LIMIT_RETRIES = 4;
export const MAX_WAIT_MS = 30_000;

export function parseRetryAfterMs(header: string | null | undefined): number | null {
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
  const at = Date.parse(header);
  return Number.isFinite(at) ? Math.max(0, at - Date.now()) : null;
}

export function backoffMs(attempt: number, retryAfter?: string | null): number {
  const base = parseRetryAfterMs(retryAfter) ?? 1000 * 2 ** attempt;
  const jitter = Math.floor(Math.random() * 250);
  return Math.min(base + jitter, MAX_WAIT_MS);
}

/** GraphQL THROTTLED wait from extensions.cost.throttleStatus (MT parity). */
export function graphqlThrottleWaitMs(parsed: any, attempt: number): number | null {
  const cost = parsed?.extensions?.cost;
  const requested = Number(cost?.requestedQueryCost);
  const available = Number(cost?.throttleStatus?.currentlyAvailable);
  const restoreRate = Number(cost?.throttleStatus?.restoreRate);
  if (![requested, available, restoreRate].every(Number.isFinite) || restoreRate <= 0) {
    return backoffMs(attempt);
  }
  const deficit = Math.max(0, requested - available);
  return Math.min(Math.ceil((deficit / restoreRate) * 1000) + 100, MAX_WAIT_MS);
}

export function isGraphqlThrottled(parsed: any): boolean {
  return (parsed?.errors ?? []).some(
    (e: any) => e?.extensions?.code === 'THROTTLED' || /throttled/i.test(String(e?.message ?? '')),
  );
}

function classify(status: number, bodyText: string, what: string): ShopifyError {
  const detail = bodyText.slice(0, 300);
  if (status === 401 || status === 403) {
    return new ShopifyError(
      `[shopify] ${what} refused (${status}): check custom-app scopes/credentials — ${detail}`,
      'auth',
      status,
    );
  }
  if (status === 429) return new ShopifyError(`[shopify] ${what} rate limited`, 'rate_limited', status);
  if (status >= 500) return new ShopifyError(`[shopify] ${what} failed (${status}): ${detail}`, 'retryable', status);
  return new ShopifyError(`[shopify] ${what} rejected (${status}): ${detail}`, 'permanent', status);
}

/** Per-store client: constructed with that store's config (integrator). */
export class ShopifyClientService {
  private readonly logger = new Logger(ShopifyClientService.name);
  private tokenCache: { token: string; expiresAtMs: number; clientId: string } | null = null;
  private tokenInflight: Promise<string> | null = null;
  /** Test seams (spec assigns these; production uses globals). */
  fetchFn: FetchFn = (input, init) => fetch(input, init);
  sleepFn: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));

  constructor(private readonly cfg: ShopifyConfig) {}

  async config(): Promise<ShopifyConfig> {
    const c = this.cfg;
    const missing = missingOf(c);
    if (missing.length) {
      throw new ShopifyError(
        `[shopify] not configured — missing: ${missing.join(', ')}`,
        'not_configured',
      );
    }
    return c;
  }

  private async exchangeToken(c: ShopifyConfig): Promise<string> {
    const res = await this.fetchFn(`https://${c.shopDomain}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'client_credentials',
        client_id: c.clientId!,
        client_secret: c.clientSecret!,
      }).toString(),
    });
    const text = await res.text();
    let parsed: any = null;
    try { parsed = JSON.parse(text); } catch { /* keep null */ }
    if (!res.ok || !parsed?.access_token) {
      const code = String(parsed?.error ?? `http-${res.status}`);
      // Org mismatch is permanent until the app/store orgs are fixed.
      const hint =
        code === 'shop_not_permitted' || code === 'invalid_client'
          ? ' — the custom app and the store must belong to the same Shopify Dev Dashboard organization'
          : '';
      throw new ShopifyError(
        `[shopify] token exchange failed (${code})${hint}`,
        res.status >= 500 ? 'retryable' : 'auth',
        res.status,
      );
    }
    const ttlSec = Number(parsed.expires_in) > 0 ? Number(parsed.expires_in) : 86399;
    this.tokenCache = {
      token: parsed.access_token,
      expiresAtMs: Date.now() + ttlSec * 1000,
      clientId: c.clientId!,
    };
    return parsed.access_token;
  }

  async accessToken(forceRefresh = false): Promise<string> {
    const c = await this.config();
    if (authModeOf(c) === 'legacy_token') return c.accessToken!;
    if (
      !forceRefresh &&
      this.tokenCache &&
      this.tokenCache.clientId === c.clientId &&
      Date.now() < this.tokenCache.expiresAtMs - 60_000
    ) {
      return this.tokenCache.token;
    }
    this.tokenInflight ??= this.exchangeToken(c).finally(() => {
      this.tokenInflight = null;
    });
    return this.tokenInflight;
  }

  /** One Admin API call with auth + rate-limit/backoff handling. */
  async call<T = any>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<{ data: T; headers: Headers; status: number }> {
    const c = await this.config();
    const url = `https://${c.shopDomain}/admin/api/${SHOPIFY_API_VERSION}${path}`;
    const idempotent = ['GET', 'PUT', 'DELETE'].includes(method.toUpperCase());
    let refreshed = false;
    let rateRetries = 0;
    let serverRetries = 0;
    for (;;) {
      const token = await this.accessToken(refreshed);
      let res: Response;
      try {
        res = await this.fetchFn(url, {
          method,
          headers: {
            'X-Shopify-Access-Token': token,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      } catch (err) {
        if (idempotent && serverRetries < 2) {
          serverRetries += 1;
          await this.sleepFn(backoffMs(serverRetries));
          continue;
        }
        throw new ShopifyError(
          `[shopify] ${method} ${path} network error: ${(err as Error).message}`,
          'retryable',
        );
      }
      const text = await res.text();
      let parsed: any = null;
      try { parsed = text ? JSON.parse(text) : null; } catch { /* non-JSON */ }

      if (res.status === 401 && authModeOf(c) === 'client_credentials' && !refreshed) {
        refreshed = true;
        this.tokenCache = null;
        continue;
      }
      const throttled = res.ok && path.includes('graphql') && isGraphqlThrottled(parsed);
      if ((res.status === 429 || throttled) && rateRetries < MAX_RATE_LIMIT_RETRIES) {
        const wait = throttled
          ? graphqlThrottleWaitMs(parsed, rateRetries)!
          : backoffMs(rateRetries, res.headers.get('retry-after'));
        rateRetries += 1;
        this.logger.warn(`[shopify] rate limited ${method} ${path} — retry ${rateRetries} after ${wait}ms`);
        await this.sleepFn(wait);
        continue;
      }
      if (res.status >= 500 && idempotent && serverRetries < 2) {
        serverRetries += 1;
        await this.sleepFn(backoffMs(serverRetries));
        continue;
      }
      if (!res.ok) throw classify(res.status, text, `${method} ${path}`);
      if (throttled) {
        throw new ShopifyError(`[shopify] GraphQL throttled after retries`, 'rate_limited');
      }
      return { data: parsed as T, headers: res.headers, status: res.status };
    }
  }

  async rest<T = any>(method: string, path: string, body?: unknown): Promise<T> {
    return (await this.call<T>(method, path, body)).data;
  }

  async graphql<T = any>(query: string, variables?: unknown): Promise<T> {
    const { data } = await this.call<any>('POST', '/graphql.json', { query, variables });
    if (data?.errors?.length) {
      throw new ShopifyError(
        `[shopify] GraphQL errors: ${JSON.stringify(data.errors).slice(0, 300)}`,
        isGraphqlThrottled(data) ? 'rate_limited' : 'permanent',
      );
    }
    return data as T;
  }
}
