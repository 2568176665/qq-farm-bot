export type AccountRuntimeState = 'logging_in' | 'relogin_waiting' | 'running' | 'offline' | 'stopping' | 'stopped'

export interface AccountRuntime {
  running?: boolean
  runtimeState?: AccountRuntimeState
  /** 仅 `relogin_waiting` 有值：预计重登时刻（毫秒时间戳）。 */
  reloginAt?: number | null
}

/** 账号是否处于「已启动」侧（登录中、掉线重登中、运行中、停止中都不算停止）。 */
export function isAccountActive(account: AccountRuntime) {
  if (account.running)
    return true
  switch (account.runtimeState) {
    case 'logging_in':
    case 'relogin_waiting':
    case 'running':
    case 'stopping':
      return true
    case 'offline':
    case 'stopped':
      return false
    default:
      return false
  }
}

/** 过渡态：此时再点启动/停止会打架，按钮应当置灰。 */
export function isAccountBusy(account: AccountRuntime) {
  return account.runtimeState === 'logging_in' || account.runtimeState === 'stopping'
}

export function getAccountRuntimeStatus(account: AccountRuntime, now: number = Date.now()) {
  switch (account.runtimeState) {
    case 'logging_in':
      return { text: '登录中', dotClass: 'bg-info-soft0', busy: true }
    case 'relogin_waiting': {
      const deadline = Number(account.reloginAt)
      const seconds = Number.isFinite(deadline) ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0
      return {
        text: seconds > 0 ? `掉线重登，剩余 ${seconds} 秒` : '掉线重登，即将登录',
        dotClass: 'bg-warning-soft0',
        busy: false,
      }
    }
    case 'running':
      return { text: '运行中', dotClass: 'bg-success-soft0', busy: false }
    case 'offline':
      return { text: '已掉线', dotClass: 'bg-danger-soft0', busy: false }
    case 'stopping':
      return { text: '停止中', dotClass: 'bg-warning-soft0', busy: true }
    case 'stopped':
      return { text: '已停止', dotClass: 'bg-gray-300', busy: false }
    default:
      return {
        text: account.running ? '运行中' : '已停止',
        dotClass: account.running ? 'bg-success-soft0' : 'bg-gray-300',
        busy: false,
      }
  }
}
