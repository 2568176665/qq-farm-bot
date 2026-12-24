// 务农循环日志聚合纯逻辑：只合并完整且成功的「选择种子→购买种子→种植种子→农场循环」，
// 异常/告警步骤、数量解析失败的文案与中间非循环日志都按原始内容保留。

export const CYCLE_EVENTS = ['选择种子', '购买种子', '种植种子', '农场循环'] as const
export const CYCLE_WINDOW_MS = 60_000

const CYCLE_EVENT_CODES = ['seed_pick', 'seed_buy', 'plant_seed', 'farm_cycle'] as const

export function cycleEventIndex(log: any): number {
  const event = String(log?.meta?.event || '')
  const byName = CYCLE_EVENTS.indexOf(event as (typeof CYCLE_EVENTS)[number])
  if (byName >= 0)
    return byName
  return CYCLE_EVENT_CODES.indexOf(event as (typeof CYCLE_EVENT_CODES)[number])
}

export function cycleTs(log: any): number {
  return Number(log?.ts) || Date.parse(String(log?.time || '').replace(' ', 'T')) || 0
}

/**
 * 是否允许纳入循环聚合的步骤：
 * meta.result 为 ok / success，或为空；且 level 不是 warn / error（同时排除 isWarn 标记）。
 */
export function isCycleMergeableStep(log: any, expectedEventIndex?: number): boolean {
  if (!log || typeof log !== 'object')
    return false
  if (expectedEventIndex !== undefined && cycleEventIndex(log) !== expectedEventIndex)
    return false

  const result = String(log?.meta?.result ?? '').trim().toLowerCase()
  if (result && result !== 'ok' && result !== 'success')
    return false

  const level = String(log?.level ?? log?.meta?.level ?? '').trim().toLowerCase()
  if (level === 'warn' || level === 'warning' || level === 'error')
    return false

  if (log?.isWarn === true || String(log?.isWarn || '').toLowerCase() === 'true')
    return false
  const tag = String(log?.tag || '')
  return tag !== '警告' && tag !== '错误'
}

export function findCycle(logs: any[], i: number): { logs: any[], endIdx: number, inners: any[] } | null {
  if (!Array.isArray(logs) || i < 0 || i >= logs.length)
    return null
  if (!isCycleMergeableStep(logs[i], 0))
    return null

  const block: any[] = [logs[i]]
  const inners: any[] = []
  const startTs = cycleTs(logs[i])
  let j = i + 1

  for (let step = 1; step < CYCLE_EVENTS.length; step++) {
    let found = -1
    for (let k = j; k < logs.length; k++) {
      if (cycleTs(logs[k]) - startTs > CYCLE_WINDOW_MS)
        return null
      const eventIndex = cycleEventIndex(logs[k])
      if (eventIndex === -1) {
        inners.push(logs[k])
        continue
      }
      // 遇到其它循环事件、或当前步骤为告警/异常/非成功结果时立即停止：
      // 绝不能把它当作「跳过的非循环日志」塞进别的循环块里。
      if (eventIndex === step && isCycleMergeableStep(logs[k], step)) {
        found = k
        break
      }
      return null
    }
    if (found < 0)
      return null
    block.push(logs[found])
    j = found + 1
  }

  if (cycleTs(block[block.length - 1]) - startTs > CYCLE_WINDOW_MS)
    return null
  return { logs: block, endIdx: j, inners }
}

interface MergedCycleItem {
  log: any
  anchorTs: number
}

