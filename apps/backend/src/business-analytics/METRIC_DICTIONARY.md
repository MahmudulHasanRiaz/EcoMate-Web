# Metric Dictionary — Business Analytics (P1, review checkpoint D9)

Canonical metric definitions for the EcoMate Web BI & Analytics system.
Enforced in code by `metric-contract.ts` (status sets, Delivered gate,
return/refund crossover, cost states, movement thresholds, shipping-refund
inference, TBC bridge), `analytics-range.util.ts` (Dhaka ranges) and
`analytics-coverage.util.ts` (ladderState). Locked by pure-rule jest tests in
`__tests__/`. Full plan: §2 Canonical Metric Dictionary.

## 1. Time basis

Dhaka calendar day, inclusive: `startDate` → 00:00:00.000, `endDate` →
23:59:59.999 via `dhakaDayRange` (all math through
`common/utils/dhaka-time.ts`, never hand-rolled). Comparison = immediately
preceding window of identical length (`prevEnd = start − 1ms`,
`prevStart = prevEnd − (end − start)`). `periodDays` is inclusive and always
returned. Auto-granularity: ≤2d hour, ≤62d day, ≤185d week, else month
(bounds exported as `GRANULARITY_HOUR_MAX/_DAY_MAX/_WEEK_MAX`).

Date-input policy (single rule): row/event dates accept `Date | string |
null` — unparseable strings and Invalid Dates coerce to null (undated, never
an Invalid Date); range/period bounds accept `Date` only.

## 2. Revenue recognition — Delivered only (D4)

Recognised cohort = orders with a `Delivered` transition in range. Revenue
event date = the latest `Delivered` transition timestamp from
`Order.timeline` (latest-wins; ties break toward the later entry; unparseable
timestamps ignored — `findDeliveredTransition`); fallback
`Dispatch.deliveredAt` (`'dispatch'`); neither → not recognised, counted in
`recognition.undatedDeliveries` — never guessed. `createdAt` is never a
revenue date (not even accepted as input). Everything before `Delivered` is never Sales/Net Revenue.

Lifecycle groups: Pending / Payment Pending / Payment Verifying / Hold =
pre-fulfilment (never recognised); Confirmed / Packed / Packing Hold /
Shipping = in-fulfilment (never recognised); Delivered = recognised event;
Partial = recognised on KEPT items only when a dated `Partial` timeline
transition exists; status without a dated transition stays unrecognised and
is counted in W5 (no partial value invented). Kept qty = order line qty −
received-returned qty (courier-reported undelivered quantities are not
carried in Dispatch, so they are not derivable). Return Pending
= unrecognised unless a prior `Delivered` exists; Returned / Damaged =
recognised-then-reversed only with a prior `Delivered`; Cancelled = never
recognised. `isFinal`: Delivered, Returned, Damaged, Cancelled.

Lenses (side by side, never mixed): L1 Booked (`Σ Order.total` by
`createdAt`, intake only) · L2 Recognised (Delivered cohort, P&L basis) ·
L3 Cash Collected (`Σ Payment.amount` PAID). Gross Sales = `Σ price × qty`
(product revenue only); `Order.shippingCharge` is never inside Gross Sales.

Return before delivery (F9): nothing recognised ⇒ no reversal; pipeline +
Fulfillment Economics only. Delivered then returned: recognised at
`Delivered`, reversed at the return event date; cross-period reversals land
in the later period, earlier periods are never rewritten.

## 3. Returns & refunds (D7 crossover)

Return Event = delivery-recognised order with a transition to
Returned/Damaged in range, dated by that transition. Returned Value =
`Σ lineNet` of all the order's items at the return event.

Item-level partial returns: every `Return` row that reached RECEIVED or later
(`RECEIVED | RESTOCKED | CLOSED`) deducts `Σ(qty × OrderItem.price)` matched
to the original order line, dated at `Return.receivedAt` (first receipt,
backfilled from `stockReconciledAt`). COGS mirrors `costSnapshot × qty`.
Order totals/items are NEVER mutated (D1); the deduction is computed at read
time. A created-but-not-received return deducts nothing. Undated receipts are
counted (`returnReceivedUndatedEvents`) and consume line quantity but never
invent a period. Quantity is capped at the ordered line quantity. Full-order
reversal (timeline Returned/Damaged with a prior Delivered) takes the whole
order and SKIPS item-level deductions (R12). Return Rate is
order-level only (`returnEvents / recognisedOrders`); product/variant return
figures are labelled "order-level incidence" — no fractional attribution.

