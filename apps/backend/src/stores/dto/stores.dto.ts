/**
 * Store DTOs — MT `stores/dto/stores.dto.ts` parity.
 * Credentials are write-only: accepted here, encrypted at rest, and
 * never returned by any read (masked view carries key NAMES only).
 * No delete-mode field exists anywhere (MT BR-09): disconnect retains
 * the row, mappings and history; nothing is hard-deleted via the API.
 */
import {
  IsBoolean,
  IsIn,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { STORE_KINDS, STORE_SYNC_SCOPES } from '../store.constants';

export class CreateStoreDto {
  @IsIn([...STORE_KINDS] as string[])
  kind!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  /** Store base URL or myshopify domain; normalised server-side. */
  @IsOptional()
  @IsString()
  @MaxLength(512)
  domain?: string;

  /** Provider-side store identifier (WC site URL / shop id / bridge id). */
  @IsOptional()
  @IsString()
  @MaxLength(255)
  providerStoreId?: string;

  /** Raw BYO credential payload — encrypted, never echoed back. */
  @IsOptional()
  @IsObject()
  credentials?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  autoSyncEnabled?: boolean;

  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;
}

export class UpdateStoreDto {
  @IsOptional()
  @IsString()
  @MaxLength(255)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  domain?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  providerStoreId?: string;

  /** Merged into existing settings server-side (never wholesale). */
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  autoSyncEnabled?: boolean;

  /** Store logo (media-library URL/path); empty string clears it. */
  @IsOptional()
  @IsString()
  @MaxLength(1024)
  logoUrl?: string;

  /** Per-scope toggles persisted into settings.syncScope (merged). */
  @IsOptional()
  @IsObject()
  syncScope?: { products?: boolean; orders?: boolean; stock?: boolean };

  /** Per-scope direction persisted into settings.syncDirection. */
  @IsOptional()
  @IsObject()
  syncDirection?: { products?: string; orders?: string; stock?: string };

  /** Fixed policy (MT BR-05): only adopt_existing is accepted. */
  @IsOptional()
  @IsIn(['adopt_existing'])
  initialSyncPolicy?: string;
}

/** PUT /stores/:id/settings — same merge semantics as PATCH settings. */
export class UpdateStoreSettingsDto extends UpdateStoreDto {}

export class RotateStoreCredentialsDto {
  @IsObject()
  credentials!: Record<string, unknown>;
}

export class TestConnectionDto {
  /** Optional override credentials to probe without persisting them. */
  @IsOptional()
  @IsObject()
  credentials?: Record<string, unknown>;
}

export class TriggerSyncDto {
  @IsOptional()
  @IsIn([...STORE_SYNC_SCOPES, 'ORDERS'] as string[])
  scope?: string;
}

export class ListSyncRunsQueryDto {
  @IsOptional()
  @IsIn([...STORE_SYNC_SCOPES] as string[])
  scope?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}

export class ListSyncLogsQueryDto {
  @IsOptional()
  @IsString()
  runId?: string;

  @IsOptional()
  @IsIn(['debug', 'info', 'warn', 'error'])
  level?: string;

  @IsOptional()
  @IsString()
  page?: string;

  @IsOptional()
  @IsString()
  limit?: string;
}
