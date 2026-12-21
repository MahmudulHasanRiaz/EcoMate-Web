export type MigrationJobKind =
  | 'export_file'
  | 'import_file'
  | 'live_export'
  | 'live_import'

export type MigrationJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'rolled_back'
  | 'cancelled'

export type MigrationMode = 'replace' | 'merge'
export type MigrationTargetKind = 'multi' | 'single'

export interface MigrationRedirect {
  from: string
  to: string
}

export interface MigrationChecklistItem {
  key: string
  label: string
  /** Spec §13.4: verified | needs_action | not_applicable (+ dismissed). */
  status: string
  detail?: string
}

export interface MigrationWarning {
  code: string
  message?: string
}

export interface MigrationConflict {
  entity: string
  detail: string
}

export interface MigrationJobResult {
  counts?: Record<string, number>
  redirectMap?: MigrationRedirect[]
  reconnectChecklist?: MigrationChecklistItem[]
  /** Merge conflict report (spec §11.2) — every resolution logged. */
  conflicts?: MigrationConflict[]
  warnings?: Array<string | MigrationWarning>
}

export interface MigrationJob {
  id: string
  kind: MigrationJobKind
  status: MigrationJobStatus
  /** Spec §5 session state, e.g. TRANSFERRING / DELTA / CUTOVER_FREEZE. */
  state?: string
  mode: MigrationMode | null
  progress: {
    phase: string
    percent: number
    entity?: string
    /** Current table (spec §5.3); `entity` kept as the earlier alias. */
    table?: string
    done: number
    total: number
    bytesTransferred?: number
    bytesTotal?: number
    deltaLag?: number
  }
  error?: string | { message?: string; phase?: string } | null
  result?: MigrationJobResult | null
  canCancel?: boolean
  canRollback?: boolean
  /** Pre-cutover verification passed (spec §9.5 gate for cutover). */
  verifyPassed?: boolean
  cutoverStartedAt?: string
  /** Target snapshot for rollback (spec §12). */
  snapshot?: { exists: boolean; sizeBytes?: number; expiresAt?: string }
  newOrdersSinceMigration?: number
  createdAt: string
  updatedAt: string
}

/** A live-migration offer is a source session (spec §8.3). The code/URL
 *  is shown once at creation, so list entries normally carry no url. */
export interface MigrationOffer {
  id: string
  url?: string
  expiresAt: string
  status: 'active' | 'used' | 'revoked' | 'expired'
  signingFingerprint?: string
  /** Target asked for cutover; source Super Admin approves (spec §9.6). */
  cutoverRequested?: boolean
  createdAt: string
}

export interface MigrationStatus {
  licensed: boolean
  jobs: MigrationJob[]
  offers: MigrationOffer[]
  /** Target store identity for the typed Replace confirmation (§11.1). */
  storeName?: string
  /** Current target row counts — what Replace would destroy (§11.1). */
  counts?: Record<string, number>
}

export interface CreateSessionResponse {
  migration_id: string
  migration_url: string
  expires_at: string
  signing_fingerprint: string
}

export interface ImportCreateResponse {
  import_id: string
  chunk_size: number
  received?: number[]
}

export interface ImportStateResponse {
  import_id?: string
  state?: string
  chunk_size?: number
  /** Received chunk indexes, or a 0/1 bitmap string/array. */
  received?: number[]
  bitmap?: string | number[]
}

export interface FinalizeResponse {
  manifest?: {
    store_name?: string
    source_domain?: string
    app_version?: string
    schema_version?: string
    created_at?: string
    counts?: Record<string, number>
    tables?: Array<{ name: string; rows?: number }>
  }
  signing_fingerprint?: string
  fingerprint_match?: boolean
  warnings?: Array<string | MigrationWarning>
  target_counts?: Record<string, number>
}
