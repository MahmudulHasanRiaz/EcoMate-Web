import { beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'vitest-browser-react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { userEvent } from 'vitest/browser'
import { TrackingMonitoring } from '@/features/settings/tracking/monitoring'
import { monitoringApi } from '@/features/settings/tracking/monitoring-api'

vi.mock('@/features/settings/tracking/monitoring-api', () => ({
  monitoringApi: {
    overview: vi.fn(),
    failures: vi.fn(),
    freshness: vi.fn(),
    dedup: vi.fn(),
    health: vi.fn(),
    mirrorCapture: vi.fn(),
    quality: vi.fn(),
    coverage: vi.fn(),
    watchdog: vi.fn(),
    healthScore: vi.fn(),
    purchaseReconciliation: vi.fn(),
    timeline: vi.fn(),
  },
}))

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ to, children, className }: { to: string; children?: React.ReactNode; className?: string }) => (
    <a href={to} className={className}>{children}</a>
  ),
  useLocation: () => ({ pathname: '/mon/settings/tracking/monitoring' }),
}))

const MOCK_OVERVIEW = {
  volumeByEventType: [
    { eventType: 'Purchase', count: 42 },
    { eventType: 'AddToCart', count: 17 },
  ],
  dispatchFunnel: {
    meta: { pending: 1, sending: 0, sent: 30, retry: 2, failed: 1, dead: 0, skipped: 0, deduped: 5 },
    tiktok: { pending: 0, sending: 0, sent: 20, retry: 0, failed: 0, dead: 0, skipped: 0, deduped: 0 },
  },
  deadStats: { deadCount: 3, dlqDepth: 2 },
}

const MOCK_FAILURES = {
  topFailures: [{ errorMsg: 'timeout contacting meta', count: 7 }],
  retryHistogram: [
    { attemptCount: 1, count: 3 },
    { attemptCount: 2, count: 1 },
  ],
}

const MOCK_FRESHNESS = { avgCaptureToDispatchSec: 1.5, p95CaptureToDispatchSec: 4.2 }

const MOCK_DEDUP = {
  keyUsage: [
    { key: 'event_id', events: 40 },
    { key: 'context_external_id', events: 10 },
    { key: 'fbp', events: 5 },
    { key: 'fbc', events: 2 },
  ],
}

const MOCK_HEALTH = {
  relayHealth: { relayEnabled: true, pendingCount: 2, claimedCount: 0, oldestPendingAgeSec: 5 },
  redisHealth: { connected: true },
  queueHealth: { waiting: 1, active: 2, delayed: 0, failed: 0, completed: 5, reachable: true },
  dispatcherHealth: { sending: 1 },
}

const MOCK_MIRROR = {
  mirrorCapture: { totalSnapshots: 59, browserOrigin: 10, serverOrigin: 49, browserMirrorRatio: 0.169 },
}

const MOCK_TIMELINE = {
  eventType: 'InitiateCheckout',
  status: 'SENT',
  events: [
    {
      id: 'e1',
      snapshotId: 's1',
      eventId: 'evt-123',
      orderId: 'o1',
      ctxId: null,
      provider: 'meta',
      queueJobId: 'q1',
      fromStatus: 'PENDING',
      toStatus: 'SENT',
      attempt: 1,
      message: null,
      createdAt: '2026-08-02T10:00:00.000Z',
    },
    {
      id: 'e2',
      snapshotId: 's1',
      eventId: 'evt-123',
      orderId: 'o1',
      ctxId: null,
      provider: 'meta',
      queueJobId: 'q1',
      fromStatus: 'SENDING',
      toStatus: 'RETRY',
      attempt: 2,
      message: 'timeout',
      createdAt: '2026-08-02T10:00:05.000Z',
    },
  ],
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={queryClient}>
      <TrackingMonitoring />
    </QueryClientProvider>
  )
}

