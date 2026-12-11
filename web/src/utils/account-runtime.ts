export type AccountRuntimeState = 'logging_in' | 'running' | 'stopping' | 'stopped'

export interface AccountRuntime {
  running?: boolean
  runtimeState?: AccountRuntimeState
}

/** 账号是否处于「已启动」侧（登录中、运行中、停止中都不算停止）。 */
export function isAccountActive(account: AccountRuntime) {
  switch (account.runtimeState) {
    case 'logging_in':
    case 'running':
    case 'stopping':
      return true
    case 'stopped':
      return false
    default:
      return !!account.running
  }
}

/** 过渡态：此时再点启动/停止会打架，按钮应当置灰。 */
export function isAccountBusy(account: AccountRuntime) {
  return account.runtimeState === 'logging_in' || account.runtimeState === 'stopping'
}

export function getAccountRuntimeStatus(account: AccountRuntime) {
  switch (account.runtimeState) {
    case 'logging_in':
      return { text: '登录中', dotClass: 'bg-info-soft0' }
    case 'running':
      return { text: '运行中', dotClass: 'bg-success-soft0' }
    case 'stopping':
      return { text: '停止中', dotClass: 'bg-warning-soft0' }
    case 'stopped':
      return { text: '已停止', dotClass: 'bg-gray-300' }
    default:
      return {
        text: account.running ? '运行中' : '已停止',
        dotClass: account.running ? 'bg-success-soft0' : 'bg-gray-300',
      }
  }
}
