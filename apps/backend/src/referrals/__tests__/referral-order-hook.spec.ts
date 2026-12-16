import { tryReferralConversionForOrder } from '../referral-order-hook';

/**
 * Referral auto-issuance hook contract (Phase 2). The hook is called
 * post-commit from every order path that can qualify a lead:
 * create ('placed'), updateStatus / bulkStatusChange /
 * transitionOrderStatus ('delivered'). These tests pin the hook itself;
 * convertForOrder's licence/trigger/idempotency gates are pinned in
 * referrals.service.spec.ts.
 */
describe('tryReferralConversionForOrder', () => {
  const order = {
    guestPhone: '01712345678',
    customerPhone: '+8801812345678',
    total: '600.00',
    customer: { phone: '01912345678' },
  };

  function makeDeps(overrides: Record<string, unknown> = {}) {
    return {
      prisma: {
        order: { findUnique: jest.fn().mockResolvedValue(order) },
      },
      referrals: {
        convertForOrder: jest
          .fn()
          .mockResolvedValue({ converted: true, alreadyConverted: false }),
      },
      logger: { warn: jest.fn() },
      ...overrides,
    } as never;
  }

  it('placed: converts with guest phone first and total in poisha', async () => {
    const deps: any = makeDeps();
    await tryReferralConversionForOrder(deps, 'order-1', 'placed');
    expect(deps.referrals.convertForOrder).toHaveBeenCalledWith(
      '01712345678',
      'order-1',
      60000,
      'placed',
    );
  });

  it('delivered: same conversion on the delivered event', async () => {
    const deps: any = makeDeps();
    await tryReferralConversionForOrder(deps, 'order-1', 'delivered');
    expect(deps.referrals.convertForOrder).toHaveBeenCalledWith(
      '01712345678',
      'order-1',
      60000,
      'delivered',
    );
  });

  it('falls back guest -> order-time snapshot -> profile phone', async () => {
    const deps: any = makeDeps({
      prisma: {
        order: {
          findUnique: jest
            .fn()
            .mockResolvedValueOnce({ ...order, guestPhone: null })
            .mockResolvedValueOnce({
              ...order,
              guestPhone: null,
              customerPhone: null,
            }),
        },
      },
    });
    await tryReferralConversionForOrder(deps, 'order-1', 'delivered');
    await tryReferralConversionForOrder(deps, 'order-1', 'delivered');
    expect(deps.referrals.convertForOrder.mock.calls.map((c: any[]) => c[0])).toEqual([
      '+8801812345678',
      '01912345678',
    ]);
  });

  it('no-ops when unwired, order missing, or phone missing', async () => {
    const unwired: any = makeDeps({ referrals: undefined });
    await tryReferralConversionForOrder(unwired, 'order-1', 'delivered');
    expect(unwired.prisma.order.findUnique).not.toHaveBeenCalled();

    const missing: any = makeDeps({
      prisma: { order: { findUnique: jest.fn().mockResolvedValue(null) } },
    });
    await tryReferralConversionForOrder(missing, 'order-x', 'delivered');
    expect(missing.referrals.convertForOrder).not.toHaveBeenCalled();

    const phoneless: any = makeDeps({
      prisma: {
        order: {
          findUnique: jest.fn().mockResolvedValue({
            guestPhone: null,
            customerPhone: null,
            total: '10.00',
            customer: null,
          }),
        },
      },
    });
    await tryReferralConversionForOrder(phoneless, 'order-2', 'placed');
    expect(phoneless.referrals.convertForOrder).not.toHaveBeenCalled();
  });

  it('never throws: conversion failure is logged and swallowed', async () => {
    const deps: any = makeDeps({
      referrals: {
        convertForOrder: jest.fn().mockRejectedValue(new Error('db down')),
      },
    });
    await expect(
      tryReferralConversionForOrder(deps, 'order-1', 'delivered'),
    ).resolves.toBeUndefined();
    expect(deps.logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('order-1'),
    );
  });

  it('never throws: order lookup failure is logged and swallowed', async () => {
    const deps: any = makeDeps({
      prisma: {
        order: {
          findUnique: jest.fn().mockRejectedValue(new Error('db down')),
        },
      },
    });
    await expect(
      tryReferralConversionForOrder(deps, 'order-1', 'placed'),
    ).resolves.toBeUndefined();
    expect(deps.logger.warn).toHaveBeenCalled();
    expect(deps.referrals.convertForOrder).not.toHaveBeenCalled();
  });

  it('double invocation delegates twice — idempotency lives in convertLead', async () => {
    // The hook deliberately does not dedupe in memory (bulk + single paths
    // run in different requests/processes). Double-issue prevention is the
    // atomic pending->converted claim in ReferralsService.convertLead,
    // pinned by the convertForOrder double-call test in
    // referrals.service.spec.ts.
    const deps: any = makeDeps();
    await tryReferralConversionForOrder(deps, 'order-1', 'delivered');
    await tryReferralConversionForOrder(deps, 'order-1', 'delivered');
    expect(deps.referrals.convertForOrder).toHaveBeenCalledTimes(2);
  });
});
