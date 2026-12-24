export interface BulkSaveResult {
  saved: true
  workerConfirmed: boolean
  status: 'confirmed' | 'unconfirmed' | 'stopped'
  warning: string
}

export interface BulkSaveOptions {
  /** 在开始下一步写入前调用，返回 true 时中止后续保存。 */
  shouldCancel?: () => boolean
}

export interface BulkSaveProgressCallback {
  (current: number, total: number, accountName: string): void
}

export interface BulkBatchOptions extends BulkSaveOptions {
  onProgress?: BulkSaveProgressCallback
}

export type BulkSaveFailureKind = 'write' | 'save_mismatch' | 'readback_mismatch'

export interface BulkSaveFailure {
  name: string
  reason: string
  kind: BulkSaveFailureKind
  kindLabel: string
}

export interface BulkBatchResult {
  total: number
  processed: number
  cancelled: boolean
  cancelledCount: number
  succeededCount: number
  failedCount: number
  successes: string[]
  failures: BulkSaveFailure[]
  unconfirmedCount: number
  stoppedCount: number
  warnings: string[]
}

export class BulkSaveCancelledError extends Error {
  constructor(message?: string)
}

export function formatBulkMismatchField(field: string): string

export function saveBulkAccountSettings(
  api: any,
  accountId: string,
  sourceConfig: Record<string, any>,
  options?: BulkSaveOptions,
): Promise<BulkSaveResult>

export function saveBulkAccountSettingsBatch(
  api: any,
  accounts: Array<string | { id: string | number, name?: string, nick?: string }>,
  sourceConfig: Record<string, any>,
  options?: BulkBatchOptions,
): Promise<BulkBatchResult>
