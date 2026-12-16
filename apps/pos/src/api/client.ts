import axios from 'axios';
import { useSessionStore } from '../stores/session-store';
import { API_BASE_URL } from '../lib/api-base';
import { buildAnalyticsQuery } from '../lib/analytics-range';
import { buildReceiptFromPosOrder, type ReceiptData, type ReceiptContext } from '../lib/receipt';
import { authClient } from '../lib/better-auth-client';
import { shouldRecoverOn401 } from '../lib/auth-session';

const api = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

/**
 * Phase 3 session recovery. Primary: Better Auth session cookie
 * (sliding refresh) — revalidate with getSession() and replay once.
 * Dual-acceptance fallback: a pre-cutover legacy refresh cookie may
 * still mint a legacy token; only attempted while a legacy token
 * exists. Both fail -> clear legacy token and bounce to /pos/
 * (unchanged UX). `x-pos-session-id` handling is untouched.
 */
let recoveryPromise: Promise<boolean> | null = null;
const RECOVERY_RETRY_DELAYS = [0, 2000, 4000, 8000, 16000];

// A hung get-session must never stall recovery (see admin api-client):
// bound it so the legacy-refresh fallback still runs.
const BA_SESSION_TIMEOUT_MS = 4000;

async function tryBetterAuthSession(): Promise<boolean> {
  try {
    const { data } = await Promise.race([
      authClient.getSession(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error('get-session timeout')), BA_SESSION_TIMEOUT_MS),
      ),
    ]);
    return !!data?.session;
  } catch {
    return false;
  }
}

