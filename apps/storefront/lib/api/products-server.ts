import { cache } from "react";
import { serverFetch } from "../api-server";
import type { Product, ProductCardData, Variant, Category, Review } from "../types";
import { transformBackendProduct, transformBackendProductCard } from "./products";
import { getStorefrontConfigServer } from "./storefront-config-server";

export interface ServerProductsResponse {
  data: Product[];
  meta: {
    total: number;
    perPage: number;
    nextCursor: string | null;
    hasMore: boolean;
  };
}

export interface FetchProductsServerOpts {
  cursor?: string;
  perPage?: number;
  search?: string;
  type?: string;
  categoryId?: string;
  category?: string;
  tagSlug?: string;
  brandSlug?: string;
  minPrice?: number;
  maxPrice?: number;
  isActive?: boolean;
  isFeatured?: boolean;
  ids?: string;
  sort?: string;
  order?: string;
  hasStock?: boolean;
}

function buildQuery(params: FetchProductsServerOpts): string {
  const sp = new URLSearchParams();
  if (params.cursor) sp.set("cursor", params.cursor);
  if (params.perPage) sp.set("perPage", String(params.perPage));
  if (params.search) sp.set("search", params.search);
  if (params.type) sp.set("type", params.type);
  if (params.categoryId) sp.set("categoryId", params.categoryId);
  if (params.category) sp.set("category", params.category);
  if (params.tagSlug) sp.set("tagSlug", params.tagSlug);
  if (params.brandSlug) sp.set("brandSlug", params.brandSlug);
  if (params.minPrice !== undefined) sp.set("minPrice", String(params.minPrice));
  if (params.maxPrice !== undefined) sp.set("maxPrice", String(params.maxPrice));
  if (params.isActive !== undefined) sp.set("isActive", String(params.isActive));
  if (params.isFeatured !== undefined) sp.set("isFeatured", String(params.isFeatured));
  if (params.ids) sp.set("ids", params.ids);
  if (params.sort) sp.set("sort", params.sort);
  if (params.order) sp.set("order", params.order);
  if (params.hasStock !== undefined) sp.set("hasStock", String(params.hasStock));
  const qs = sp.toString();
  return qs ? `?${qs}` : "";
}

export const fetchProductsServer = cache(async function fetchProductsServer(
  opts: FetchProductsServerOpts = {},
): Promise<ServerProductsResponse> {
  const url = `/products${buildQuery(opts)}`;
  try {
    // ISR-safe: the consuming pages are statically prerendered, so a
    // `revalidate: 0` fetch here flips them to dynamic at runtime and Next.js
    // throws "static to dynamic". The 60s page cache bounds staleness (plus
    // the backend's own 10s product-cache TTL); checkout re-validates stock
    // server-side, so an oversell can never slip through a stale shell.
    // Surge-safe: at most 1 retry with a short timeout on this hot path.
    const data = await serverFetch<any>(url, {
      revalidate: 60,
      // On-demand invalidation (P4): POST /api/revalidate {tags:['products']}
      tags: ["products"],
      maxRetries: 1,
      timeout: 5000,
    });
    return {
      data: (data.data || []).map(transformBackendProduct),
      meta: {
        total: data.meta?.total ?? 0,
        perPage: data.meta?.perPage ?? opts.perPage ?? 24,
        nextCursor: data.meta?.nextCursor ?? null,
        hasMore: Boolean(data.meta?.hasMore),
      },
    };
  } catch (err) {
    console.error(`Failed to fetch products from backend: ${url}`, err);
    return {
      data: [],
      meta: {
        total: 0,
        perPage: opts.perPage ?? 24,
        nextCursor: null,
        hasMore: false,
      },
    };
  }
});

export interface ServerProductCardsResponse {
  data: ProductCardData[];
  meta: ServerProductsResponse['meta'];
}

/**
 * P2: card-projection twin of fetchProductsServer for list surfaces
 * (homepage sections, PLP, related). Same URL/query construction, same
 * ISR fetch options (revalidate: 60 — do not restructure; the P4/tag
 * work composes on these options), plus the backend's opt-in
 * `fields=card` slim response. The client-of-this-fetcher projection
 * (transformBackendProductCard) slims the payload even when an older
 * backend ignores `fields`, so the RSC payload shrinks either way.
 * PDP / full-product callers keep using fetchProductsServer.
 */
