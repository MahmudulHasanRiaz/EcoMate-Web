import { apiClient } from '@/lib/api-client'
import { chunkRange, planChunks, receivedFromBitmap } from './chunk-upload'
import type {
  CreateSessionResponse,
  FinalizeResponse,
  ImportCreateResponse,
  ImportStateResponse,
  MigrationChecklistItem,
  MigrationJob,
  MigrationMode,
  MigrationRedirect,
  MigrationStatus,
  MigrationTargetKind,
} from './types'

/**
 * Spec §8 base is /api/migration/v1; apiClient already adds /api.
 * The aggregate /status list endpoint is the coordinator-agreed
 * internal shape {licensed, jobs, offers}; session/import endpoints
 * follow SPEC §§8.3–8.4 exactly.
 */
const BASE = '/migration/v1'

export const migrationApi = {
  status: () =>
    apiClient.get<MigrationStatus>(`${BASE}/status`).then((r) => r.data),

  // File export is a degenerate source session (spec §5.1): passphrase
  // required (§6.5) + step-up (§2.3). Endpoint shape assumed — spec
  // names no export route; flagged to coordinator.
  exportFile: (passphrase: string, stepUpPassword: string) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/exports`, {
        passphrase,
        password: stepUpPassword,
      })
      .then((r) => r.data),

  getJob: (id: string) =>
    apiClient
      .get<{ job: MigrationJob }>(`${BASE}/jobs/${id}`)
      .then((r) => r.data),

  // Same blob pattern as Backup download: authenticated apiClient, no
  // tab navigation, timeout 0 so a large .ecomate is not cut at 15s.
  download: (id: string) =>
    apiClient.get<Blob>(`${BASE}/exports/${id}/download`, {
      responseType: 'blob',
      timeout: 0,
    }),

  resume: (id: string) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/jobs/${id}/resume`, {})
      .then((r) => r.data),

  // Cancel until cutover, rollback only after (spec §5.3). Internal
  // shapes assumed; flagged to coordinator.
  cancel: (id: string) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/jobs/${id}/cancel`, {})
      .then((r) => r.data),

  rollback: (id: string, stepUpPassword: string) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/jobs/${id}/rollback`, {
        password: stepUpPassword,
      })
      .then((r) => r.data),

  cutover: (id: string, stepUpPassword: string) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/jobs/${id}/cutover`, {
        password: stepUpPassword,
      })
      .then((r) => r.data),

  createSession: (body: {
    mode: MigrationMode
    validity_hours: number
    target_kind: MigrationTargetKind
    password: string
    cutover_pre_approved?: boolean
  }) =>
    apiClient
      .post<CreateSessionResponse>(`${BASE}/sessions`, body)
      .then((r) => r.data),

  extendSession: (id: string, addHours: number) =>
    apiClient
      .post(`${BASE}/sessions/${id}/extend`, { add_hours: addHours })
      .then((r) => r.data),

  revokeSession: (id: string) =>
    apiClient.post(`${BASE}/sessions/${id}/revoke`, {}).then((r) => r.data),

  // Source Super Admin approves a requested cutover (spec §9.6).
  // Internal shape assumed; flagged to coordinator.
  approveCutover: (id: string) =>
    apiClient
      .post(`${BASE}/sessions/${id}/approve-cutover`, {})
      .then((r) => r.data),

  // Internal connect: own backend extracts nothing — UI sends the
  // source origin + code parsed from the pasted URL fragment, so the
  // code never rides in a URL this browser requests.
  connect: (body: {
    source_url: string
    code: string
    mode: MigrationMode
    password: string
    allow_private_network?: boolean
  }) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/connect`, {
        url: `${body.source_url.replace(/\/$/, '')}/migration/claim#code=${body.code}`,
        mode: body.mode,
        password: body.password,
        confirm_private_source: !!body.allow_private_network,
      })
      .then((r) => r.data),

  importCreate: (body: {
    mode: MigrationMode
    filename: string
    total_bytes: number
    package_sha256: string
  }) =>
    apiClient
      .post<ImportCreateResponse>(`${BASE}/imports`, body)
      .then((r) => r.data),

  importState: (id: string) =>
    apiClient
      .get<ImportStateResponse>(`${BASE}/imports/${id}`)
      .then((r) => r.data),

  importChunk: (id: string, index: number, chunk: Blob, sha256: string) =>
    apiClient
      .put(`${BASE}/imports/${id}/chunks/${index}`, chunk, {
        headers: {
          'Content-Type': 'application/octet-stream',
          'X-Chunk-SHA256': sha256,
        },
        timeout: 0,
      })
      .then((r) => r.data),

  importFinalize: (id: string, passphrase: string) =>
    apiClient
      .post<FinalizeResponse>(`${BASE}/imports/${id}/finalize`, { passphrase })
      .then((r) => r.data),

  importApply: (id: string) =>
    apiClient
      .post<{ job: MigrationJob }>(`${BASE}/imports/${id}/apply`, {
        fingerprint_confirmed: true,
      })
      .then((r) => r.data),

  importDiscard: (id: string) =>
    apiClient.delete(`${BASE}/imports/${id}`).then((r) => r.data),

  redirectMap: (id: string) =>
    apiClient
      .get<{ redirects: MigrationRedirect[] }>(
        `${BASE}/jobs/${id}/redirect-map`,
      )
      .then((r) => r.data),

  // Checklist item-by-item complete/dismiss, audited (spec §13.4).
  // Internal shapes assumed; flagged to coordinator.
  checklistComplete: (id: string, key: string) =>
    apiClient
      .post(`${BASE}/jobs/${id}/checklist/${key}/complete`, {})
      .then((r) => r.data),

  checklistDismiss: (id: string, key: string) =>
    apiClient
      .post(`${BASE}/jobs/${id}/checklist/${key}/dismiss`, {})
      .then((r) => r.data),

  checklist: (id: string) =>
    apiClient
      .get<{ items: MigrationChecklistItem[] }>(`${BASE}/jobs/${id}/checklist`)
      .then((r) => r.data),
}

