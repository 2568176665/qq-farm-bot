/**
 * 购买数量上限计算：取限购剩余与按余额可购数量的较小值。
 * 购买确认按每份费用和对应余额计算，余额未确认时不可购买。
 */
export interface PurchaseCost {
  id?: number | string
  count?: number | string
  balance?: number | string | null
}

export function affordableCount(costs: PurchaseCost[]): number {
  let max = Number.POSITIVE_INFINITY
  for (const cost of costs || []) {
    const price = Number(cost?.count)
    const balance = cost?.balance
    if (!Number.isFinite(price) || price <= 0)
      continue
    if (balance == null || !Number.isFinite(Number(balance)))
      continue
    max = Math.min(max, Math.floor(Number(balance) / price))
  }
  return max
}

function quantity(value: PurchaseCost['balance']): bigint {
  if (typeof value === 'string' && /^\d+$/.test(value.trim()))
    return BigInt(value)
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? BigInt(value) : 0n
}

export function purchaseMaxCount(options: { limitRemaining?: number | null, costs?: PurchaseCost[], cap?: number }): number {
  const cap = options.cap ?? 9999
  const limit = options.limitRemaining
  // limitRemaining === 0 是明确的“已达限购/售罄”；只有 null/undefined 才表示不按限购截断。
  if (limit === 0)
    return 0
  const bound = Math.floor(Math.min(cap, limit ?? cap))
  if (!Number.isSafeInteger(bound) || bound <= 0)
    return 0
  let maximum = BigInt(bound)
  for (const cost of options.costs || []) {
    const unitPrice = quantity(cost.count)
    if (unitPrice <= 0n)
      return 0
    const affordable = quantity(cost.balance) / unitPrice
    if (affordable < maximum)
      maximum = affordable
  }
  return Number(maximum)
}