function buildMergedCycleItems(blocks: any[][]): MergedCycleItem[] {
  const pick = (idx: number) => blocks.map(b => b[idx])
  const pickMsg = (idx: number) => String(pick(idx)[0]?.msg ?? '')
  const base = (idx: number) => blocks[0]?.[idx] || {}
  const out: MergedCycleItem[] = []

  const cycles = pick(3)
  const harvest = cycles.find(l => /收获/.test(String(l?.msg || '')))
  const last = cycles[cycles.length - 1]

  const chooseAnchor = cycleTs(base(0))
  const buyAnchor = cycleTs(pick(1)[pick(1).length - 1]) || chooseAnchor
  const plantAnchor = cycleTs(pick(2)[pick(2).length - 1]) || buyAnchor
  const cycleAnchor = cycleTs(last) || plantAnchor

  if (harvest)
    out.push({ log: { ...harvest }, anchorTs: cycleTs(harvest) || chooseAnchor })

  out.push({ log: { ...base(0), msg: pickMsg(0) }, anchorTs: chooseAnchor })

  // 购买种子：只有每一轮的购买数量与花费都能解析时才累加，否则保留原始消息，绝不伪造 x0。
  const buyMsgs = pick(1).map(l => String(l?.msg ?? ''))
  const buyCountMatches = buyMsgs.map(m => /[x×](\d+)/i.exec(m))
  const buyCostMatches = buyMsgs.map(m => /花费\s*([\d,]+)/.exec(m))
  const canMergeBuy = buyMsgs.length > 0 && buyMsgs.every((_, idx) => {
    const countText = buyCountMatches[idx]?.[1]
    const costText = buyCostMatches[idx]?.[1]?.replace(/,/g, '')
    return !!countText && Number.isFinite(Number(countText)) && !!costText && Number.isFinite(Number(costText))
  })
  let buyMsg = pickMsg(1)
  if (canMergeBuy) {
    const buyCount = buyCountMatches.reduce((sum, m) => sum + Number(m?.[1] || 0), 0)
    const buyGold = buyCostMatches.reduce((sum, m) => sum + Number(m?.[1]?.replace(/,/g, '') || 0), 0)
    const buyNameMatch = /已购买(.+?)种子/.exec(buyMsgs[0] || '')
    if (buyNameMatch) {
      buyMsg = `已购买${buyNameMatch[1]}种子 x${buyCount}, 花费 ${buyGold.toLocaleString('zh-CN')} 金币`
    }
  }
  out.push({ log: { ...base(1), msg: buyMsg }, anchorTs: buyAnchor })

  // 种植种子：只有每轮都能解析出非空土地号列表时才合并，否则保留原始消息。
  const plantMsgs = pick(2).map(l => String(l?.msg ?? ''))
  const landNums: string[] = []
  let canMergePlant = plantMsgs.length > 0
  for (const m of plantMsgs) {
    const list = /\(([^)]+)\)/.exec(m)?.[1]
    const entries = list ? list.split(',').map(s => s.trim()).filter(Boolean) : []
    if (!entries.length) {
      canMergePlant = false
      break
    }
    landNums.push(...entries)
  }
  const total = landNums.length
  canMergePlant = canMergePlant && total > 0
  const plantMsg = canMergePlant
    ? `已在 ${total} 块地种植 (${landNums.join(',')})`
    : pickMsg(2)
  out.push({ log: { ...base(2), msg: plantMsg }, anchorTs: plantAnchor })

  // 最后的种植循环：只有种植数量解析成功时才同步改写「种植N」，避免伪造「种植0」。
  if (last && last !== harvest) {
    const lastMsg = String(last?.msg ?? '')
    const nextMsg = canMergePlant ? lastMsg.replace(/种植\d+/, `种植${total}`) : lastMsg
    out.push({ log: { ...last, msg: nextMsg }, anchorTs: cycleAnchor })
  }
  return out
}

export function mergeCycles(blocks: any[][]): any[] {
  if (!Array.isArray(blocks) || blocks.length === 0)
    return []
  return buildMergedCycleItems(blocks).map(item => item.log)
}

function collectCoveredIndices(logs: any[], blocks: any[][], from: number, to: number): Set<number> {
  const covered = new Set<number>()
  let cursor = from
  for (const block of blocks) {
    for (const entry of block) {
      const found = logs.indexOf(entry, cursor)
      const idx = found >= cursor && found < to ? found : logs.indexOf(entry, from)
      if (idx >= from && idx < to) {
        covered.add(idx)
        cursor = idx + 1
      }
    }
  }
  return covered
}

export function collapseCycles(logs: any[]): any[] {
  if (!Array.isArray(logs))
    return []
  const out: any[] = []
  let i = 0

  while (i < logs.length) {
    const first = findCycle(logs, i)
    if (!first) {
      out.push(logs[i])
      i++
      continue
    }

    const blocks = [first.logs]
    const firstStartTs = cycleTs(first.logs[0])
    let cursor = first.endIdx

    // 后续循环块之间只允许跨过「非循环日志」；一旦遇到无法聚合的循环事件行就停下，
    // 让该行交回外层按原始位置输出。
    while (cursor < logs.length) {
      if (cycleEventIndex(logs[cursor]) >= 0) {
        const next = findCycle(logs, cursor)
        if (next && cycleTs(next.logs[0]) - firstStartTs <= CYCLE_WINDOW_MS) {
          blocks.push(next.logs)
          cursor = next.endIdx
          continue
        }
        break
      }

      let probe = cursor
      while (probe < logs.length
        && cycleEventIndex(logs[probe]) < 0
        && cycleTs(logs[probe]) - firstStartTs <= CYCLE_WINDOW_MS) {
        probe++
      }
      if (probe < logs.length) {
        const next = findCycle(logs, probe)
        if (next && cycleTs(next.logs[0]) - firstStartTs <= CYCLE_WINDOW_MS) {
          cursor = probe
          continue
        }
      }
      break
    }

    // 被聚合跳过的非循环日志按时间顺序插回合并结果之间，不全部堆到最后。
    const covered = collectCoveredIndices(logs, blocks, i, cursor)
    const skipped: Array<{ log: any, ts: number, order: number }> = []
    for (let idx = i; idx < cursor; idx++) {
      if (!covered.has(idx))
        skipped.push({ log: logs[idx], ts: cycleTs(logs[idx]), order: idx })
    }
    skipped.sort((a, b) => (a.ts - b.ts) || (a.order - b.order))

    const mergedItems = buildMergedCycleItems(blocks)
    let lastAnchor = Number.NEGATIVE_INFINITY
    const anchors = mergedItems.map((item) => {
      const anchor = Math.max(lastAnchor, item.anchorTs)
      lastAnchor = anchor
      return anchor
    })

    let s = 0
    for (let m = 0; m < mergedItems.length; m++) {
      while (s < skipped.length && skipped[s]!.ts < anchors[m]!) {
        out.push(skipped[s]!.log)
        s++
      }
      out.push(mergedItems[m]!.log)
    }
    while (s < skipped.length) {
      out.push(skipped[s]!.log)
      s++
    }

    i = cursor
  }
  return out
}
