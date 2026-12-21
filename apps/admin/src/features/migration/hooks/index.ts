import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { migrationApi, uploadImportFile } from '../api'
import type { MigrationMode, MigrationTargetKind } from '../types'

const STATUS_KEY = ['migration-status'] as const

export function useMigrationStatus(enabled: boolean) {
  return useQuery({
    queryKey: STATUS_KEY,
    queryFn: migrationApi.status,
    enabled,
    // Poll only while a job is actually moving (progress must survive
    // reload — spec §5.3 — so status is the source of truth, not local
    // state); idle page stays quiet.
    refetchInterval: (query) =>
      query.state.data?.jobs.some(
        (j) => j.status === 'queued' || j.status === 'running',
      )
        ? 3_000
        : false,
  })
}

function useStatusInvalidation() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: STATUS_KEY })
}

export function useExportFile() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (args: { passphrase: string; stepUpPassword: string }) =>
      migrationApi.exportFile(args.passphrase, args.stepUpPassword),
    onSuccess: invalidate,
  })
}

export function useResumeJob() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (id: string) => migrationApi.resume(id),
    onSuccess: invalidate,
  })
}

export function useCancelJob() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (id: string) => migrationApi.cancel(id),
    onSuccess: invalidate,
  })
}

export function useRollbackJob() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (args: { id: string; stepUpPassword: string }) =>
      migrationApi.rollback(args.id, args.stepUpPassword),
    onSuccess: invalidate,
  })
}

export function useCutoverJob() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (args: { id: string; stepUpPassword: string }) =>
      migrationApi.cutover(args.id, args.stepUpPassword),
    onSuccess: invalidate,
  })
}

export function useUploadImport() {
  return useMutation({
    mutationFn: (args: {
      file: File
      mode: MigrationMode
      onProgress: (sent: number, total: number) => void
    }) => uploadImportFile(args.file, args.mode, args.onProgress),
  })
}

export function useFinalizeImport() {
  return useMutation({
    mutationFn: (args: { importId: string; passphrase: string }) =>
      migrationApi.importFinalize(args.importId, args.passphrase),
  })
}

export function useApplyImport() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (importId: string) => migrationApi.importApply(importId),
    onSuccess: invalidate,
  })
}

export function useCreateSession() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (args: {
      mode: MigrationMode
      validityHours: number
      targetKind: MigrationTargetKind
      stepUpPassword: string
      preApproveCutover?: boolean
    }) =>
      migrationApi.createSession({
        mode: args.mode,
        validity_hours: args.validityHours,
        target_kind: args.targetKind,
        password: args.stepUpPassword,
        cutover_pre_approved: args.preApproveCutover ?? false,
      }),
    onSuccess: invalidate,
  })
}

export function useExtendSession() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: ({ id, hours }: { id: string; hours: number }) =>
      migrationApi.extendSession(id, hours),
    onSuccess: invalidate,
  })
}

export function useRevokeSession() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (id: string) => migrationApi.revokeSession(id),
    onSuccess: invalidate,
  })
}

export function useApproveCutover() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (id: string) => migrationApi.approveCutover(id),
    onSuccess: invalidate,
  })
}

export function useChecklistAction() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (args: {
      jobId: string
      key: string
      action: 'complete' | 'dismiss'
    }) =>
      args.action === 'complete'
        ? migrationApi.checklistComplete(args.jobId, args.key)
        : migrationApi.checklistDismiss(args.jobId, args.key),
    onSuccess: (_data, args) => {
      qc.invalidateQueries({
        queryKey: ['migration-checklist', args.jobId],
      })
      qc.invalidateQueries({ queryKey: STATUS_KEY })
    },
  })
}

export function useConnectLive() {
  const invalidate = useStatusInvalidation()
  return useMutation({
    mutationFn: (args: {
      sourceUrl: string
      code: string
      mode: MigrationMode
      stepUpPassword: string
      allowPrivateNetwork?: boolean
    }) =>
      migrationApi.connect({
        source_url: args.sourceUrl,
        code: args.code,
        mode: args.mode,
        password: args.stepUpPassword,
        ...(args.allowPrivateNetwork
          ? { allow_private_network: true }
          : {}),
      }),
    onSuccess: invalidate,
  })
}

export function useRedirectMap(jobId: string | null) {
  return useQuery({
    queryKey: ['migration-redirect-map', jobId],
    queryFn: () => migrationApi.redirectMap(jobId as string),
    enabled: !!jobId,
  })
}

export function useChecklist(jobId: string | null) {
  return useQuery({
    queryKey: ['migration-checklist', jobId],
    queryFn: () => migrationApi.checklist(jobId as string),
    enabled: !!jobId,
  })
}