| Refund case | Treatment |
|---|---|
| Delivered, not returned (incl. refund without return) | Revenue reversal, dated `processedAt ?? createdAt` |
| Delivered and returned | Informational only (reversal already taken) |
| Never delivered | Not a reversal; lives in Fulfillment Economics |

R12: no order contributes to both `Returns` and `Refunds (reversal)`.

## 4. Discount allocation (single definition)

`lineGross = price × qty`; `allocatedDiscount = order.discount × (lineGross /
Σ lineGross)` clamped to `lineGross`; `lineNet = lineGross −
allocatedDiscount`. Zero gross ⇒ zero allocation (never NaN).
Rounding: shares round to 2dp with largest-remainder, so Σ allocated ==
`min(discount, Σ gross)` to the cent; negative/non-finite grosses count as 0.

## 5. Cost states — actual | estimated | unavailable | not_applicable

COGS line state (`cogsLineState({ costSnapshot, costType })`):
`costType: 'actual' | 'estimated' | null` — `actual` (FIFO snapshot) /
`estimated` / `unavailable` (snapshot NULL — never back-filled from current
`standardCost`; unavailable units counted, never summed as zero).
Fulfillment line state
(`fulfillmentCostState({ shippingCost, shippingCostSource })`):
`shippingCostSource: 'manual' | 'courier_default' | null` — `manual` →
actual, `courier_default` → estimated, NULL → unavailable. Payment Fee:
present (PAID row) → actual, NULL → unavailable.
Marketing: every row has `spendDate` → actual; any row NULL →
`unavailable` (D10). Operating Expenses: always actual. Other Costs: no
source → `not_applicable` (renders "—", never downgrades the ladder).

`ladderState` = weakest among contributing lines (unavailable < estimated <
actual); `not_applicable` never downgrades. Net Profit is presented as exact
only when `ladderState = 'actual'`.

## 6. Marketing cost — spend date only (D5, D10)

P&L Marketing Cost = `Σ MarketingConsumption.calculatedCost` dated by
`spendDate`. NULL-`spendDate` rows contribute 0 to every period, are
quantified (`undatedRows` / `undatedAmount`) and listed in a fix-list.
Invalid `spendDate` strings count as undated (counted, contribute 0); an
inverted period (`periodStart > periodEnd`) throws. `allocatedAt` is never a
financial event date, not even as a fallback — only a labelled
`estimatedReference`, excluded from every total. R17:
`Σ all == Σ dated + Σ undated` (date-independent).

## 7. Profit ladder (§2.5) + single-count bridge (D12)

Gross Sales − Discounts − Returns − Refunds(reversal) = Net Sales (weakest
state of the four) − COGS = Gross Profit − Fulfillment Cost − Payment
Gateway Cost − Marketing Cost = Contribution Profit − Operating Expenses =
Operating Profit − Other Costs (n/a) = Net Profit. Operating Profit and Net
Profit are numerically equal — `computeOperatingProfit` locks the claim
(test asserts it equals `computeNetProfit` for identical inputs) and the UI
states this. Margins: Net Sales ≤ 0
or missing ⇒ null ⇒ "N/A" (never 0%, never Infinity).

Bridge: `Total Business Contribution = Contribution Profit + Delivery Charge
Retained` (= `NS + DCR − COGS − CC − PF − MK`). `CP + Fulfillment Margin` is
forbidden (double-counts courier cost). `Net Profit = TBC − OE`.
Fulfillment Margin (`DCR − CC`) is a delivery-axis diagnostic only, never a
bridge operand. Component-once ledger: each amount appears exactly once;
courier cost lives in the ladder Fulfillment line only; DCR lives in the
bridge only; the ledger sums to Net Profit.

## 8. Fulfillment / Courier Economics (D8, D11)

