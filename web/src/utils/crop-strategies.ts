export interface CropRow {
  id: number | string
  seedId: number | string
  name: string
  seasons?: number
  level: number | null
  growTime?: number
  growTimeStr?: string
  expPerHour?: number
  normalFertilizerExpPerHour?: number
  profitPerHour?: number
  normalFertilizerProfitPerHour?: number
  netProfit?: number
  image?: string
}

export const strategies = [
  { key: 'max_exp', label: '经验/时', metric: 'expPerHour', unit: 'EXP' },
  { key: 'max_profit', label: '利润/时', metric: 'profitPerHour', unit: '金币' },
  { key: 'max_fert_exp', label: '普肥经验/时', metric: 'normalFertilizerExpPerHour', unit: 'EXP' },
  { key: 'max_fert_profit', label: '普肥利润/时', metric: 'normalFertilizerProfitPerHour', unit: '金币' },
  { key: 'level', label: '最高等级', metric: 'level', unit: '级' },
] as const

export function summarizeCrops(crops: CropRow[], level: number) {
  const available = crops.filter(crop => crop.level == null || crop.level <= level)
  const results = strategies.map((strategy) => {
    let best: CropRow | undefined
    let maximum = -Infinity
    for (const crop of available) {
      const value = Number(strategy.metric === 'level' ? crop.level ?? -1 : crop[strategy.metric])
      // 同分保留原始顺序，所有值都缺失时沿用第一项。
      if (!best || (Number.isFinite(value) && value > maximum)) {
        best = crop
        maximum = Number.isFinite(value) ? value : -Infinity
      }
    }
    return { ...strategy, best }
  })
  return { count: available.length, results }
}
