export interface BulkSaveResult {
  saved: true
  workerConfirmed: boolean
  status: 'confirmed' | 'unconfirmed' | 'stopped'
  warning: string
}

export function saveBulkAccountSettings(
  api: any,
  accountId: string,
  sourceConfig: Record<string, any>,
): Promise<BulkSaveResult>
