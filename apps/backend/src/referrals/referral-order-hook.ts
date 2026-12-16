import type { Logger } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service';
import type {
  ReferralsService,
  ReferralRewardTrigger,
} from './referrals.service';

/**
 * Referral auto-issuance order hook (Phase 2, parity with multi-tenant).
 *
 * Called AFTER the order mutation's transaction commits — from order
 * creation ('placed') and from every Delivered transition path in
 * OrdersService (updateStatus, bulkStatusChange, transitionOrderStatus) —
 * exactly like the commission/journal post-commit hooks beside it.
 *
 * Safety contract:
 * - Resilient: every failure is logged and swallowed. A referral problem
 *   must never break ordering or a status change that already committed.
 * - Idempotent: ReferralsService.convertLead claims the lead with an
 *   atomic pending -> converted updateMany before minting, so a double
 *   transition, a bulk+single overlap, or a retry can never double-issue.
 * - Gated inside convertForOrder: licence flag `storefront_referral`,
 *   program enabled, configured rewardTrigger matching `event`, active
 *   code, minimum order. Unlicensed/disabled shops pay one cheap settings
 *   read per qualifying event and mint nothing (grandfather-safe).
 * - Unwired (unit tests building OrdersService without ReferralsService):
 *   `referrals` is undefined and this is a no-op. Production wires it via
 *   OrdersModule importing ReferralsModule (acyclic: ReferralsModule
 *   imports nothing from orders).
 */
export async function tryReferralConversionForOrder(
  deps: {
    prisma: Pick<PrismaService, 'order'>;
    referrals?: Pick<ReferralsService, 'convertForOrder'> | null;
    logger?: Pick<Logger, 'warn'>;
  },
  orderId: string,
  event: ReferralRewardTrigger,
): Promise<void> {
  if (!deps.referrals) return;
  try {
    const order = await deps.prisma.order.findUnique({
      where: { id: orderId },
      select: {
        guestPhone: true,
        customerPhone: true,
        total: true,
        customer: { select: { phone: true } },
      },
    });
    // Same phone precedence as multi-tenant: the phone the friend ordered
    // with (guest / order-time snapshot) before the profile phone.
    const phone =
      order?.guestPhone || order?.customerPhone || order?.customer?.phone;
    if (!order || !phone) return;
    await deps.referrals.convertForOrder(
      phone,
      orderId,
      Math.round(Number(order.total) * 100),
      event,
    );
  } catch (err) {
    deps.logger?.warn(
      `Referral auto-issuance hook failed for order ${orderId} (${event}): ${err}`,
    );
  }
}
