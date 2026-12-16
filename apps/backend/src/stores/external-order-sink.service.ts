/**
 * External order sink (Phase 7 integrator) — the ONE place Shopify/Woo
 * orders become EcoMate orders.
 *
 * Idempotency: unique (externalStoreId, externalOrderId); webhook +
 * pull funnels share this sink, re-ingest updates instead of duplicating.
 * Status: moves only along ORDER_TRANSITIONS (canonical gate), walking
 * legal intermediate steps for a new order that arrives already
 * Confirmed/Shipping; a move with no legal path is held + issue raised,
 * never forced. Refund is PAYMENT-ONLY (Boss rule): paymentStatus may
 * move to REFUNDED/PARTIAL_REFUNDED, physical status never does —
 * Returned/Damaged/Partial are never overwritten by provider money state.
 * Attribution: channel=WEBSITE, channelEntity=<store domain/name>,
 * sourcePlatform=<kind slug>, salesChannelType=ONLINE (WS-E precedent).
 */
import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { normalizePhone } from '../common/utils/phone-utils';
import { dhakaDateParts } from '../common/utils/dhaka-time';
import { ORDER_TRANSITIONS } from '../orders/order-transitions';
import { resolveChannels } from '../orders/channels/channel-resolver';
import { StoreDataService } from './store-data.service';

export interface ExternalOrderInput {
  externalId: string;
  externalNumber: string | null;
  total: number;
  shippingTotal: number;
  discountTotal: number;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  customerNote: string | null;
  shippingAddress: Record<string, unknown>;
  billingAddress: Record<string, unknown>;
  items: { sku: string; name: string; quantity: number; price: number }[];
  /** Suggested canonical status (provider mapper), or null = no move. */
  targetStatus: string | null;
  paymentStatus: string | null;
  needsReview?: boolean;
  reason?: string;
  createdAt?: Date | null;
}

const PROTECTED = new Set(['Shipping', 'Delivered', 'Partial', 'Return Pending', 'Returned', 'Damaged']);

/**
 * Legal path current→target along ORDER_TRANSITIONS (BFS, max 4 hops),
 * or null. Provider sync never revives Cancelled, never overwrites a
 * protected physical status (except Shipping→Delivered), and a refund
 * target is never a status (callers pass paymentStatus only).
 */
export function statusPath(current: string, target: string | null): string[] | null {
  if (!target || target === current) return [];
  if (target === 'Returned' || target === 'Damaged' || target === 'Partial' || target === 'Return Pending') return null;
  if (current === 'Cancelled') return null;
  if (PROTECTED.has(current) && !(current === 'Shipping' && target === 'Delivered')) return null;
  const RANK: Record<string, number> = {
    Pending: 0, 'Payment Pending': 0, Recall: 0, 'No Response': 0,
    'Payment Verifying': 1, Hold: 1, Confirmed: 2, Packed: 3,
    'Packing Hold': 3, Shipping: 4, Delivered: 5, Cancelled: 5,
  };
  if ((RANK[target] ?? 0) < (RANK[current] ?? 0)) return null; // no regression
  const queue: string[][] = [[current]];
  const seen = new Set([current]);
  while (queue.length) {
    const path = queue.shift()!;
    if (path.length > 5) continue;
    for (const next of ORDER_TRANSITIONS[path[path.length - 1]] ?? []) {
      if (next === target) return [...path.slice(1), next];
      // Never route through terminal/protected states to reach a target.
      if (next === 'Cancelled' || PROTECTED.has(next)) continue;
      if (!seen.has(next)) { seen.add(next); queue.push([...path, next]); }
    }
  }
  return null;
}

@Injectable()
export class ExternalOrderSinkService {
  private readonly logger = new Logger(ExternalOrderSinkService.name);
  constructor(
    private readonly prisma: PrismaService,
    private readonly data: StoreDataService,
  ) {}
  private get db(): any { return this.prisma as any; }

  async ingest(
    store: { id: string; kind: string; name: string; domainNormalised?: string | null },
    input: ExternalOrderInput,
  ): Promise<{ created: boolean; orderId: string; displayId: string; statusName: string }> {
    const existing = await this.db.order.findFirst({
      where: { externalStoreId: store.id, externalOrderId: input.externalId },
      include: { status: true },
    });
    if (existing) return this.updateExisting(store, existing, input);
    try {
      return await this.create(store, input);
    } catch (err: any) {
      // Unique-pair race (webhook + pull at once): the other writer won.
      if (err?.code === 'P2002') {
        const winner = await this.db.order.findFirst({
          where: { externalStoreId: store.id, externalOrderId: input.externalId },
          include: { status: true },
        });
        if (winner) return this.updateExisting(store, winner, input);
      }
      throw err;
    }
  }

  private async statusIdByName(tx: any, name: string): Promise<string> {
    const row = await tx.orderStatus.findFirst({ where: { name } });
    if (!row) throw new Error(`Order status "${name}" is not configured; cannot ingest external order`);
    return row.id;
  }

