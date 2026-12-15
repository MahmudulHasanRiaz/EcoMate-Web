import { NotFoundException } from '@nestjs/common';
import { PaymentStatus } from '@prisma/client';
import { PipraPayController } from '../piprapay.controller';

/**
 * Money-flow tests for PipraPay, mirroring bkash-pgw.controller.spec:
 * amount is server-derived, settle only on server-side verify, and
 * webhook/return replays are idempotent.
 */
describe('PipraPayController', () => {
  const order = {
    id: 'ord-1',
    total: 2050,
    viewToken: 'vt-1',
    customerId: 'cust-1',
    guestName: 'Guest',
    guestPhone: '01700000000',
    customerEmail: 'guest@example.com',
    customerFirstName: null,
    customerLastName: null,
    customerPhone: null,
    payments: [
      { amount: 500, status: PaymentStatus.PAID },
      { amount: 100, status: PaymentStatus.PENDING },
      { amount: 999, status: PaymentStatus.FAILED },
    ],
  };

  let tx: any;
  let prisma: any;
  let piprapay: any;
  let journal: any;
  let controller: PipraPayController;

  beforeEach(() => {
    tx = {
      $queryRawUnsafe: jest.fn(),
      order: {
        findUnique: jest.fn().mockResolvedValue(order),
        update: jest.fn(),
      },
      payment: {
        create: jest.fn().mockImplementation(({ data }: any) =>
          Promise.resolve({ id: 'pay-1', ...data }),
        ),
        findFirst: jest.fn(),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        aggregate: jest.fn().mockResolvedValue({ _sum: { amount: 2050 } }),
      },
    };
    prisma = {
      $transaction: jest.fn((cb: any) => cb(tx)),
      payment: { update: jest.fn().mockResolvedValue({}) },
      // no paymentGateway mock: assertGatewayUsableOnSurface passes
      // through (unseeded-gateway convention, same as bKash spec).
    };
    piprapay = {
      createPayment: jest.fn().mockResolvedValue({ ppId: 'pp-1', ppUrl: 'https://pay.example.com/pp-1' }),
      verifyPayment: jest.fn(),
    };
    journal = { tryPostOrderPayment: jest.fn().mockResolvedValue(undefined) };
    controller = new PipraPayController(piprapay, prisma, journal);
  });

  describe('create', () => {
    it('derives outstanding server-side and binds pp_id', async () => {
      const res = await controller.create({ orderId: 'ord-1', token: 'vt-1' } as any);
      // 2050 total - 500 PAID - 100 PENDING = 1450 (FAILED ignored)
      expect(tx.payment.create).toHaveBeenCalledWith({
        data: {
          orderId: 'ord-1',
          gatewayCode: 'piprapay',
          amount: 1450,
          status: PaymentStatus.PENDING,
        },
      });
      expect(piprapay.createPayment).toHaveBeenCalledWith(
        expect.objectContaining({
          amount: 1450,
          metadata: { payment_id: 'pay-1', order_id: 'ord-1' },
        }),
      );
      expect(prisma.payment.update).toHaveBeenCalledWith({
        where: { id: 'pay-1' },
        data: { providerPaymentId: 'pp-1' },
      });
      expect(res.redirectURL).toBe('https://pay.example.com/pp-1');
    });

    it('rejects wrong token / unknown order', async () => {
      await expect(
        controller.create({ orderId: 'ord-1', token: 'wrong' } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
      tx.order.findUnique.mockResolvedValue(null);
      await expect(
        controller.create({ orderId: 'nope', token: 'vt-1' } as any),
      ).rejects.toBeInstanceOf(NotFoundException);
    });

    it('marks reservation FAILED when provider create fails', async () => {
      piprapay.createPayment.mockRejectedValue(new Error('provider down'));
      await expect(
        controller.create({ orderId: 'ord-1', token: 'vt-1' } as any),
      ).rejects.toThrow('provider down');
      expect(prisma.payment.update).toHaveBeenCalledWith({
        where: { id: 'pay-1' },
        data: { status: PaymentStatus.FAILED },
      });
    });
  });

  describe('webhook settle', () => {
    const pending = { id: 'pay-1', orderId: 'ord-1', amount: 1450 };
    const verified = {
      status: 'completed',
      amount: '1450.00',
      currency: 'BDT',
      transaction_id: 'trx-1',
      metadata: { payment_id: 'pay-1', order_id: 'ord-1' },
    };

    it('flips PENDING->PAID once and posts journal', async () => {
      piprapay.verifyPayment.mockResolvedValue(verified);
      tx.payment.findFirst.mockResolvedValue(pending);
      tx.order.findUnique.mockResolvedValue({ total: 2050, viewToken: 'vt-1' });
      await expect(controller.webhook({ pp_id: 'pp-1' })).resolves.toEqual({ received: true });
      expect(tx.payment.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'pay-1', status: PaymentStatus.PENDING },
          data: expect.objectContaining({ status: PaymentStatus.PAID, transactionId: 'trx-1' }),
        }),
      );
      expect(tx.order.update).toHaveBeenCalledWith({
        where: { id: 'ord-1' },
        data: { paymentStatus: PaymentStatus.PAID },
      });
      expect(journal.tryPostOrderPayment).toHaveBeenCalledWith('pay-1');
    });

    it('duplicate webhook for already-PAID payment is a no-op', async () => {
      piprapay.verifyPayment.mockResolvedValue(verified);
      tx.payment.findFirst
        .mockResolvedValueOnce(null) // no PENDING
        .mockResolvedValueOnce({ orderId: 'ord-1' }); // already PAID
      await controller.webhook({ pp_id: 'pp-1' });
      expect(tx.payment.updateMany).not.toHaveBeenCalled();
      expect(journal.tryPostOrderPayment).not.toHaveBeenCalled();
    });

    it('amount mismatch never settles', async () => {
      piprapay.verifyPayment.mockResolvedValue({ ...verified, amount: '1.00' });
      tx.payment.findFirst.mockResolvedValue(pending);
      await controller.webhook({ pp_id: 'pp-1' });
      expect(tx.payment.updateMany).not.toHaveBeenCalled();
    });

    it('metadata payment_id mismatch never settles', async () => {
      piprapay.verifyPayment.mockResolvedValue({
        ...verified,
        metadata: { payment_id: 'pay-other' },
      });
      tx.payment.findFirst.mockResolvedValue(pending);
      await controller.webhook({ pp_id: 'pp-1' });
      expect(tx.payment.updateMany).not.toHaveBeenCalled();
    });

    it('non-completed status never settles', async () => {
      piprapay.verifyPayment.mockResolvedValue({ ...verified, status: 'pending' });
      await controller.webhook({ pp_id: 'pp-1' });
      expect(tx.payment.updateMany).not.toHaveBeenCalled();
    });

    it('unsigned/garbage webhook body is acknowledged, not trusted', async () => {
      await expect(controller.webhook({})).resolves.toEqual({ received: true });
      expect(piprapay.verifyPayment).not.toHaveBeenCalled();
    });
  });

  describe('return', () => {
    it('redirects to thank-you with token after verified settle', async () => {
      piprapay.verifyPayment.mockResolvedValue({
        status: 'completed',
        amount: '1450.00',
        currency: 'BDT',
        transaction_id: 'trx-1',
        metadata: { payment_id: 'pay-1' },
      });
      tx.payment.findFirst.mockResolvedValue({ id: 'pay-1', orderId: 'ord-1', amount: 1450 });
      tx.order.findUnique.mockResolvedValue({ total: 2050, viewToken: 'vt-1' });
      const res: any = { redirect: jest.fn() };
      await controller.returnFromProvider({ pp_id: 'pp-1' }, res);
      expect(res.redirect).toHaveBeenCalledWith(
        expect.stringContaining('/checkout/thank-you?orderId=ord-1&t=vt-1'),
      );
    });

    it('redirects pending when verify does not complete', async () => {
      piprapay.verifyPayment.mockResolvedValue({ status: 'pending' });
      const res: any = { redirect: jest.fn() };
      await controller.returnFromProvider({ pp_id: 'pp-1' }, res);
      expect(res.redirect).toHaveBeenCalledWith(
        expect.stringContaining('/checkout/thank-you?pending=true'),
      );
    });
  });
});
