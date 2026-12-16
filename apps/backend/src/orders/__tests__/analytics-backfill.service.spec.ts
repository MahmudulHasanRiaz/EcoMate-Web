/**
 * Phase 5 WS-A (P12/Q-S3) — automatic backfill derivation + drain tests.
 * The service must be idempotent (marker-guarded updates), resumable
 * (work set = analyticsBackfilledAt IS NULL), and derive exactly what the
 * live writers derive (ChannelResolver + deriveRecognition).
 */
import { AnalyticsBackfillService } from '../analytics-backfill.service';

function row(overrides: Record<string, unknown> = {}): any {
  return {
    id: 'o1',
    kind: 'SALE',
    source: 'ECOMMERCE',
    salesChannel: 'WEBSITE',
    sourcePlatform: null,
    sourceType: null,
    sourceEntity: null,
    attribution: null,
    timeline: [],
    posSession: null,
    returnOfOrder: null,
    exchangeOfOrder: null,
    ...overrides,
  };
}

function makeService(prisma: any) {
  return new AnalyticsBackfillService(prisma);
}

describe('AnalyticsBackfillService.deriveRow', () => {
  const svc = makeService({});
  const showrooms = new Map([['dhaka showroom', 'wh-1']]);

  it('website order with utm facebook => ONLINE + FACEBOOK, recognition from timeline', () => {
    const data = svc.deriveRow(
      row({
        attribution: { utm: { source: 'facebook' } },
        timeline: [
          { status: 'Delivered', timestamp: '2026-01-02T00:00:00.000Z' },
          { status: 'Delivered', timestamp: '2026-01-03T00:00:00.000Z' },
        ],
      }),
      null,
      showrooms,
    )!;
    expect(data.salesChannelType).toBe('ONLINE');
    expect(data.marketingChannel).toBe('FACEBOOK');
    expect(data.showroomId).toBeNull();
    expect((data.firstDeliveredAt as Date).toISOString()).toBe(
      '2026-01-02T00:00:00.000Z',
    );
    expect((data.revenueDate as Date).toISOString()).toBe(
      '2026-01-03T00:00:00.000Z',
    );
    expect(data.revenueDateSource).toBe('timeline');
    expect(data.analyticsBackfilledAt).toBeInstanceOf(Date);
  });

  it('POS order takes the session showroom FK, OFFLINE, no marketing', () => {
    const data = svc.deriveRow(
      row({
        source: 'POS',
        salesChannel: 'POS',
        sourcePlatform: 'POS',
        sourceType: 'SHOWROOM',
        sourceEntity: 'Dhaka Showroom',
        posSession: { showroomId: 'wh-9' },
      }),
      null,
      showrooms,
    )!;
    expect(data.salesChannelType).toBe('OFFLINE');
    expect(data.marketingChannel).toBeNull();
    expect(data.showroomId).toBe('wh-9');
    expect(data.revenueDate).toBeNull();
  });

  it('walk-in resolves showroom by unique name; unknown name => NULL', () => {
    const known = svc.deriveRow(
      row({ salesChannel: 'WALK_IN', sourceEntity: 'Dhaka Showroom' }),
      null,
      showrooms,
    )!;
    expect(known.showroomId).toBe('wh-1');
    const unknown = svc.deriveRow(
      row({ salesChannel: 'WALK_IN', sourceEntity: 'Nowhere' }),
      null,
      showrooms,
    )!;
    expect(unknown.showroomId).toBeNull();
  });

  it('call order never yields a marketing channel', () => {
    const data = svc.deriveRow(
      row({
        salesChannel: 'CALL',
        sourcePlatform: 'PHONE',
        sourceType: 'CALL',
      }),
      null,
      showrooms,
    )!;
    expect(data.salesChannelType).toBe('OFFLINE');
    expect(data.marketingChannel).toBeNull();
  });

  it('dispatch fallback dates revenue when timeline has no Delivered', () => {
    const at = new Date('2026-02-01T00:00:00.000Z');
    const data = svc.deriveRow(row(), at, showrooms)!;
    expect(data.revenueDate).toEqual(at);
    expect(data.revenueDateSource).toBe('dispatch');
    expect(data.firstDeliveredAt).toBeNull();
  });

  it('exchange leg inherits original dimensions', () => {
    const data = svc.deriveRow(
      row({
        kind: 'EXCHANGE',
        source: 'MANUAL',
        salesChannel: null,
        exchangeOfOrder: {
          salesChannelType: 'ONLINE',
          marketingChannel: 'INSTAGRAM',
          showroomId: null,
          analyticsBackfilledAt: new Date(),
        },
      }),
      null,
      showrooms,
    )!;
    expect(data.salesChannelType).toBe('ONLINE');
    expect(data.marketingChannel).toBe('INSTAGRAM');
  });

  it('exchange leg defers while original is unstamped', () => {
    const data = svc.deriveRow(
      row({
        kind: 'RETURN',
        returnOfOrder: {
          salesChannelType: null,
          marketingChannel: null,
          showroomId: null,
          analyticsBackfilledAt: null,
        },
      }),
      null,
      showrooms,
    );
    expect(data).toBeNull();
  });
});

describe('AnalyticsBackfillService.run (drain)', () => {
  it('stamps batches with marker guard until work set is empty; second run is a no-op', async () => {
    const unstamped = [row({ id: 'a' }), row({ id: 'b' })];
    const updates: any[] = [];
    const prisma: any = {
      warehouse: { findMany: jest.fn().mockResolvedValue([]) },
      order: {
        findMany: jest.fn(async () => unstamped.splice(0, unstamped.length)),
        updateMany: jest.fn(async (args: any) => {
          updates.push(args);
          return { count: 1 };
        }),
      },
      dispatch: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const svc = makeService(prisma);
    await expect(svc.run()).resolves.toBe(2);
    expect(updates).toHaveLength(2);
    for (const u of updates) {
      expect(u.where.analyticsBackfilledAt).toBeNull();
      expect(u.data.analyticsBackfilledAt).toBeInstanceOf(Date);
      expect(u.data.salesChannelType).toBe('ONLINE');
    }
    // Idempotent: nothing left unstamped.
    await expect(svc.run()).resolves.toBe(0);
  });

  it('does not spin when every row defers (original unstamped)', async () => {
    const prisma: any = {
      warehouse: { findMany: jest.fn().mockResolvedValue([]) },
      order: {
        findMany: jest.fn().mockResolvedValue([
          row({
            id: 'x',
            kind: 'RETURN',
            returnOfOrder: {
              salesChannelType: null,
              marketingChannel: null,
              showroomId: null,
              analyticsBackfilledAt: null,
            },
          }),
        ]),
        updateMany: jest.fn(),
      },
      dispatch: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const svc = makeService(prisma);
    await expect(svc.run()).resolves.toBe(0);
    expect(prisma.order.updateMany).not.toHaveBeenCalled();
  });
});
