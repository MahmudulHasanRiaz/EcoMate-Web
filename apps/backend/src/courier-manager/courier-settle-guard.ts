import { truncateGraphemes } from '../orders/order-recipient';

/**
 * Task 10 — settlement hardening shared guard (owner-locked).
 *
 * (1) approval_pending NEVER settles: anything ending `_approval_pending`
 * (+ `exceptional`) is the rider's word, not ours — never a DELIVERED
 * dispatch, never a Delivered advancement, never a settlement/expected/COD
 * effect. `partial_delivered_approval_pending` keeps its T5-locked PARTIAL
 * dispatch mapping (webhook), but it is still unsettled for money purposes
 * (no settlement booking, no COD-alert, expectedCod 0).
 *
 * (2) Truncation/strip: Steadfast doc limits — invoice 100, name 100,
 * phone 40, address 490, note 480 — applied per-courier where docs state,
 * else noted at the call site. `{ } ; < > $` → space before length check.
 *
 * (3) Sync comparisons tolerate server-cut text: normalize (trim + cut to
 * the field max + lowercase) before compare on consignment/invoice matching.
 */

/** Steadfast doc limits (owner decision §settlement extras). */
export const COURIER_FIELD_LIMITS = {
  invoice: 100,
  name: 100,
  phone: 40,
  address: 490,
  note: 480,
  // Steadfast rejects item_description > 255 chars (live 2026-12-21,
  // fixedplus) — it is NOT the 480 note limit. Applied as the safe cap
  // for every courier's item/product description too.
  itemDescription: 255,
} as const;

/**
 * Per-courier RECIPIENT ADDRESS caps (owner Q10, 2026-10-23: truncate at
 * send to each courier's documented max; the stored address never changes).
 * - steadfast 490: doc "stored to 490 characters" (errors at 500).
 * - pathao 220: doc recipient_address 10–220 characters.
 * - redx 490: the RedX doc states no address limit — the Steadfast cap is
 *   kept as the safe default (Task 10 precedent).
 * - carrybee 200: doc recipient_address 10–200 characters.
 */
export const COURIER_ADDRESS_LIMITS: Record<string, number> = {
  steadfast: 490,
  pathao: 220,
  redx: 490,
  carrybee: 200,
};

export function courierAddressLimit(courier: string): number {
  return (
    COURIER_ADDRESS_LIMITS[courier.toLowerCase()] ??
    COURIER_FIELD_LIMITS.address
  );
}

/** True for statuses that must NEVER settle (owner-locked). */
export function isUnsettledCourierStatus(status: string | null | undefined): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  if (!s) return false;
  if (s === 'exceptional') return true;
  return s.endsWith('_approval_pending');
}

/**
 * Strip `{ } ; < > $` → space, trim, then truncate to `max` graphemes
 * (never splits a combining mark / ZWJ sequence).
 */
export function sanitizeCourierText(value: string | null | undefined, max: number): string {
  const raw = String(value ?? '');
  const stripped = raw.replace(/[{}\;<>$]/g, ' ');
  const trimmed = stripped.trim();
  if (trimmed.length <= max) {
    // Fast path is only valid for BMP text; fall back to grapheme cut when
    // the naive length exceeds max OR the string is non-ASCII.
    if (/^[\x00-\x7F]*$/.test(trimmed)) return trimmed;
  }
  return truncateGraphemes(trimmed, max);
}

/**
 * Item description for a courier payload, capped at `max` (default the
 * Steadfast 255). Short lists pass through unchanged; long lists keep the
 * first items that fit and summarize the rest as "+N more" so the parcel
 * label still says what is inside; a single over-long name is cut with an
 * ellipsis. Sanitized like every other courier text field.
 */
export function summarizeItemDescription(
  names: string[],
  max: number = COURIER_FIELD_LIMITS.itemDescription,
): string {
  const clean = names
    .map((n) => sanitizeCourierText(n, max))
    .filter((n) => n.length > 0);
  if (clean.length === 0) return '';
  if (clean.length === 1 && names[0].trim().length > max) {
    return `${sanitizeCourierText(clean[0], max - 1)}…`;
  }
  const joined = clean.join(', ');
  if (joined.length <= max) return joined;
  const kept: string[] = [];
  for (let i = 0; i < clean.length; i++) {
    const remaining = clean.length - i - 1;
    const suffix = remaining > 0 ? `, +${remaining} more` : '';
    const candidate = [...kept, clean[i]].join(', ') + suffix;
    if (candidate.length > max) break;
    kept.push(clean[i]);
  }
  if (kept.length === 0 || (clean.length === 1 && names[0].trim().length > max)) {
    // One name alone overflows: ellipsis cut, still within max.
    return `${sanitizeCourierText(clean[0], max - 1)}…`;
  }
  const remaining = clean.length - kept.length;
  return remaining > 0 ? `${kept.join(', ')}, +${remaining} more` : kept.join(', ');
}

/**
 * Normalize a consignment/invoice identifier for comparison: trim, cut to
 * `max` (default invoice 100 — the courier silently truncates longer values
 * server-side), lowercase. Both sides of every match MUST go through this
 * so a server-cut value still matches our stored full value.
 */
export function normalizeCourierKey(value: string | null | undefined, max = COURIER_FIELD_LIMITS.invoice): string {
  return String(value ?? '').trim().slice(0, max).toLowerCase();
}

/**
 * Invoice comparison without case folding (Order.displayId is
 * case-sensitive): trim + cut to the invoice max so a server-truncated
 * invoice still matches the stored full value at the documented fallback
 * sites (webhook finders). Callers keep the exact query first; the cut form
 * is the documented second step.
 */
export function normalizeInvoiceForCompare(value: string | null | undefined): string {
  return String(value ?? '').trim().slice(0, COURIER_FIELD_LIMITS.invoice);
}