async function tryLegacyRefresh(): Promise<boolean> {
  if (!localStorage.getItem('pos_access_token')) return false;
  try {
    const res = await axios.post<{ accessToken: string }>(
      `${api.defaults.baseURL}/auth/refresh`,
      {},
      { withCredentials: true },
    );
    if (res.data?.accessToken) {
      localStorage.setItem('pos_access_token', res.data.accessToken);
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function recoverSession(): Promise<boolean> {
  if (!recoveryPromise) {
    recoveryPromise = (async () => {
      for (const delay of RECOVERY_RETRY_DELAYS) {
        if (delay > 0) await new Promise((r) => setTimeout(r, delay));
        if (await tryBetterAuthSession()) return true;
        if (await tryLegacyRefresh()) return true;
      }
      return false;
    })().finally(() => {
      recoveryPromise = null;
    });
  }
  return recoveryPromise;
}

api.interceptors.request.use((config) => {
  // Dual-acceptance only: pre-cutover legacy JWT while one exists.
  // BA sessions authenticate via the httpOnly cookie.
  const token = localStorage.getItem('pos_access_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  const sessionId = useSessionStore.getState().sessionId;
  if (sessionId) {
    config.headers['x-pos-session-id'] = sessionId;
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const originalRequest = error.config;
    if (!shouldRecoverOn401(error.response?.status, originalRequest?.url, !!originalRequest?._retry)) {
      if ((error.response?.status === 401 || error.response?.status === 403) && originalRequest?._retry) {
        localStorage.removeItem('pos_access_token');
        window.location.href = '/pos/';
      }
      return Promise.reject(error);
    }
    originalRequest._retry = true;

    if (await recoverSession()) {
      const token = localStorage.getItem('pos_access_token');
      if (token) originalRequest.headers.Authorization = `Bearer ${token}`;
      return api(originalRequest);
    }

    localStorage.removeItem('pos_access_token');
    window.location.href = '/pos/';
    return Promise.reject(error);
  },
);

export default api;

/** @deprecated Phase 3: sign-in goes through Better Auth (pages/login.tsx).
 *  Kept only so any stray import keeps compiling during the window. */
export const loginApi = (email: string, password: string) =>
  api.post('/auth/login', { email, password });

export const getMe = () => api.get('/auth/me');

export const openSession = (showroomId: string, openingBalance: number) =>
  api.post('/pos/sessions', { showroomId, openingBalance });

export const getActiveSession = (showroomId: string) =>
  api.get('/pos/sessions/active', { params: { showroomId } });

export const closeSession = (id: string, closingBalance: number, notes?: string) =>
  api.patch(`/pos/sessions/${id}/close`, { closingBalance, notes });

export const createPosOrder = (data: any, idempotencyKey?: string) =>
  api.post('/pos/orders', data, idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {});

export const getPosOrderById = (id: string) =>
  api.get(`/pos/orders/${id}`);

export const getPosProducts = (params: { search?: string; categoryId?: string; barcode?: string; page?: number }) =>
  api.get('/pos/products', { params });

export const getCategoryTree = () =>
  api.get('/categories/tree');

export const findCustomerByPhone = (phone: string) =>
  api.get('/pos/customers', { params: { phone } });

export const quickCreateCustomer = (phone: string, name?: string) =>
  api.post('/pos/customers/quick', { phoneNumber: phone, firstName: name });

export const getShowrooms = () =>
  api.get('/warehouses', { params: { type: 'showroom' } });

export interface PosBranding {
  storeName: string
  storefrontFavicon: string
  adminFavicon: string
}

export const getPosBranding = async (): Promise<PosBranding> => {
  const res = await api.get('/system-settings/branding')
  const d = res.data ?? {}
  return {
    storeName: d.storeName ?? '',
    storefrontFavicon: d.storefrontFavicon ?? '',
    adminFavicon: d.adminFavicon ?? '',
  }
}

/**
 * Same `/system-settings/storefront` payload the admin order-sticker
 * template reads — so the thermal receipt follows the identical logo /
 * showroom-name / phone / display / currency settings. Cached for the
 * tab so repeated receipts don't re-fetch.
 */
export interface PosStorefrontConfig {
  storeName: string
  storePhone: string
  storeLogo: string
  storefrontFavicon: string
  displayMode: 'logo' | 'name+logo' | 'name'
  currencySymbol: string
}

let storefrontConfigPromise: Promise<PosStorefrontConfig> | null = null

export const getPosStorefrontConfig = (): Promise<PosStorefrontConfig> => {
  if (storefrontConfigPromise) return storefrontConfigPromise
  const empty = () => ({
    storeName: '',
    storePhone: '',
    storeLogo: '',
    storefrontFavicon: '',
    displayMode: 'name' as const,
    currencySymbol: '৳',
  })
  storefrontConfigPromise = api
    .get('/system-settings/storefront')
    .then((res) => {
      const d = res.data ?? {}
      const display = d.systems?.[0]?.display || 'name'
      return {
        storeName: d.store?.name || '',
        storePhone: d.store?.phone || '',
        storeLogo: d.branding?.storeLogo || '',
        storefrontFavicon: d.branding?.storefrontFavicon || '',
        displayMode:
          display === 'logo' || display === 'name+logo' ? display : 'name',
        currencySymbol: d.currency?.symbol || '৳',
      } as PosStorefrontConfig
    })
    .catch(() => {
      storefrontConfigPromise = null // allow a retry on next call
      return empty()
    })
  return storefrontConfigPromise
}

/**
 * Build a thermal receipt from a POS order (fresh or reprinted), enriching
 * it with storefront settings (logo / showroom phone / display mode /
 * currency) so the output matches the admin order-sticker branding.
 */
export const buildPosReceipt = async (
  order: Parameters<typeof buildReceiptFromPosOrder>[0],
  ctx: ReceiptContext = {},
): Promise<ReceiptData> => {
  const cfg = await getPosStorefrontConfig()
  return buildReceiptFromPosOrder(order, {
    storeName: cfg.storeName || ctx.showroomName || 'EcoMate',
    storePhone: cfg.storePhone,
    storeLogo: cfg.storeLogo,
    storefrontFavicon: cfg.storefrontFavicon,
    displayMode: cfg.displayMode,
    currencySymbol: cfg.currencySymbol,
    cashierName: ctx.cashierName,
    cartItems: ctx.cartItems,
  })
}

export const getPaymentGateways = () =>
  api.get('/gateways', { params: { surface: 'pos' } });

export const getSessionOrders = (sessionId: string) =>
  api.get(`/pos/sessions/${sessionId}/orders`);

export const getProductAvailability = (productId: string, showroomId: string, variantId?: string) =>
  api.get(`/pos/products/${productId}/availability`, { params: { showroomId, variantId } });

export const createTransferRequest = (data: {
  items: {
    productId: string
    variantId?: string
    sourceWarehouseId: string
    quantity: number
  }[]
  notes?: string
}) => api.post('/pos/transfer-requests', data);

export const validateStock = (data: { items: { productId?: string; variantId?: string; quantity: number }[] }) =>
  api.post('/pos/orders/validate-stock', data);

// ---- POS Sales Analytics (spec 2026-09-29, §5 contract) ----
// Session-scoped via the `x-pos-session-id` header (request interceptor
// above). Never send any showroomId — the server resolves the showroom
// from the session and rejects client-supplied overrides with 400.

export type PosAnalyticsScope = 'showroom' | 'mine';

export type PosAnalyticsPreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'previous_month'
  | 'custom';

export interface PosAnalyticsRangeParams {
  scope: PosAnalyticsScope;
  preset: PosAnalyticsPreset;
  /** Dhaka YYYY-MM-DD. Sent only when preset === 'custom'. */
  from?: string;
  /** Dhaka YYYY-MM-DD. Sent only when preset === 'custom'. */
  to?: string;
}

export interface PosAnalyticsKpis {
  netSales: number;
  grossSales: number;
  refundsTotal: number;
  discountTotal: number;
  totalOrders: number;
  unitsSold: number;
  avgOrderValue: number;
}

export interface PosAnalyticsTransaction {
  orderId: string;
  displayId: string;
  reportingAt: string;
  customerName: string;
  staffName: string;
  itemsSummary: string;
  quantity: number;
  discount: number;
  total: number;
  paymentMethods: string[];
  status: string;
}

export type PosAnalyticsSort = 'reportingAt' | 'total';
export type SortOrder = 'asc' | 'desc';

export interface PosAnalyticsTransactionParams extends PosAnalyticsRangeParams {
  page?: number;
  pageSize?: number;
  sort?: PosAnalyticsSort;
  order?: SortOrder;
}

export const getPosAnalyticsOverview = (params: PosAnalyticsRangeParams) =>
  api.get('/pos/analytics/overview', { params: buildAnalyticsQuery(params) });

export const getPosAnalyticsTransactions = (params: PosAnalyticsTransactionParams) =>
  api.get('/pos/analytics/transactions', { params: buildAnalyticsQuery(params) });

export const exportPosAnalyticsExcel = (
  params: PosAnalyticsRangeParams,
  onDownloadProgress?: (e: { loaded: number; total?: number }) => void,
) =>
  api.get('/pos/analytics/export.xlsx', {
    params: buildAnalyticsQuery(params),
    responseType: 'blob',
    ...(onDownloadProgress ? { onDownloadProgress } : {}),
  });
