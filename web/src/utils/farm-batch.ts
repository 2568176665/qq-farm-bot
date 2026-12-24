export interface FarmOperateSummary {
  message: string
  hadWork: boolean
}

/**
 * 判断错误是否属于请求超时。兼容 axios 原始错误、store 包装后的 Error（带 cause/code）以及 getApiErrorMessage 映射后的中文文案。
 */
export function isFarmOperateTimeout(error: unknown, depth = 0): boolean {
  if (!error || depth > 4)
    return false
  const candidate = error as any
  const code = String(candidate.code || candidate.cause?.code || '')
  const message = String(candidate.message || '')
  if (candidate.isTimeout === true || code === 'ECONNABORTED' || code === 'ETIMEDOUT')
    return true
  if (/timeout of \d+\s*ms exceeded|请求超时|服务器可能仍在后台执行/i.test(message))
    return true
  return candidate.cause ? isFarmOperateTimeout(candidate.cause, depth + 1) : false
}

function formatFarmAction(action: unknown): string {
  const text = String(action || '').trim()
  if (!text)
    return ''
  const countMatch = text.match(/^(解锁|升级|收获|种植|预留|补肥|催熟)(\d+)$/)
  if (countMatch)
    return `${countMatch[1]} ${Number(countMatch[2])} 块`
  const singleFarmingMatch = text.match(/^单点务农#(\d+)(?:\((.*)\))?$/)
  if (singleFarmingMatch)
    return `地块 #${singleFarmingMatch[1]} 务农${singleFarmingMatch[2] ? `（${singleFarmingMatch[2]}）` : ''}`
  return text
}

/**
 * 把后端 `{ hadWork, actions }` 转成可读结果文案；无动作时不谎报成功完成。
 */
export function summarizeFarmOperateResult(result: { hadWork?: boolean, actions?: unknown } | null | undefined): FarmOperateSummary {
  const rawActions = Array.isArray(result?.actions) ? result.actions : []
  const formatted = rawActions.map(formatFarmAction).filter(Boolean)
  if (formatted.length > 0)
    return { message: `已完成：${formatted.join('、')}`, hadWork: true }
  if (result?.hadWork)
    return { message: '已完成农场操作，土地状态已刷新', hadWork: true }
  return { message: '本次没有需要处理的土地', hadWork: false }
}

/**
 * 已生长比例（0–1）：越接近成熟越满。LandCard 与 FarmLandCard 共用，避免一处正着一处反着。
 */
export function getLandGrowthProgressRatio(land: any): number {
  const status = String(land?.status || '')
  if (status === 'harvestable' || status === 'stealable' || status === 'harvested')
    return 1
  const total = Number(land?.totalGrowTime)
  if (!(total > 0) || !Number.isFinite(total))
    return 0
  const rawRemain = Number(land?.matureInSec)
  const remain = Number.isFinite(rawRemain) ? Math.min(total, Math.max(0, rawRemain)) : total
  return Math.min(1, Math.max(0, (total - remain) / total))
}

export function getLandGrowthProgressPercent(land: any): number {
  return Math.round(getLandGrowthProgressRatio(land) * 100)
}