  private async create(store: any, input: ExternalOrderInput) {
    const phone = input.customerPhone ? normalizePhone(input.customerPhone) : null;
    const slug = store.kind.toLowerCase();
    const resolved = resolveChannels({ salesChannel: 'WEBSITE', source: 'ECOMMERCE' });
    const subtotal = input.items.reduce((s, i) => s + i.price * i.quantity, 0);
    const result = await this.prisma.$transaction(async (tx: any) => {
      // Customer find-or-create by normalized BD phone (import precedent).
      let customerId: string | null = null;
      if (phone) {
        const customer = await tx.customerProfile.upsert({
          where: { phone },
          create: { phone, name: input.customerName || 'Customer', email: input.customerEmail },
          update: {},
        });
        customerId = customer.id;
      }
      const { year, month, day } = dhakaDateParts();
      const dateStr = `${String(year).slice(2)}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
      const counter = await tx.orderCounter.upsert({
        where: { date_family: { date: dateStr, family: 'ORD' } },
        create: { date: dateStr, family: 'ORD', seq: 1 },
        update: { seq: { increment: 1 } },
      });
      const displayId = `ORD-${dateStr}-${String(counter.seq).padStart(4, '0')}`;
      const pendingId = await this.statusIdByName(tx, 'Pending');
      const timeline: any[] = [{
        status: 'Pending', timestamp: new Date().toISOString(),
        note: `Order received from ${store.name} (${input.externalNumber ?? input.externalId})`,
        type: 'external_store',
      }];
      const order = await tx.order.create({
        data: {
          displayId, customerId, statusId: pendingId,
          subtotal, shippingCharge: input.shippingTotal, discount: input.discountTotal,
          discountType: 'flat', total: input.total,
          shippingAddress: input.shippingAddress as any,
          billingAddress: input.billingAddress as any,
          customerNotes: input.customerNote,
          guestName: customerId ? null : input.customerName,
          guestPhone: phone ?? input.customerPhone,
          customerEmail: input.customerEmail,
          customerPhone: phone ?? input.customerPhone,
          customerFirstName: input.customerName?.split(' ')[0] ?? null,
          customerLastName: input.customerName?.split(' ').slice(1).join(' ') || null,
          paymentStatus: (input.paymentStatus ?? 'PAYMENT_PENDING') as any,
          viewToken: randomUUID(),
          source: 'ECOMMERCE' as any,
          sourcePlatform: slug, sourceType: 'EXTERNAL_STORE',
          sourceEntity: store.domainNormalised ?? store.name,
          channel: 'WEBSITE' as any,
          channelEntity: store.domainNormalised ?? store.name,
          salesChannelType: resolved.salesChannelType as any,
          marketingChannel: resolved.marketingChannel as any,
          analyticsBackfilledAt: new Date(),
          externalStoreId: store.id,
          externalOrderId: input.externalId,
          externalOrderNumber: input.externalNumber,
          idempotencyKey: `store:${store.id}:order:${input.externalId}`,
          timeline: timeline as any,
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        },
      });
      if (input.items.length) {
        const skus = input.items.map((i) => i.sku).filter(Boolean);
        const [variants, products] = await Promise.all([
          skus.length ? tx.productVariant.findMany({ where: { sku: { in: skus } }, select: { id: true, productId: true, sku: true } }) : [],
          skus.length ? tx.product.findMany({ where: { sku: { in: skus } }, select: { id: true, sku: true } }) : [],
        ]);
        const vBySku = new Map<string, any>(variants.map((v: any) => [v.sku.toLowerCase(), v]));
        const pBySku = new Map<string, any>(products.map((p: any) => [String(p.sku).toLowerCase(), p]));
        await tx.orderItem.createMany({
          data: input.items.map((item) => {
            const v = item.sku ? vBySku.get(item.sku.toLowerCase()) : undefined;
            const p = item.sku ? pBySku.get(item.sku.toLowerCase()) : undefined;
            return {
              orderId: order.id,
              productId: v?.productId ?? p?.id ?? null,
              variantId: v?.id ?? null,
              isManual: !(v || p),
              manualName: v || p ? null : item.name || item.sku || 'External item',
              quantity: Math.max(1, item.quantity),
              price: item.price,
            };
          }),
        });
      }
      return { order, timeline };
    });
    const moved = await this.applyStatus(store, result.order.id, 'Pending', input, result.timeline);
    if (input.needsReview) {
      await this.data.raiseIssue(store.id, 'order_needs_review', 'order', input.externalId,
        input.reason ?? 'External order needs review');
    }
    return { created: true, orderId: result.order.id, displayId: result.order.displayId, statusName: moved };
  }

  private async updateExisting(store: any, existing: any, input: ExternalOrderInput) {
    const current: string = existing.status?.name ?? 'Pending';
    // Payment-only updates always apply (refund never moves status).
    if (input.paymentStatus && input.paymentStatus !== existing.paymentStatus) {
      await this.db.order.update({
        where: { id: existing.id },
        data: { paymentStatus: input.paymentStatus },
      });
    }
    if (input.externalNumber && !existing.externalOrderNumber) {
      await this.db.order.update({
        where: { id: existing.id },
        data: { externalOrderNumber: input.externalNumber },
      });
    }
    const timeline = Array.isArray(existing.timeline) ? existing.timeline : [];
    const statusName = await this.applyStatus(store, existing.id, current, input, timeline);
    if (input.needsReview) {
      await this.data.raiseIssue(store.id, 'order_needs_review', 'order', input.externalId,
        input.reason ?? 'External order needs review');
    }
    return { created: false, orderId: existing.id, displayId: existing.displayId, statusName };
  }

  /** Walk legal transitions to target; hold + issue when no legal path. */
  private async applyStatus(store: any, orderId: string, current: string, input: ExternalOrderInput, timeline: any[]): Promise<string> {
    const path = statusPath(current, input.targetStatus);
    if (path === null) {
      await this.data.raiseIssue(store.id, 'status_move_held', 'order', input.externalId,
        `Provider suggested ${input.targetStatus} from ${current}; no legal transition — held for staff`);
      return current;
    }
    let name = current;
    for (const step of path) {
      const statusId = await this.statusIdByName(this.db, step);
      timeline = [...timeline, {
        status: step, timestamp: new Date().toISOString(),
        note: `Status from ${store.name}: ${input.reason ?? step}`, type: 'external_store',
      }];
      await this.db.order.update({ where: { id: orderId }, data: { statusId, timeline } });
      name = step;
    }
    return name;
  }
}
