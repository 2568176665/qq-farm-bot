import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const { collapseCycles, findCycle, mergeCycles, isCycleMergeableStep } = loadSource('utils/log-cycle.ts')

const BASE_TS = Date.parse('2026-12-24T08:00:00.000Z')
let idSeed = 0

function logAt(event, msg, seconds, metaExtra = {}, topExtra = {}) {
  const ts = BASE_TS + seconds * 1000
  return {
    id: ++idSeed,
    ts,
    time: new Date(ts).toISOString(),
    tag: '农场',
    msg,
    meta: { module: 'farm', event, ...metaExtra },
    ...topExtra,
  }
}

function makeCycle(startSec, { lands = [1], buyUnits = 2, result = 'ok' } = {}) {
  return [
    logAt('选择种子', '选择种子: 草莓种子 (1001) 价格=10金币', startSec, { result }),
    logAt('购买种子', `已购买草莓种子 x${buyUnits}, 花费 ${buyUnits * 10} 金币`, startSec + 1, { result }),
    logAt('种植种子', `已在 ${lands.length} 块地种植 (${lands.join(',')})`, startSec + 2, { result }),
    logAt('农场循环', `本轮种植${lands.length}块地`, startSec + 3, { result }),
  ]
}

test('正常连续循环块合并为汇总行且不改写输入', () => {
  const block1 = makeCycle(0, { lands: [1, 2], buyUnits: 2 })
  const block2 = makeCycle(10, { lands: [3, 4], buyUnits: 3 })
  const input = [...block1, ...block2]
  const snapshot = input.map(item => ({ ...item }))

  const out = collapseCycles(input)
  assert.equal(out.length, 4)
  assert.equal(out[0].msg, '选择种子: 草莓种子 (1001) 价格=10金币')
  assert.match(out[1].msg, /已购买草莓种子 x5, 花费 50 金币/)
  assert.ok(out[2].msg.startsWith('已在 4 块地种植 ('))
  assert.match(out[3].msg, /种植4/)
  // 输入不被原地修改
  assert.deepEqual(input, snapshot)
  assert.equal(input.length, 8)

  // findCycle / mergeCycles 纯函数接口可用
  const found = findCycle(input, 0)
  assert.equal(found.logs.length, 4)
  assert.equal(found.endIdx, 4)
  assert.equal(mergeCycles([block1, block2]).length, 4)
})

test('meta.result 为空且非 warn/error 的步骤可合并，level warn/error 不可合并', () => {
  const cleanNoResult = [
    logAt('选择种子', '选种子', 0),
    logAt('购买种子', '已购买番茄种子 x2, 花费 20 金币', 1),
    logAt('种植种子', '已在 1 块地种植 (9)', 2),
    logAt('农场循环', '种植1完成', 3),
  ]
  assert.equal(collapseCycles(cleanNoResult).length, 4)
  assert.equal(isCycleMergeableStep(cleanNoResult[0]), true)

  for (const bad of [
    logAt('购买种子', '已购买番茄种子 x2, 花费 20 金币', 1, { result: 'purchase_uncertain' }, { isWarn: true }),
    logAt('购买种子', '已购买番茄种子 x2, 花费 20 金币', 1, { result: 'error' }),
    logAt('购买种子', '已购买番茄种子 x2, 花费 20 金币', 1, { result: 'failed' }),
    logAt('购买种子', '已购买番茄种子 x2, 花费 20 金币', 1, {}, { level: 'warn' }),
    logAt('购买种子', '已购买番茄种子 x2, 花费 20 金币', 1, { result: '' }, { level: 'error' }),
  ]) {
    assert.equal(isCycleMergeableStep(bad), false)
    const input = [
      ...makeCycle(0).slice(0, 1),
      bad,
      ...makeCycle(0).slice(2),
    ]
    const out = collapseCycles(input)
    assert.ok(out.includes(bad), '异常步骤必须原对象保留')
    assert.ok(!out.some(l => /x0|0 块地/.test(String(l.msg))), '不得产生 x0 / 0 块地假文案')
  }
})

