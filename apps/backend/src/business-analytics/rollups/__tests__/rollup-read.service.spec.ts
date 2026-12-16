/**
 * Rollup read service tests (Phase 5 WS-B): Decimal→number mapping,
 * cent-exact range sums, and the coverage-marker contract (a processed
 * empty day is covered; a day with no marker is missing, never zero).
 */
import { AnalyticsDailyRollupReadService } from '../rollup-read.service';

function row(overrides: Record<string, any> = {}): any {
  const money = (n: number) => ({ toNumber: () => n });
  return {
    id: 'r1',
    date: new Date(Date.UTC(2026, 8, 10)),
    status: 'Delivered',
    channel: 'WEBSITE',
    recognisedOrders: 2,
    grossSales: money(2000),
    discounts: money(100),
    cogs: money(1200),
    fulfillmentCost: money(0),
    paymentFees: money(0),
    deliveryChargeRetained: money(0),
    partialOrders: 0,
    partialGrossSales: money(0),
    partialNetSales: money(0),
    partialReturnedAmount: money(0),
    costNotSetUnits: 0,
    costNotSetAmount: money(0),
    costNotSetLines: 0,
    cogsActualUnits: 2,
    cogsEstimatedUnits: 0,
    cogsUnavailableUnits: 0,
    cogsUnavailableItems: 0,
    shipActualOrders: 0,
    shipEstimatedOrders: 0,
    shipUnavailableOrders: 0,
    paidPayments: 2,
    paymentsWithFee: 0,
    paymentsWithoutFee: 2,
    onlineRecognisedOrders: 2,
    codRecognisedOrders: 0,
    codSettledOrders: 0,
    codUnsettledOrders: 0,
    deliveryChargeInferences: 0,
    excludedCodShippingCharge: money(0),
    returnsAmount: money(0),
    returnedCogs: money(0),
    damagedCogs: money(0),
    returnEvents: 0,
    receivedReturnEvents: 0,
    refundsReversal: money(0),
    informationalRefunds: money(0),
    cashCollected: money(1900),
    cashPayments: 2,
    bookedAmount: money(2000),
    bookedOrders: 2,
    netSales: money(1900),
    cogsNet: money(1200),
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

describe('AnalyticsDailyRollupReadService', () => {
  it('maps Decimals to numbers and sums a range in cents', async () => {
    const prisma: any = {
      analyticsDailyRollup: {
        findMany: jest.fn(async () => [row(), row({ id: 'r2' })]),
      },
      analyticsRollupCoverageDay: { findMany: jest.fn(async () => []) },
    };
    const svc = new AnalyticsDailyRollupReadService(prisma);
    const totals = await svc.sumRange({
      startDay: '2026-09-10',
      endDay: '2026-09-10',
    });
    expect(totals.bookedOrders).toBe(4);
    expect(totals.cashCollected).toBe(3800);
    expect(totals.netSales).toBe(3800);
    expect(totals.grossSales).toBe(4000);
  });

  it('coverage: marker days covered (incl. empty), unmarked missing', async () => {
    const prisma: any = {
      analyticsDailyRollup: { findMany: jest.fn(async () => []) },
      analyticsRollupCoverageDay: {
        findMany: jest.fn(async () => [
          { date: new Date(Date.UTC(2026, 8, 9)) },
          { date: new Date(Date.UTC(2026, 8, 11)) },
        ]),
      },
    };
    const svc = new AnalyticsDailyRollupReadService(prisma);
    const cov = await svc.coverage({
      startDay: '2026-09-09',
      endDay: '2026-09-11',
    });
    expect(cov.coveredDays).toEqual(['2026-09-09', '2026-09-11']);
    expect(cov.missingDays).toEqual(['2026-09-10']);
    expect(cov.covered).toBe(false);
  });

  it('coverage: fully marked range is covered even with zero rows', async () => {
    const prisma: any = {
      analyticsDailyRollup: { findMany: jest.fn(async () => []) },
      analyticsRollupCoverageDay: {
        findMany: jest.fn(async () => [
          { date: new Date(Date.UTC(2026, 8, 9)) },
          { date: new Date(Date.UTC(2026, 8, 10)) },
        ]),
      },
    };
    const svc = new AnalyticsDailyRollupReadService(prisma);
    const cov = await svc.coverage({
      startDay: '2026-09-09',
      endDay: '2026-09-10',
    });
    expect(cov.covered).toBe(true);
    expect(cov.missingDays).toEqual([]);
  });
});
