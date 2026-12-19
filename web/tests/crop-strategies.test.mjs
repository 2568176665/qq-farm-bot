import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const { summarizeCrops } = loadSource('utils/crop-strategies.ts')

test('每种策略都与原先的稳定排序一致，覆盖同分、缺失值、负收益和未解锁等级', () => {
  const crops = Array.from({ length: 300 }, (_, i) => ({
    id: i, level: i % 13 ? i % 280 + 1 : null,
    expPerHour: i % 11, profitPerHour: -(i % 17) - 1,
    normalFertilizerExpPerHour: i % 4 ? i : undefined,
    normalFertilizerProfitPerHour: Number.NaN,
  }))
  const metrics = ['expPerHour', 'profitPerHour', 'normalFertilizerExpPerHour', 'normalFertilizerProfitPerHour', 'level']
  assert.ok(summarizeCrops([], 10).results.every(row => row.best === undefined))
  for (let level = 1; level <= 280; level++) {
    const available = crops.filter(row => row.level == null || row.level <= level)
    const { results, count } = summarizeCrops(crops, level)
    assert.equal(count, available.length)
    assert.deepEqual(results.map(row => row.metric), metrics)
    for (const { metric, best } of results) {
      const score = row => metric === 'level' ? row.level ?? -1 : Number.isFinite(row[metric]) ? row[metric] : -Infinity
      assert.equal(best, available.toSorted((a, b) => score(b) - score(a))[0])
    }
  }
})