export const fetchProductCardsServer = cache(async function fetchProductCardsServer(
  opts: FetchProductsServerOpts = {},
): Promise<ServerProductCardsResponse> {
  const url = `/products${buildQuery(opts)}${buildQuery(opts).includes('?') ? '&' : '?'}fields=card`;
  try {
    const data = await serverFetch<any>(url, {
      revalidate: 60,
      // Stock-bearing cards must expire with the products tag: without
      // it, on-demand revalidation after a stock change cannot refresh
      // homepage/PLP/related cards until the 60s window lapses.
      tags: ["products"],
      maxRetries: 1,
      timeout: 5000,
    });
    return {
      data: (data.data || []).map(transformBackendProductCard),
      meta: {
        total: data.meta?.total ?? 0,
        perPage: data.meta?.perPage ?? opts.perPage ?? 24,
        nextCursor: data.meta?.nextCursor ?? null,
        hasMore: Boolean(data.meta?.hasMore),
      },
    };
  } catch (err) {
    console.error(`Failed to fetch product cards from backend: ${url}`, err);
    return {
      data: [],
      meta: {
        total: 0,
        perPage: opts.perPage ?? 24,
        nextCursor: null,
        hasMore: false,
      },
    };
  }
});

export async function getCategoriesServer(): Promise<Category[]> {
  try {
    const data = await serverFetch<any>("/categories", { revalidate: 300, tags: ["products"] });
    return Array.isArray(data) ? data : data.data || [];
  } catch (err) {
    console.error("Failed to fetch categories from backend:", err);
    return [];
  }
}

export async function getBrandsServer(): Promise<any[]> {
  try {
    const data = await serverFetch<any>("/brands?activeOnly=true", { revalidate: 300, tags: ["products"] });
    return Array.isArray(data) ? data : data.data || [];
  } catch (err) {
    console.error("Failed to fetch brands from backend:", err);
    return [];
  }
}

/**
 * PLP facet twin of getBrandsServer: the global tag list for the archive
 * filter sidebar (name + slug per tag, same envelope-unwrap and ISR
 * options as brands). Sourced from `GET /tags/facets` — the tags
 * resource's visibility-gated facet route: only tags carried by at
 * least one visible product (active, non-draft) are returned, so the
 * rail never offers a filter that lands on an empty archive. Response
 * shape matches `GET /tags/public` (bare array with _count.products).
 * Never throws: a failed fetch resolves to [] and the archive falls
 * back to deriving tag options from loaded items, exactly as it did
 * before facets existed.
 */
export async function getTagsServer(): Promise<any[]> {
  try {
    const data = await serverFetch<any>("/tags/facets", { revalidate: 300, tags: ["products"] });
    return Array.isArray(data) ? data : data.data || [];
  } catch (err) {
    console.error("Failed to fetch tags from backend:", err);
    return [];
  }
}

export async function getFeaturedProductsServer(perPage = 50): Promise<ProductCardData[]> {
  const config = await getStorefrontConfigServer().catch(() => null);
  const hideOos = config?.features?.hideOosFromArchive === true;
  const res = await fetchProductCardsServer({
    isActive: true,
    isFeatured: true,
    perPage,
    hasStock: hideOos || undefined,
  });
  return res.data;
}

export async function getNewArrivalsServer(perPage = 8): Promise<ProductCardData[]> {
  const config = await getStorefrontConfigServer().catch(() => null);
  const hideOos = config?.features?.hideOosFromArchive === true;
  const res = await fetchProductCardsServer({
    isActive: true,
    perPage,
    sort: 'createdAt',
    order: 'desc',
    hasStock: hideOos || undefined,
  });
  return res.data;
}

export async function getPopularItemsServer(perPage = 8): Promise<ProductCardData[]> {
  const config = await getStorefrontConfigServer().catch(() => null);
  const hideOos = config?.features?.hideOosFromArchive === true;
  const res = await fetchProductCardsServer({
    isActive: true,
    perPage,
    sort: 'popularity',
    order: 'desc',
    hasStock: hideOos || undefined,
  });
  return res.data;
}

