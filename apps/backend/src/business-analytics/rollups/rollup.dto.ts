import { IsOptional, Matches } from 'class-validator';

/** Dhaka calendar day key, e.g. '2026-12-08'. */
export const DAY_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Admin rollup backfill / coverage range. Both bounds optional;
 * omitted means full history (earliest order day → today, Dhaka).
 * Backfill is idempotent (whole-day delete + re-derive per day), so
 * re-running after a failure or a backdated correction is safe.
 */
export class RollupRangeDto {
  @IsOptional()
  @Matches(DAY_KEY_PATTERN, { message: 'fromDay must be YYYY-MM-DD' })
  fromDay?: string;

  @IsOptional()
  @Matches(DAY_KEY_PATTERN, { message: 'toDay must be YYYY-MM-DD' })
  toDay?: string;
}
