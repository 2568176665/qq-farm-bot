export function seedUnavailableReason(item: any): string {
  const seed = item?.shopSeed
  if (!seed)
    return '商店无此种子'
  if (seed.unknownMeta)
    return '其他途径获取'
  if (seed.requiresUnlockCard)
    return '需种子解锁卡'
  if (seed.locked)
    return seed.requiredLevel ? `${seed.requiredLevel} 级解锁` : '尚未解锁'
  if (seed.soldOut || seed.remainingPurchaseCount === 0)
    return '已达限购'
  if (!seed.goodsId || !Number.isSafeInteger(seed.price) || seed.price <= 0)
    return '商品信息不可用'
  return ''
}

export function planMissingSeeds(items: any[]) {
  const missing = items.filter(item => !item.unlocked)
  return {
    available: missing.filter(item => !seedUnavailableReason(item)).sort((a, b) => a.shopSeed.price - b.shopSeed.price),
    unavailable: missing.filter(item => seedUnavailableReason(item)).map(item => ({ name: item.name, reason: seedUnavailableReason(item) })),
  }
}

export interface PurchaseProgress {
  done: number
  total: number
  currentName: string
}

export interface PurchaseMissingSeedsOptions {
  onProgress?: (progress: PurchaseProgress) => void
  shouldCancel?: () => boolean
}

export async function purchaseMissingSeeds(
  items: any[],
  purchase: (item: any) => Promise<void>,
  active: () => boolean,
  options: PurchaseMissingSeedsOptions = {},
) {
  const results: { name: string, reason: string }[] = []
  const total = items.length
  const shouldStopNext = () => !active() || !!options.shouldCancel?.()
  for (let index = 0; index < items.length; index++) {
    if (shouldStopNext())
      break
    const item = items[index]
    options.onProgress?.({ done: index + 1, total, currentName: String(item?.name || '') })
    try {
      await purchase(item)
      if (!active())
        break
      results.push({ name: item.name, reason: '' })
    }
    catch (error: any) {
      if (!active())
        break
      results.push({ name: item.name, reason: error?.message || '购买失败' })
    }
    // 用户取消时，已发出的在途请求结果如实计入，只停止后续未发出的请求。
    if (options.shouldCancel?.())
      break
  }
  return results
}
