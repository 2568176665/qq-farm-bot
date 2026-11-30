import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
const require = createRequire(import.meta.url)
const ts = require('typescript')
const source = readFileSync(new URL('../src/utils/illustrated-purchase.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const module = { exports: {} }
new Function('require', 'module', 'exports', outputText)(require, module, module.exports)
const { planMissingSeeds, purchaseMissingSeeds } = module.exports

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
