/**
 * Dashboard rollup read path (Phase 5 WS-B): exactness + fallback.
 *
 * The rollup may serve booked-orders / cash-collected for covered
 * days before today (Dhaka); today is always live; any coverage gap
 * or rollup error falls back to the live queries for the whole range.
 * Live revenue is revenueWhere (PAID + live SALE) = rollup cash cohort,
 * so trashed/non-SALE payments need no cohort-difference fallback.
 */
import { DashboardService } from '../dashboard.service';

describe('DashboardService rollup read path', () => {
  let prisma: any;
  let rollupRead: any;

  beforeEach(() => {
    jest.useFakeTimers();
    // 2026-09-15 12:00 Dhaka.
    jest.setSystemTime(new Date('2026-09-15T06:00:00Z'));
    prisma = {
      order: {
        count: jest.fn(async () => 7),
        findMany: jest.fn(async () => []),
      },
      payment: {
        aggregate: jest.fn(async () => ({ _sum: { amount: 700 } })),
        count: jest.fn(async () => 0),
      },
      customerProfile: { count: jest.fn(async () => 3) },
      product: { count: jest.fn(async () => 4) },
      pageView: {
        count: jest.fn(async () => 9),
        groupBy: jest.fn(async () => []),
      },
    };
    rollupRead = {
      coverage: jest.fn(async () => ({
        covered: true,
        coveredDays: [],
        missingDays: [],
      })),
      sumRange: jest.fn(async () => ({
        bookedOrders: 10,
        cashCollected: 1000,
      })),
    };
  });

  afterEach(() => {
    jest.useRealTimers();
    delete process.env.ANALYTICS_ROLLUP_READ_ENABLED;
  });

  it('covered past range: totals come from rollup, live count/aggregate skipped', async () => {
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getStats('2026-09-01', '2026-09-10');
    expect(r.totalOrders).toBe(10);
    expect(r.totalRevenue).toBe(1000);
    expect(prisma.order.count).not.toHaveBeenCalled();
    expect(prisma.payment.aggregate).not.toHaveBeenCalled();
    expect(rollupRead.sumRange).toHaveBeenCalledWith({
      startDay: '2026-09-01',
      endDay: '2026-09-10',
    });
  });

  it('range including today: rollup through yesterday + live today', async () => {
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getStats('2026-09-01', '2026-09-15');
    expect(rollupRead.sumRange).toHaveBeenCalledWith({
      startDay: '2026-09-01',
      endDay: '2026-09-14',
    });
    expect(r.totalOrders).toBe(17); // 10 rollup + 7 live today
    expect(r.totalRevenue).toBe(1700); // 1000 + 700
  });

  it('coverage gap: whole range falls back live', async () => {
    rollupRead.coverage = jest.fn(async () => ({
      covered: false,
      coveredDays: [],
      missingDays: ['2026-09-05'],
    }));
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getStats('2026-09-01', '2026-09-10');
    expect(r.totalOrders).toBe(7);
    expect(r.totalRevenue).toBe(700);
    expect(rollupRead.sumRange).not.toHaveBeenCalled();
  });

  it('trashed/non-SALE PAID payments in span: rollup still serves (live revenueWhere excludes them too)', async () => {
    prisma.payment.count = jest.fn(async () => 1);
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getStats('2026-09-01', '2026-09-10');
    expect(r.totalOrders).toBe(10);
    expect(r.totalRevenue).toBe(1000);
    expect(prisma.payment.count).not.toHaveBeenCalled();
  });

  it('rollup error: falls back live, dashboard does not fail', async () => {
    rollupRead.coverage = jest.fn(async () => {
      throw new Error('relation does not exist');
    });
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getStats('2026-09-01', '2026-09-10');
    expect(r.totalOrders).toBe(7);
    expect(r.totalRevenue).toBe(700);
  });

  it('no explicit range: live (rolling default is not day-aligned)', async () => {
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getAnalytics();
    expect(r.ordersLast30Days).toBe(7);
    expect(rollupRead.coverage).not.toHaveBeenCalled();
  });

  it('ANALYTICS_ROLLUP_READ_ENABLED=false: live', async () => {
    process.env.ANALYTICS_ROLLUP_READ_ENABLED = 'false';
    const svc = new DashboardService(prisma, rollupRead);
    const r = await svc.getStats('2026-09-01', '2026-09-10');
    expect(r.totalOrders).toBe(7);
    expect(rollupRead.coverage).not.toHaveBeenCalled();
  });

  it('no rollup service injected: live (pre-WS-B construction)', async () => {
    const svc = new DashboardService(prisma);
    const r = await svc.getStats('2026-09-01', '2026-09-10');
    expect(r.totalOrders).toBe(7);
    expect(r.totalRevenue).toBe(700);
  });
});
