import { ReferralsService, phoneVariants, poishaToBdt } from '../referrals.service';

function makePrisma(overrides: Record<string, unknown> = {}) {
  const prisma: Record<string, any> = {
    systemSetting: {
      findUnique: jest.fn().mockResolvedValue({
        value: JSON.stringify({
          enabled: true,
          rewardAmountPoisha: 10000,
          friendRewardAmountPoisha: 5000,
          minOrderPoisha: 50000,
          rewardTrigger: 'delivered',
        }),
      }),
      upsert: jest.fn().mockResolvedValue({}),
    },
    referral: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    referralLead: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'lead-1', status: 'pending' }),
      update: jest.fn().mockResolvedValue({ id: 'lead-1', status: 'converted' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    customerProfile: { findFirst: jest.fn().mockResolvedValue(null) },
    coupon: {
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({}),
    },
    referralReward: { create: jest.fn().mockResolvedValue({}) },
    $transaction: jest.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
    ...overrides,
  };
  return prisma;
}

describe('poishaToBdt', () => {
  it('converts integer poisha exactly', () => {
    expect(poishaToBdt(0)).toBe('0.00');
    expect(poishaToBdt(1)).toBe('0.01');
    expect(poishaToBdt(10000)).toBe('100.00');
    expect(poishaToBdt(12345)).toBe('123.45');
  });
});

describe('phoneVariants', () => {
  it('returns every stored form of a BD number', () => {
    expect(phoneVariants('01712345678')).toEqual([
      '+8801712345678',
      '8801712345678',
      '01712345678',
    ]);
    expect(phoneVariants(null)).toEqual([]);
  });
});

describe('ReferralsService.claimReferral', () => {
  it('rejects self-referral by phone in any stored form', async () => {
    const prisma = makePrisma();
    prisma.referral.findUnique.mockResolvedValue({
      id: 'r1',
      isActive: true,
      referrer: { phoneNumber: '01712345678' },
    });
    const svc = new ReferralsService(prisma as never);
    await expect(
      svc.claimReferral({ code: 'ABCD2345', phone: '+8801712345678' }),
    ).rejects.toThrow('own referral code');
  });

  it('rejects a phone that already ordered (existing customer)', async () => {
    const prisma = makePrisma();
    prisma.referral.findUnique.mockResolvedValue({
      id: 'r1',
      isActive: true,
      referrer: { phoneNumber: '01812345678' },
    });
    prisma.customerProfile.findFirst.mockResolvedValue({
      id: 'c1',
      _count: { orders: 2 },
    });
    const svc = new ReferralsService(prisma as never);
    await expect(
      svc.claimReferral({ code: 'ABCD2345', phone: '01712345678' }),
    ).rejects.toThrow('already a customer');
  });

  it('rejects a second attribution for the same phone', async () => {
    const prisma = makePrisma();
    prisma.referral.findUnique.mockResolvedValue({
      id: 'r1',
      isActive: true,
      referrer: { phoneNumber: '01812345678' },
    });
    prisma.referralLead.findFirst.mockResolvedValue({ id: 'lead-old' });
    const svc = new ReferralsService(prisma as never);
    await expect(
      svc.claimReferral({ code: 'ABCD2345', phone: '01712345678' }),
    ).rejects.toThrow('already used a referral code');
  });

  it('stores the normalized phone on a valid claim', async () => {
    const prisma = makePrisma();
    prisma.referral.findUnique.mockResolvedValue({
      id: 'r1',
      isActive: true,
      referrer: { phoneNumber: '01812345678' },
    });
    const svc = new ReferralsService(prisma as never);
    const lead = await svc.claimReferral({
      code: 'abcd2345',
      phone: '01712345678',
      name: ' Friend ',
    });
    expect(lead).toEqual({ id: 'lead-1', status: 'pending' });
    expect(prisma.referralLead.create).toHaveBeenCalledWith({
      data: { referralId: 'r1', phone: '+8801712345678', name: 'Friend' },
    });
  });
});