describe('TrackingMonitoring page', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(monitoringApi.overview).mockResolvedValue(MOCK_OVERVIEW as any)
    vi.mocked(monitoringApi.failures).mockResolvedValue(MOCK_FAILURES as any)
    vi.mocked(monitoringApi.freshness).mockResolvedValue(MOCK_FRESHNESS as any)
    vi.mocked(monitoringApi.dedup).mockResolvedValue(MOCK_DEDUP as any)
    vi.mocked(monitoringApi.health).mockResolvedValue(MOCK_HEALTH as any)
    vi.mocked(monitoringApi.mirrorCapture).mockResolvedValue(MOCK_MIRROR as any)
    vi.mocked(monitoringApi.quality).mockResolvedValue({
      quality: { windowedDispatches: 0, sent: 0, deduped: 0, failed: 0, dead: 0, retried: 0, replayed: 0, dedupRate: 0, retryRate: 0, dedupedCaptures: 0, capturedSnapshots: 0, emq: { windowedDispatches: 0, qualityFlagged: 0, noEmPhShare: 0 }, mirror: { totalSnapshots: 0, browserOrigin: 0, serverOrigin: 0, browserMirrorRatio: 0 } },
    } as any)
    vi.mocked(monitoringApi.coverage).mockResolvedValue({ identityCoverage: [] } as any)
    vi.mocked(monitoringApi.watchdog).mockResolvedValue({ violations: [] } as any)
    vi.mocked(monitoringApi.healthScore).mockResolvedValue({ healthScore: { score: 100, grade: 'A', penalties: [] } } as any)
    vi.mocked(monitoringApi.purchaseReconciliation).mockResolvedValue({
      reconciliation: {
        newOrders: 0, confirmedOrders: 0, deliveredOrders: 0,
        confirmedBySource: { DIRECT_WEBSITE: 0, POS: 0, INCOMPLETE_CONVERSION: 0, MANUAL: 0 },
        eligibleConfirmed: 0, configExcludedConfirmed: 0, configExcludedBreakdown: [],
        expectedPurchases: 0, canonicalPurchases: 0, matchedPurchases: 0,
        missingEligiblePurchases: 0, unexpectedPurchases: 0, dedupedPurchases: 0,
        instantPurchases: 0, validatedPurchases: 0, offlinePurchases: 0, browserPurchases: 0, replayedEvents: 0,
        providerReconciliation: [],
        missingOrderIds: [], unexpectedOrderIds: [], configExcludedOrderIds: [],
        metaPurchaseMode: 'instant', metaValidatedStatus: '', range: { from: '2026-09-20', to: '2026-09-20' },
      },
    } as any)
    vi.mocked(monitoringApi.timeline).mockResolvedValue(MOCK_TIMELINE as any)
  })

  it('renders the page heading and KPI section headings', async () => {
    const screen = await renderPage()

    await expect.element(screen.getByRole('heading', { name: 'Tracking Monitoring' })).toBeInTheDocument()
    await expect.element(screen.getByText('Volume by Event Type')).toBeInTheDocument()
    await expect.element(screen.getByText('Dispatch Funnel')).toBeInTheDocument()
    await expect.element(screen.getByText('Top Failures')).toBeInTheDocument()
    await expect.element(screen.getByText('Retry Histogram')).toBeInTheDocument()
    await expect.element(screen.getByText('Freshness')).toBeInTheDocument()
    await expect.element(screen.getByText('Identifier Usage')).toBeInTheDocument()
    await expect.element(screen.getByText('Pipeline Health')).toBeInTheDocument()
    await expect.element(screen.getByText('Browser Mirror Capture')).toBeInTheDocument()
    await expect.element(screen.getByText('Event Timeline')).toBeInTheDocument()
  })

  it('renders volume by event type with counts', async () => {
    const screen = await renderPage()

    // Use exact match to avoid matching "Purchase" in the reconciliation card description
    await expect.element(screen.getByText('Purchase', { exact: true })).toBeInTheDocument()
    await expect.element(screen.getByText('42', { exact: true })).toBeInTheDocument()
    await expect.element(screen.getByText('AddToCart')).toBeInTheDocument()
    await expect.element(screen.getByText('17', { exact: true })).toBeInTheDocument()
  })

  it('renders per-provider dispatch funnel rows and DEAD/DLQ stats', async () => {
    const screen = await renderPage()

    await expect.element(screen.getByRole('cell', { name: 'meta' })).toBeInTheDocument()
    await expect.element(screen.getByRole('cell', { name: 'tiktok' })).toBeInTheDocument()
    await expect.element(screen.getByText('Dead', { exact: true })).toBeInTheDocument()
    await expect.element(screen.getByText('Skipped', { exact: true })).toBeInTheDocument()
    // Check dispatch funnel table headers exist
    await expect.element(screen.getByText('Dispatch Funnel')).toBeInTheDocument()
    // DEAD count + DLQ depth
    await expect.element(screen.getByText('DEAD events')).toBeInTheDocument()
    await expect.element(screen.getByText('DLQ depth')).toBeInTheDocument()
  })

  it('renders top failures and the retry histogram', async () => {
    const screen = await renderPage()

    await expect.element(screen.getByText('timeout contacting meta')).toBeInTheDocument()
    await expect.element(screen.getByText('7', { exact: true })).toBeInTheDocument()
    await expect.element(screen.getByText('2 attempts · 1 event')).toBeInTheDocument()
  })

  it('renders freshness avg + p95', async () => {
    const screen = await renderPage()

    await expect.element(screen.getByText('Average')).toBeInTheDocument()
    await expect.element(screen.getByText('P95')).toBeInTheDocument()
    await expect.element(screen.getByText('1.5s')).toBeInTheDocument()
    await expect.element(screen.getByText('4.2s')).toBeInTheDocument()
  })

  it('renders dedup key usage counts', async () => {
    const screen = await renderPage()

    await expect.element(screen.getByText('event_id', { exact: true })).toBeInTheDocument()
    await expect.element(screen.getByText('context external_id (availability)')).toBeInTheDocument()
    await expect.element(screen.getByText('fbp (contexts)')).toBeInTheDocument()
    await expect.element(screen.getByText('fbc (contexts)')).toBeInTheDocument()
  })

  it('searches an eventId and renders the timeline rows', async () => {
    const screen = await renderPage()

    const input = screen.getByPlaceholder(/event id/i)
    await userEvent.fill(input, 'evt-123')
    await userEvent.click(screen.getByRole('button', { name: /search/i }))

    await vi.waitFor(() => expect(monitoringApi.timeline).toHaveBeenCalledWith('evt-123'))
    await expect.element(screen.getByText('evt-123')).toBeInTheDocument()
    await expect.element(screen.getByText('InitiateCheckout')).toBeInTheDocument()
    await expect.element(screen.getByRole('cell', { name: 'SENT', exact: true })).toBeInTheDocument()
    await expect.element(screen.getByRole('cell', { name: 'RETRY', exact: true })).toBeInTheDocument()
  })
})
