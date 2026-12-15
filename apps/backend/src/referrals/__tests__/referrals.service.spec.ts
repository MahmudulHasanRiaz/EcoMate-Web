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
