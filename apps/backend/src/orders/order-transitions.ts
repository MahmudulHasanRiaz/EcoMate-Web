/**
 * The single source of truth for order-status transitions.
 *
 * Consumed by:
 *  - OrdersService (runtime transition gate + staff order payloads, so the
 *    admin never offers a transition the gate would reject — or hides one
 *    it would allow — because a tenant DB row drifted)
 *  - prisma/seed.ts (creates the OrderStatus.nextStatuses rows on a fresh DB
 *    ONLY — an existing installation's configured transitions are never
 *    overwritten by a reseed)
 *
 * 'Partial' is automation-stopped AND resolution-stopped: the ONLY legitimate
 * Partial → Delivered path is the RTN return-order creation workflow
 * (RtnService.createFromPartialOrder), which performs it transactionally.
 * Staff can no longer close a Partial order as Delivered in the generic
 * status UI — it must be resolved into a Return Order first.
 * (Migration 20260930010000_rtn_return_orders removes 'Delivered' from
 * OrderStatus."Partial".nextStatuses for existing installs.)
 */
export const ORDER_TRANSITIONS: Record<string, string[]> = {
  Pending: ['Payment Pending', 'Hold', 'Recall', 'No Response', 'Confirmed', 'Cancelled'],
  'Payment Pending': ['Payment Verifying', 'Hold', 'Recall', 'No Response', 'Confirmed', 'Cancelled'],
  'Payment Verifying': ['Confirmed', 'Hold', 'Recall', 'No Response', 'Cancelled'],
  // Recall / No Response are the call-center PRE-CONFIRMATION pair (called
  // once → retried → still nothing): free movement inside the pre-confirmation
  // group, then the normal Confirmed/Cancelled exits. Once an order is
  // Confirmed the main journey owns it — no transition back into these.
  Recall: ['Pending', 'Payment Pending', 'Payment Verifying', 'Hold', 'No Response', 'Confirmed', 'Cancelled'],
  'No Response': ['Pending', 'Payment Pending', 'Payment Verifying', 'Hold', 'Recall', 'Confirmed', 'Cancelled'],
  Hold: ['Pending', 'Recall', 'No Response', 'Confirmed', 'Cancelled'],
  Confirmed: ['Hold', 'Packed', 'Packing Hold', 'Cancelled'],
  Packed: ['Shipping', 'Packing Hold'],
  'Packing Hold': ['Packed', 'Cancelled'],
  // A DISPATCHED order can be cancelled (owner directive, 2026-10-21): the
  // dispatch is cancelled WITH THE COURIER first, then the order. The runtime
  // gate refuses it when the parcel was already picked up / handed over (or
  // when the courier has no cancel API) — this map only says the move EXISTS
  // for staff, so the admin's status dialog can offer it and explain why.
  Shipping: ['Delivered', 'Partial', 'Return Pending', 'Cancelled'],
  Delivered: ['Return Pending'],
  Partial: ['Return Pending'],
  'Return Pending': ['Returned', 'Damaged'],
  Returned: ['Damaged'],
  Cancelled: ['Hold', 'Confirmed'],
  Damaged: [],
};

export interface OrderStatusTransitionRow {
  id: string;
  name: string;
  nextStatuses?: unknown;
}

/**
 * The transition ids a staff client may offer for one status.
 *
 * Canonical statuses derive from ORDER_TRANSITIONS — the same map the
 * runtime gate enforces — so a stale or hand-edited DB `nextStatuses` row
 * can neither hide Packing Hold → Cancelled nor offer Packed → Cancelled.
 * Unknown/custom statuses keep their configured DB transitions (filtered to
 * statuses that still exist), preserving tenant-defined lifecycles.
 */
export function allowedNextStatusIdsForStatus(
  status: OrderStatusTransitionRow | null | undefined,
  statuses: OrderStatusTransitionRow[],
): string[] {
  if (!status?.name) return [];
  const rows = Array.isArray(statuses) ? statuses : [];
  const canonicalTargets = ORDER_TRANSITIONS[status.name];
  if (canonicalTargets) {
    const idByName = new Map(rows.map((row) => [row.name, row.id]));
    return canonicalTargets
      .map((name) => idByName.get(name))
      .filter((id): id is string => typeof id === 'string');
  }
  const knownIds = new Set(rows.map((row) => row.id));
  const configured = Array.isArray(status.nextStatuses)
    ? status.nextStatuses
    : [];
  return configured.filter(
    (id): id is string => typeof id === 'string' && knownIds.has(id),
  );
}

export function withCanonicalNextStatuses<T extends OrderStatusTransitionRow>(
  status: T,
  statuses: OrderStatusTransitionRow[],
): T {
  return {
    ...status,
    nextStatuses: allowedNextStatusIdsForStatus(status, statuses),
  };
}

/**
 * Statuses in which an order's LINE ITEMS may no longer be added, changed or
 * removed.
 *
 * Item edits re-reserve stock. Once physical units have left the warehouse
 * (Shipping) or the lifecycle has been financially closed (Delivered,
 * Returned, …) re-reserving produces an inventory figure that never existed,
 * so the endpoints refuse item changes outright. Non-item edits — notes,
 * shipping, payment, customer details — remain available in every status.
 *
 * 'Cancelled' is deliberately absent: cancelling RELEASES the reservation, and
 * the `Cancelled → Hold | Confirmed` transition re-establishes it through the
 * normal status path. A cancelled order that staff revive can therefore be
 * edited like any other.
 */
export const ITEM_EDIT_BLOCKED_STATUSES: ReadonlySet<string> = new Set([
  'Shipping',
  'Delivered',
  'Partial',
  'Return Pending',
  'Returned',
  'Damaged',
]);

/**
 * Statuses where item edits remain possible but the goods have already been
 * picked or are being packed. The API allows the write; the admin surfaces a
 * confirmation banner so a mid-pack correction is never silent.
 */
export const ITEM_EDIT_WARNING_STATUSES: ReadonlySet<string> = new Set([
  'Packed',
  'Packing Hold',
]);

/**
 * Customization edits lock EARLIER than general item edits (owner Q19,
 * 2026-10-23): a line's customization may change only until the order is
 * PACKED — once packing starts, the physical customization work (engraving,
 * gift wrapping) is already being done to spec. So the customization lock
 * set is the item-edit blocked set PLUS the packing statuses and
 * 'Cancelled' (a cancelled order's lines are history). Quantity-only
 * edits and untouched round-trips of the same snapshot are NOT
 * customization changes and keep the general item-edit rules.
 */
export const CUSTOMIZATION_EDIT_LOCKED_STATUSES: ReadonlySet<string> =
  new Set([
    ...ITEM_EDIT_BLOCKED_STATUSES,
    ...ITEM_EDIT_WARNING_STATUSES,
    'Cancelled',
  ]);