Per-order (BDT): `amountCollected` (online: `Σ PAID Payment.amount` →
actual; COD → unavailable, never inferred from `Order.total` or any order
field) · `amountRefunded` (`Σ completed Refund.amount` → actual) ·
`amountRetained` (derived, unavailable wherever collected is) ·
`deliveryChargeRetained` (online: shipping charge adjusted by inference →
actual; COD: `deliveryChargeRetained` from a finalized
`ActualCodSettlement`, else unavailable) · `courierCost` (`shippingCost` +
source states — available for COD and online, deducted once in the ladder) ·
`fulfillmentMargin` (`DCR − CC`; unavailable while any COD order in the
cohort lacks settlement data).

Shipping-refund inference (online only, labelled): refund ≥ shipping charge
⇒ retained 0 (`covered`); refund < charge ⇒ retained full (`below`); no
refund ⇒ retained full (`none`). Never applied to COD.

Finalized courier settlement is the authoritative source for COD collection,
consumed through the `SettlementSource` adapter seam.
`AnalyticsPnlService` loads settlement for the recognised COD cohort once
(`buildSettlementSource`) and maps `getCodCollection` per order — never a
per-order query. No settlement row ⇒ unavailable, never inferred (R18). R11:
no settlement amount appears in any revenue bucket.

## 9. Products, customers, inventory, expenses

Product P&L stops at Contribution Profit (company OPEX never apportioned):
direct (sales/discounts/returns/COGS) · attributed (marketing via
`ProductMarketingCost`) · allocated (fulfillment/fees by lineNet share), with
`basis` on every metric. Parent = Σ variants; combos expand to components.
CLR is observed cumulative revenue ("LTV" never appears). Inventory value
reconstructs from `CostingLot` history; movement classes are the default
30/90-day policy (Fast DOI ≤ 30, Slow DOI > 90, Dead = 0 sold + stock on
hand), labelled as policy. `computeDOI({ unitsSold, closingStock,
periodDays = 30 })` is the single DOI definition (throws on negative or
non-finite inputs; zero sales ⇒ +Infinity); `classifyMovement` defaults its
`doi` through it. Expense kinds default `unclassified`, never
inferred. "Store" is not a dimension.

Compensation expenses are system-posted: payroll finalisation (draft → paid
or reviewed → approved) posts one salary expense (gross earnings EXCLUDING
`Commission` payslip lines), and commission accrual (v1 rule earning, v2
ledger credit) posts one commission expense. Provenance
`Expense.sourceType/sourceId` is unique, so retries add nothing. Reversals
post a separate negative row; originals are never edited. Manual
salary/commission expenses that share a month with an auto-posted one are
surfaced by W12, never silently merged.

## 10. Reconciliation & warnings

R1–R18 + W1–W12 per plan §4.3. P1 locks the pure predicates behind R12
(double-reversal), R14 (bridge identity), R15 (forbidden-formula guard),
R16 (component-once), R17 (marketing strictness), R18 (COD honesty).
W12 = manual compensation expense in a month that also has an auto-posted
salary/commission expense (possible double entry).

## 12. Order due (single derivation)

`due = total − Σ(PAID customer payments) − applied credit − received return
value`, floored at 0; cancelled orders have due 0. `courier_settlement`
gateway rows are settlement bookkeeping, not customer money, and are
excluded everywhere (`common/finance/order-due.ts`). Received return value is
the same item-level, all-time calculation as §3
(`receivedReturnValue`), so a received partial return lowers the payment
card's Due and the COD-mismatch expected collectable identically. Courier
booking collectables are computed at dispatch time (before delivery), when
no received return can exist, and intentionally keep their stored
`paymentStatus` fallback.

## 11. P2 data layer — registry, cost capture, deferred checks

**Check registry** (`analytics-reconciliation.service.ts` `CHECK_REGISTRY` /
`evaluateChecks`): R3, R4, R5, R6, R9, R10, R11, R12, R14, R15, R16, R17, R18
run live; R1, R2, R7, R8, R13 return `warn` with explicit reasons (never a
silent pass). **Extension rule for P4/P6/P7/P8/P9:** push a `CheckDef` onto
`CHECK_REGISTRY` (or move an id out of `DEFERRED_CHECKS`) — the runner,
summary counts and response shape do not change.

**R5 independence:** `paidPaymentsTotal` comes from its own
`payment.aggregate` (Σ PAID by `createdAt`, same scope as the L3 query) —
never the lens value fed back to itself. A lens/DB drift fails R5.