export const getProductBySlugServer = cache(async function getProductBySlugServer(slug: string): Promise<Product | null> {
  try {
    // ISR-safe (see fetchProductsServer above): `revalidate: 0` on this
    // statically-prerendered PDP path throws "static to dynamic" at runtime.
    // Surge-safe: at most 1 retry with a short timeout on this hot path.
    const data = await serverFetch<any>(`/products/slug/${encodeURIComponent(slug)}`, {
      revalidate: 60,
      tags: ["products"],
      maxRetries: 1,
      timeout: 5000,
    });
    return data ? transformBackendProduct(data) : null;
  } catch (err) {
    console.error(`Failed to fetch product by slug ${slug} from backend:`, err);
    return null;
  }
});

function shuffleArray<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Server-side mirror of RelatedProducts' client logic: same category fetch,
// same tag-match priority + shuffle, top 8. Lets the PDP render related
// items without a browser waterfall (see page.tsx Promise.all).
export const getRelatedProductsServer = cache(async function getRelatedProductsServer(
  product: Product,
): Promise<ProductCardData[]> {
  try {
    const config = await getStorefrontConfigServer().catch(() => null);
    const hideOos = config?.features?.hideOosFromArchive === true;
    const res = await fetchProductCardsServer({
      isActive: true,
      perPage: 20,
      category: product.categorySlug || product.category || undefined,
      hasStock: hideOos || undefined,
    });
    let list = res.data.filter((p) => p.id !== product.id);
    const productTags = product.tags || [];
    if (productTags.length > 0) {
      const tagged = list.filter((p) => (p.tags || []).some((t) => productTags.includes(t)));
      const untagged = list.filter((p) => !(p.tags || []).some((t) => productTags.includes(t)));
      list = [...shuffleArray(tagged), ...shuffleArray(untagged)];
    } else {
      list = shuffleArray(list);
    }
    return list.slice(0, 8);
  } catch (err) {
    console.error(`Failed to fetch related products for ${product.slug} from backend:`, err);
    return [];
  }
});

// Best-selling slugs for generateStaticParams (PDP prerender). Build-safe:
// any backend failure resolves to [] so `next build` never needs the API.
export const getTopProductSlugsServer = cache(async function getTopProductSlugsServer(
  limit = 200,
): Promise<string[]> {
  try {
    const res = await fetchProductCardsServer({
      isActive: true,
      perPage: limit,
      sort: 'popularity',
      order: 'desc',
    });
    return res.data.map((p) => p.slug).filter((s): s is string => Boolean(s));
  } catch (err) {
    console.error('Failed to fetch top product slugs from backend:', err);
    return [];
  }
});

// Cheap backend reachability probe for the PDP outage-vs-404 distinction.
// Cached per request; single attempt with a short timeout — error paths only.
export const getBackendStatusServer = cache(async function getBackendStatusServer(): Promise<boolean> {
  try {
    await serverFetch<any>('/system-settings/storefront', { maxRetries: 0, timeout: 3000 });
    return true;
  } catch {
    return false;
  }
});

// Size-chart presence for the PDP trigger (Fix 2): the SAME truthiness the
// pre-lazy client used (endpoint returns chart object vs null), resolved
// server-side where ISR caches it — zero browser requests, no flag-only
// over-display. Never throws. Inactive charts are already filtered by the
// backend (findByProductSlug), so presence === assigned AND active.
export const getSizeChartPresenceServer = cache(async function getSizeChartPresenceServer(
  slug: string,
): Promise<boolean> {
  try {
    const body = await serverFetch<any>(`/size-charts/by-product/${encodeURIComponent(slug)}`, {
      maxRetries: 1,
      timeout: 5000,
    });
    return body != null;
  } catch {
    return false;
  }
});

// Public reviews endpoint returns the { data, meta } envelope — unwrap here
// (with the same shape guard the client fallback uses) so SSR never breaks
// on the wrapper object. Never throws: PDP must render without reviews.
export const getReviewsServer = cache(async function getReviewsServer(slug: string): Promise<Review[]> {
  try {
    const body = await serverFetch<any>(`/reviews/product/${encodeURIComponent(slug)}`, {
      maxRetries: 1,
      timeout: 5000,
    });
    if (Array.isArray(body)) return body;
    return body?.data ?? [];
  } catch (err) {
    console.error(`Failed to fetch reviews for ${slug} from backend:`, err);
    return [];
  }
});
