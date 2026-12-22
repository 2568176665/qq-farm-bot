/**
 * 图鉴条目的分组与检索纯函数。
 *
 * 品质分组依据官方配置表 Illustrated.json 的 sort 字段：
 * sort 的万位段就是品质档（普通 1xxxx、稀有 2xxxx、珍品 3xxxx、天工 4xxxx），
 * 与 ItemInfo.rarity 交叉校验一致；协议里的 rarity 字段部分条目为 0，因此优先用它、
 * 缺失时回落到 sort。层级只认协议下发的 layer（后端透传为 cropCategory），
 * 不从 sort 反推，缺失时归入「其他」。
 */
export interface IllustratedItemLike {
  seedId: number
  name: string
  unlocked: boolean
  progress?: number
  sort?: number
  /** 后端下发的 rewardCategory 对应协议里的 rarity 字段，部分条目为 0。 */
  rewardCategory?: number
  /** 后端下发的 cropCategory 对应协议里的 layer 字段。 */
  cropCategory?: number
}

/** 品质档与官方 ItemInfo.rarity_color 对齐。 */
export const ILLUSTRATED_RARITIES = [
  { key: 1, label: '普通', color: '#D2C5AC' },
  { key: 2, label: '稀有', color: '#A8C1F4' },
  { key: 3, label: '珍品', color: '#B09DED' },
  { key: 4, label: '天工', color: '#D1A21E' },
] as const

export function rarityFromSort(sort: number | undefined): number {
  const value = Number(sort)
  if (!Number.isFinite(value) || value <= 0)
    return 0
  const bucket = Math.floor(value / 10000)
  return bucket >= 1 && bucket <= 4 ? bucket : 0
}

export function rarityOf(item: IllustratedItemLike): number {
  const fromDto = Number(item.rewardCategory)
  if (Number.isFinite(fromDto) && fromDto >= 1 && fromDto <= 4)
    return fromDto
  return rarityFromSort(item.sort)
}

export function layerOf(item: IllustratedItemLike): number {
  const fromDto = Number(item.cropCategory)
  if (Number.isFinite(fromDto) && fromDto > 0 && fromDto <= 99)
    return fromDto
  return 0
}

export interface IllustratedGroup<T extends IllustratedItemLike = IllustratedItemLike> {
  key: string
  title: string
  color: string | null
  total: number
  unlocked: number
  items: T[]
}

export type IllustratedGroupMode = 'rarity' | 'layer'

/** 按品质或层级分组，组内保持传入顺序，组间按档位/层级升序。 */
export function groupIllustrated<T extends IllustratedItemLike>(items: T[], mode: IllustratedGroupMode): IllustratedGroup<T>[] {
  const list = Array.isArray(items) ? items : []
  if (mode === 'layer') {
    const layers = [...new Set(list.map(item => layerOf(item)).filter(layer => layer > 0))].sort((a, b) => a - b)
    const groups: IllustratedGroup<T>[] = layers.map((layer) => {
      const layerItems = list.filter(item => layerOf(item) === layer)
      return {
        key: `layer-${layer}`,
        title: `第 ${layer} 层`,
        color: null,
        total: layerItems.length,
        unlocked: layerItems.filter(item => item.unlocked).length,
        items: layerItems,
      }
    })
    const loose = list.filter(item => layerOf(item) <= 0)
    if (loose.length) {
      groups.push({
        key: 'layer-loose',
        title: '其他',
        color: null,
        total: loose.length,
        unlocked: loose.filter(item => item.unlocked).length,
        items: loose,
      })
    }
    return groups
  }

  const groups: IllustratedGroup<T>[] = ILLUSTRATED_RARITIES.map((rarity) => {
    const rarityItems = list.filter(item => rarityOf(item) === rarity.key)
    return {
      key: `rarity-${rarity.key}`,
      title: rarity.label,
      color: rarity.color,
      total: rarityItems.length,
      unlocked: rarityItems.filter(item => item.unlocked).length,
      items: rarityItems,
    }
  }).filter(group => group.total > 0)
  const loose = list.filter(item => rarityOf(item) <= 0)
  if (loose.length) {
    groups.push({
      key: 'rarity-loose',
      title: '其他',
      color: null,
      total: loose.length,
      unlocked: loose.filter(item => item.unlocked).length,
      items: loose,
    })
  }
  return groups
}

/** 按名称或编号检索。名称大小写不敏感，编号支持部分匹配。 */
export function searchIllustrated<T extends IllustratedItemLike>(items: T[], keyword: string): T[] {
  const query = String(keyword || '').trim().toLowerCase()
  if (!query)
    return Array.isArray(items) ? items : []
  return (Array.isArray(items) ? items : []).filter((item) => {
    const name = String(item.name || '').toLowerCase()
    const id = String(item.seedId ?? '')
    return name.includes(query) || id.includes(query)
  })
}