**Deferred checks (explicit):**
- R1/R2 → P4 product P&L service (Σ product Net Sales; Σ variant == parent).
- R7/R8 → P7 attribution views (spend-date P&L vs allocation basis;
  `ProductMarketingCost` identity by campaign, date-independent).
- R13 → deferred: `accounting.profitAndLoss` is keyed by financial `periodId`
  with no Dhaka-range mapping, and the F1 delta (orders never post journals)
  is expected by construction. Reported with cause once mapped (P10).

**Cost-capture fields (migration `20260921000000_analytics_cost_capture`):**
- `Order.shippingCost` (Decimal 10,2, NULL = not recorded) +
  `shippingCostSource` (`'manual'` → actual, `'courier_default'` →
  estimated). Staff-entered costs default to `'manual'`; update path writes a
  private `fulfillment-cost` timeline entry. Dispatch `create` accepts an
  optional staff cost (fills missing / overrides `courier_default`; existing
  `manual` always wins). Courier auto-fill from a per-courier default is
  deferred — no rate source exists anywhere in the system.
- `Payment.feeAmount` (Decimal 10,2, NULL = not recorded) per payment row:
  order-level verify attaches to the single PENDING row (several/none ⇒ 400
  pointing at per-row `PUT /payments/:id/verify`); per-row verify writes the
  row directly. P&L sums fees over `status='PAID'` rows only (F3-safe).
- `ExpenseCategory.expenseKind` (`fixed | variable | unclassified`, default
  `unclassified`, staff-classified in the category form — never inferred).
  The expenses summary groups by kind; W8 scans names/slugs for ad keywords.

**Financial RBAC:** class `@RequiresFeature('admin_analytics')` +
`@Roles('superadmin','admin','manager')` + `@Permissions('view_analytics')`;
financial handlers (`pnl`, `expenses`, `fulfillment`, `reconciliation`)
re-declare the FULL grant `@Permissions('view_analytics',
'view_financial_summary')` because `PermissionsGuard.getAllAndOverride`
replaces class metadata. General handler (`lenses`) declares
`view_analytics` explicitly.

**Freshness:** analytics reads go through `CacheService` (60s live / 15min
closed, keyed on the filter signature); order / payment / refund / expense /
expense-category / marketing-consumption / dispatch mutations call
`invalidateByPrefix('analytics:')` via an `@Optional` cache (resilient,
no-op in unit tests).

**Dashboard boundary (§3.5, P2; revenue predicate unified Phase 5):**
every dashboard/legacy cash-revenue read uses the shared `revenueWhere`
(PAID + live SALE order — trashed/non-SALE payments excluded);
the operational KPI tile is relabelled **"Cash collected"** with tooltip
"payments received; Analytics reports accrual Net Sales recognised on
delivery" — the figure is Σ PAID payments, so the label is now truthful.

**Legacy delegation (§3.1, P10a decision — DEFERRED with reason):**
`apps/backend/src/analytics/analytics.service.ts` `getSalesKpi` /
`getRevenueTrend` do NOT delegate to the canonical services yet, and
`getMarketingKpi` / `getTrafficSources` stay with the GA4 owners untouched.
Delegation is not zero-risk, so §6 backward compatibility wins:
- **Semantic mismatch.** Legacy is cash/intake basis: `totalRevenue` = Σ PAID
  payments by `createdAt`, `totalOrders` = all non-trashed orders by
  `createdAt`, `totalRefunds` = ALL completed refunds by `createdAt`
  (including never-delivered orders). Canonical is Delivered-recognition
  accrual — delegating changes the legacy numbers and breaks the preserved
  `/analytics` contract.
- **No canonical counterpart for the legacy refund scope.** Legacy
  `totalRefunds`/`refundRate` cover every completed refund by `createdAt`;
  canonical splits refunds into reversal (processedAt) + informational +
  settlement leakage. Rebuilding the legacy figure from those parts is a NEW
  formula — duplication, not removal.
- **Partial delegation is worse.** Cash (`L3`) and the booked count could map,
  but refunds would stay on the old path — coupling without removing the
  duplicate, while risking cache-key/shape drift for live consumers.
A future phase may delegate once a legacy-contract parity test (exact legacy
figures from canonical lenses) exists and stays green. Until then the honest
position: two coexisting bases, canonical `L3 cash` + `booked` lenses describe
the same cash/intake basis side-by-side, and R3 guards canonical drift.