export async function sha256Hex(data: Blob): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    await data.arrayBuffer(),
  )
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

const IMPORT_ID_PREFIX = 'ecomate-migration-import:'

/**
 * Chunked, resumable import upload (spec §8.4–8.5). The import_id is
 * kept in localStorage keyed by package hash, so re-selecting the same
 * file after a browser restart asks GET /imports/{id} for the received
 * bitmap and sends only missing chunks. Each chunk carries its own
 * SHA-256 header. Returns the import_id for finalize/apply.
 */
export async function uploadImportFile(
  file: File,
  mode: MigrationMode,
  onProgress: (sentBytes: number, totalBytes: number) => void,
): Promise<{ importId: string }> {
  const packageSha256 = await sha256Hex(file)
  const storageKey = `${IMPORT_ID_PREFIX}${packageSha256}:${file.size}`
  let importId = ''
  let chunkSize = 8 * 1024 * 1024
  let received: number[] = []

  const storedId = (() => {
    try {
      return localStorage.getItem(storageKey)
    } catch {
      return null
    }
  })()
  if (storedId) {
    try {
      const state = await migrationApi.importState(storedId)
      importId = storedId
      chunkSize = state.chunk_size ?? chunkSize
      received = receivedFromBitmap(state.received ?? state.bitmap)
    } catch {
      importId = '' // stale/discarded server-side — create fresh below
    }
  }
  if (!importId) {
    const created = await migrationApi.importCreate({
      mode,
      filename: file.name,
      total_bytes: file.size,
      package_sha256: packageSha256,
    })
    importId = created.import_id
    chunkSize = created.chunk_size
    received = created.received ?? []
    try {
      localStorage.setItem(storageKey, importId)
    } catch {
      /* resume still works within this page via server bitmap */
    }
  }

  const plan = planChunks(file.size, chunkSize, received)
  let sent = plan.receivedBytes
  onProgress(sent, file.size)
  for (const index of plan.missing) {
    const { start, end } = chunkRange(index, file.size, chunkSize)
    const chunk = file.slice(start, end)
    await migrationApi.importChunk(
      importId,
      index,
      chunk,
      await sha256Hex(chunk),
    )
    sent += end - start
    onProgress(sent, file.size)
  }
  return { importId }
}