test('夹在两轮正常循环之间的 purchase_uncertain 块原顺序保留，不被后续正常循环吞并', () => {
  const first = makeCycle(0, { lands: [1] })
  const uncertainBuy = logAt('购买种子', '草莓种子 购买结果不确定，停止后续购买: timeout', 11, { result: 'purchase_uncertain' }, { tag: '仓库', isWarn: true, level: 'warn' })
  const failedBlock = [
    logAt('选择种子', '选择种子: 草莓种子 (1001) 价格=10金币', 10, { result: 'ok' }),
    uncertainBuy,
    logAt('种植种子', '已在 1 块地种植 (5)', 12, { result: 'ok' }),
    logAt('农场循环', '本轮种植1块地', 13, { result: 'ok' }),
  ]
  const third = makeCycle(20, { lands: [6] })
  const input = [...first, ...failedBlock, ...third]
  const out = collapseCycles(input)

  const positions = failedBlock.map(item => out.indexOf(item))
  for (const pos of positions)
    assert.ok(pos >= 0, '异常块原始日志必须按原引用保留')
  assert.ok(positions[0] >= 4, '第一轮正常循环先合并输出')
  assert.deepEqual(positions, [positions[0], positions[0] + 1, positions[0] + 2, positions[0] + 3], '异常块原样连续按序保留')
  assert.equal(out.some(l => l !== uncertainBuy && String(l.msg).includes('购买结果不确定')), false)
  // 后续第三轮仍可独立合并成「已购买…x2」，异常块本身绝不被改写
  assert.ok(out.some(l => String(l.msg).includes('已购买草莓种子 x2')))
  assert.ok(!out.some(l => /x0|0 块地/.test(String(l.msg))))
})

test('合并块之间与块内的非循环日志按时间顺序插回，尾部非循环日志不被吞进聚合区', () => {
  const b1 = makeCycle(0, { lands: [1] })
  const b2 = makeCycle(10, { lands: [2] })
  const innerA = logAt('task_scan', '中间任务日志A', 5)
  const innerB = logAt('task_scan', '块2内非循环日志B', 11.5)
  const tail = logAt('task_scan', '很久以后的尾部日志', 600)
  const input = [...b1, innerA, ...b2.slice(0, 2), innerB, ...b2.slice(2), tail]
  // 按 ts 升序（与面板一致）
  input.sort((a, b) => a.ts - b.ts)

  const out = collapseCycles(input)
  for (const item of [innerA, innerB, tail])
    assert.ok(out.includes(item), '非循环日志原对象保留')

  const idxA = out.indexOf(innerA)
  const idxB = out.indexOf(innerB)
  const idxTail = out.indexOf(tail)
  assert.ok(idxA < idxB && idxB < idxTail, '穿插日志保持原始时间顺序')

  const mergedBuy = out.find(l => String(l.msg).includes('已购买草莓种子 x4'))
  const mergedPlant = out.find(l => String(l.msg).includes('已在 2 块地种植 (1,2)'))
  assert.ok(mergedBuy && mergedPlant, `两轮已正常合并：${JSON.stringify(out.map(l => l.msg))}`)
  assert.ok(idxA < out.indexOf(mergedBuy), '块间日志A穿插在合并购买行之前而非全部堆到最后')
  assert.ok(idxB > out.indexOf(mergedBuy) && idxB < out.indexOf(mergedPlant), '日志B穿插在购买与种植汇总之间')
  assert.equal(idxTail, out.length - 1, '窗口外的尾部日志保持在末尾原位置')
})

test('数量或土地号解析不出时保留原始文案，不伪造 x0、0 块地或 种植0', () => {
  const block1 = [
    logAt('选择种子', '选择种子: 草莓种子', 0, { result: 'ok' }),
    logAt('购买种子', '已购买草莓种子若干（未返回数量）', 1, { result: 'ok' }),
    logAt('种植种子', '已在若干地块种植', 2, { result: 'ok' }),
    logAt('农场循环', '本轮种植3完成', 3, { result: 'ok' }),
  ]
  const block2 = [
    logAt('选择种子', '选择种子: 草莓种子', 10, { result: 'ok' }),
    logAt('购买种子', '已购买草莓种子若干（未返回数量）', 11, { result: 'ok' }),
    logAt('种植种子', '已在若干地块种植', 12, { result: 'ok' }),
    logAt('农场循环', '本轮种植3完成', 13, { result: 'ok' }),
  ]
  const out = collapseCycles([...block1, ...block2])
  assert.ok(out.some(l => l.msg === block1[1].msg), '购买行保留原始消息')
  assert.ok(out.some(l => l.msg === block1[2].msg), '种植行保留原始消息')
  assert.ok(out.every(l => !/x0|0 块地|种植0/.test(String(l.msg))))
})

test('超出 60 秒窗口或不完整循环不合并', () => {
  const b1 = makeCycle(0)
  const b2 = makeCycle(120)
  assert.equal(collapseCycles([...b1, ...b2]).length, 8)
  assert.equal(collapseCycles(b1.slice(0, 3)).length, 3)
})