describe('ReferralsService.convertLead', () => {
  it('mints single-use coupons for referrer and friend', async () => {
    const prisma = makePrisma();
    prisma.referralLead.findUnique.mockResolvedValue({
      id: 'lead-1',
      referralId: 'r1',
      status: 'pending',
      orderId: null,
    });
    prisma.referral.findUnique.mockResolvedValue({ totalReward: '0.00' });
    const svc = new ReferralsService(prisma as never);
    const result = await svc.convertLead('lead-1', 'order-1', 60000);
    expect(result.converted).toBe(true);
    expect(prisma.coupon.create).toHaveBeenCalledTimes(2);
    expect(prisma.coupon.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        type: 'flat',
        value: '100.00',
        maxUses: 1,
        maxUsesPerCustomer: 1,
      }),
    });
    expect(prisma.referral.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { totalReferrals: { increment: 1 }, totalReward: '100.00' },
    });
  });

  it('does not convert below the minimum order', async () => {
    const prisma = makePrisma();
    const svc = new ReferralsService(prisma as never);
    const result = await svc.convertLead('lead-1', 'order-1', 10000);
    expect(result).toEqual({ converted: false, reason: 'below_min_order' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('is idempotent for an already-converted lead', async () => {
    const prisma = makePrisma();
    prisma.referralLead.findUnique.mockResolvedValue({
      id: 'lead-1',
      referralId: 'r1',
      status: 'converted',
      orderId: 'order-1',
    });
    const svc = new ReferralsService(prisma as never);
    const result = await svc.convertLead('lead-1');
    expect(result.converted).toBe(true);
    expect(prisma.coupon.create).not.toHaveBeenCalled();
  });
});

describe('ReferralsService settings', () => {
  it('defaults are reward-free when nothing is stored', async () => {
    const prisma = makePrisma();
    prisma.systemSetting.findUnique.mockResolvedValue(null);
    const svc = new ReferralsService(prisma as never);
    await expect(svc.getSettings()).resolves.toEqual({
      enabled: true,
      rewardAmountPoisha: 0,
      friendRewardAmountPoisha: 0,
      minOrderPoisha: 0,
      rewardTrigger: 'delivered',
    });
  });

  it('rejects amounts above the cap', async () => {
    const prisma = makePrisma();
    const svc = new ReferralsService(prisma as never);
    await expect(
      svc.updateSettings({ rewardAmountPoisha: 10_000_001 }),
    ).rejects.toThrow('between 0 and 10000000');
  });
});

describe('ReferralsService.convertForOrder (auto-issuance hook)', () => {
  // Stateful lead: findFirst only matches while pending, updateMany flips
  // pending -> converted exactly once (the atomic claim), findUnique reads
  // current state. This mirrors the DB contract the hook relies on.
  function makeStatefulPrisma() {
    const prisma = makePrisma();
    const lead: Record<string, unknown> = {
      id: 'lead-1',
      referralId: 'r1',
      status: 'pending',
      orderId: null,
      referral: { isActive: true },
    };
    prisma.referralLead.findFirst.mockImplementation(async () =>
      lead.status === 'pending' ? lead : null,
    );
    prisma.referralLead.findUnique.mockImplementation(async () => lead);
    prisma.referralLead.updateMany.mockImplementation(async () => {
      if (lead.status !== 'pending') return { count: 0 };
      lead.status = 'converted';
      lead.orderId = 'order-1';
      return { count: 1 };
    });
    prisma.referralLead.update.mockImplementation(async ({ data }: any) => ({
      ...lead,
      ...data,
    }));
    prisma.referral.findUnique.mockResolvedValue({ totalReward: '0.00' });
    return { prisma, lead };
  }

  it('converts a pending lead on the delivered trigger', async () => {
    const { prisma } = makeStatefulPrisma();
    const svc = new ReferralsService(prisma as never);
    const result: any = await svc.convertForOrder(
      '01712345678',
      'order-1',
      60000,
      'delivered',
    );
    expect(result.converted).toBe(true);
    expect(result.alreadyConverted).toBe(false);
    expect(prisma.coupon.create).toHaveBeenCalledTimes(2);
  });

  it('double transition / retry never double-issues', async () => {
    const { prisma } = makeStatefulPrisma();
    const svc = new ReferralsService(prisma as never);
    const first: any = await svc.convertForOrder(
      '01712345678',
      'order-1',
      60000,
      'delivered',
    );
    // Second call = bulk-then-single overlap, webhook replay, or retry.
    // The lead is no longer pending, so convertForOrder finds no lead and
    // mints nothing more.
    const second: any = await svc.convertForOrder(
      '01712345678',
      'order-1',
      60000,
      'delivered',
    );
    expect(first.converted).toBe(true);
    expect(second).toEqual({ converted: false, reason: 'no_lead' });
    expect(prisma.coupon.create).toHaveBeenCalledTimes(2);
    expect(prisma.referralReward.create).toHaveBeenCalledTimes(2);
    expect(prisma.referral.update).toHaveBeenCalledTimes(1);
  });

  it('is a quiet no-op when the licence flag is off', async () => {
    const { prisma } = makeStatefulPrisma();
    const flags = { canUse: jest.fn().mockReturnValue(false) };
    const svc = new ReferralsService(prisma as never, flags as never);
    await expect(
      svc.convertForOrder('01712345678', 'order-1', 60000, 'delivered'),
    ).resolves.toEqual({ converted: false, reason: 'feature_disabled' });
    expect(flags.canUse).toHaveBeenCalledWith('storefront_referral');
    expect(prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('respects the configured trigger (placed does not fire delivered shops)', async () => {
    const { prisma } = makeStatefulPrisma();
    const svc = new ReferralsService(prisma as never);
    await expect(
      svc.convertForOrder('01712345678', 'order-1', 60000, 'placed'),
    ).resolves.toEqual({ converted: false, reason: 'trigger_mismatch' });
    expect(prisma.coupon.create).not.toHaveBeenCalled();
  });

  it('is a quiet no-op when the program is disabled or no lead matches', async () => {
    const disabled = makePrisma({
      systemSetting: {
        findUnique: jest.fn().mockResolvedValue({
          value: JSON.stringify({ enabled: false, rewardTrigger: 'delivered' }),
        }),
        upsert: jest.fn(),
      },
    });
    await expect(
      new ReferralsService(disabled as never).convertForOrder(
        '01712345678',
        'order-1',
        60000,
        'delivered',
      ),
    ).resolves.toEqual({ converted: false, reason: 'program_disabled' });

    const { prisma } = makeStatefulPrisma();
    prisma.referralLead.findFirst.mockResolvedValue(null);
    await expect(
      new ReferralsService(prisma as never).convertForOrder(
        '01712345678',
        'order-1',
        60000,
        'delivered',
      ),
    ).resolves.toEqual({ converted: false, reason: 'no_lead' });
  });

  it('does not convert under an inactive code', async () => {
    const { prisma, lead } = makeStatefulPrisma();
    (lead.referral as { isActive: boolean }).isActive = false;
    const svc = new ReferralsService(prisma as never);
    await expect(
      svc.convertForOrder('01712345678', 'order-1', 60000, 'delivered'),
    ).resolves.toEqual({ converted: false, reason: 'code_inactive' });
    expect(prisma.coupon.create).not.toHaveBeenCalled();
  });
});
