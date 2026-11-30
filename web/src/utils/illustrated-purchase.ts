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

export async function purchaseMissingSeeds(items: any[], purchase: (item: any) => Promise<void>, active: () => boolean) {
  const results: { name: string, reason: string }[] = []
  for (const item of items) {
    if (!active())
      break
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
  }
  return results
}
