import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const { planMissingSeeds, purchaseMissingSeeds } = loadSource('utils/illustrated-purchase.ts')

test('plans missing seeds by price, preserving order for ties and explaining unavailable items', () => {
  const seed = (name, price, extra = {}) => ({ name, shopSeed: { goodsId: 1, price, ...extra } })
  const plan = planMissingSeeds([seed('贵', 20), seed('已收藏', 1, {}), seed('便宜', 5), seed('同价', 5), seed('限购', 1, { remainingPurchaseCount: 0 }), { name: '无商品' }].map((item) => item.name === '已收藏' ? { ...item, unlocked: true } : item))
  assert.deepEqual(plan.available.map(item => item.name), ['便宜', '同价', '贵'])
  assert.deepEqual(plan.unavailable, [{ name: '限购', reason: '已达限购' }, { name: '无商品', reason: '商店无此种子' }])
})

test('continues after failures and stops when account changes', async () => {
  const items = ['甲', '乙', '丙'].map(name => ({ name }))
  const calls = []
  const results = await purchaseMissingSeeds(items, async (item) => {
    calls.push(item.name)
    if (item.name === '乙') throw new Error('余额不足')
  }, () => true)
  assert.deepEqual(calls, ['甲', '乙', '丙'])
  assert.deepEqual(results.map(item => item.reason), ['', '余额不足', ''])
  let active = true
  const stopped = await purchaseMissingSeeds(items, async () => { active = false }, () => active)
  assert.deepEqual(stopped, [])
})

test('reports per-item progress via onProgress', async () => {
  const items = ['甲', '乙', '丙'].map(name => ({ name }))
  const events = []
  await purchaseMissingSeeds(items, async () => {}, () => true, {
    onProgress: progress => events.push({ ...progress }),
  })
  const beforeAttempts = events.filter(e => e.currentName).slice(0, 3)
  assert.deepEqual(beforeAttempts, [
    { done: 1, total: 3, currentName: '甲' },
    { done: 2, total: 3, currentName: '乙' },
    { done: 3, total: 3, currentName: '丙' },
  ])
  assert.ok(events.every(e => e.total === 3))
})

test('shouldCancel stops before sending subsequent purchase requests', async () => {
  const items = ['甲', '乙', '丙', '丁'].map(name => ({ name }))
  let cancelled = false
  const calls = []
  const results = await purchaseMissingSeeds(items, async (item) => {
    calls.push(item.name)
    if (item.name === '乙')
      cancelled = true
  }, () => true, { shouldCancel: () => cancelled })
  assert.deepEqual(calls, ['甲', '乙'], '取消后不应再发起后续商品请求')
  assert.deepEqual(results.map(item => item.name), ['甲', '乙'], '已发出的在途请求结果保留，未发送的请求不伪造结果')
})
