import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { groupIllustrated, layerOf, rarityFromSort, rarityOf, searchIllustrated } from '../src/utils/illustrated.ts'

const view = readFileSync(new URL('../src/components/IllustratedPanel.vue', import.meta.url), 'utf8')

test('品质档从 sort 高位与后端 rarity 解析，缺失时回落', () => {
  assert.equal(rarityFromSort(10011), 1)
  assert.equal(rarityFromSort(40001), 4)
  assert.equal(rarityFromSort(999), 0)
  assert.equal(rarityOf({ seedId: 1, name: 'a', unlocked: true, rewardCategory: 3, sort: 10011 }), 3)
  assert.equal(rarityOf({ seedId: 1, name: 'a', unlocked: true, rewardCategory: 0, sort: 30001 }), 3)
})

test('层级只认协议 layer，缺失归入其他', () => {
  assert.equal(layerOf({ seedId: 1, name: 'a', unlocked: true, cropCategory: 34, sort: 10335 }), 34)
  assert.equal(layerOf({ seedId: 1, name: 'a', unlocked: true, sort: 10335 }), 0)
})

test('品质/层级分组不丢条不重排序，并统计收录数', () => {
  const items = [
    { seedId: 1, name: '白萝卜', unlocked: true, sort: 10011, cropCategory: 1 },
    { seedId: 2, name: '风信子', unlocked: false, sort: 20001, cropCategory: 1 },
    { seedId: 3, name: '昙花', unlocked: false, sort: 30001, cropCategory: 2 },
  ]
  const byRarity = groupIllustrated(items, 'rarity')
  assert.deepEqual(byRarity.map(group => group.key), ['rarity-1', 'rarity-2', 'rarity-3'])
  assert.equal(byRarity.flatMap(group => group.items).length, items.length)
  assert.equal(byRarity[0].unlocked, 1)
  const byLayer = groupIllustrated(items, 'layer')
  assert.deepEqual(byLayer.map(group => group.key), ['layer-1', 'layer-2'])
  assert.equal(byLayer[0].total, 2)
})

test('检索命中名称与编号，编号支持部分匹配', () => {
  const items = [
    { seedId: 20002, name: '白萝卜', unlocked: true },
    { seedId: 41032, name: '琉璃宝荷', unlocked: false },
  ]
  assert.equal(searchIllustrated(items, '萝卜').length, 1)
  assert.equal(searchIllustrated(items, '4103').length, 1)
  assert.equal(searchIllustrated(items, '  ').length, 2)
  assert.equal(searchIllustrated(items, '不存在').length, 0)
})

test('图鉴面板接入品质/层级分组与编号检索', () => {
  assert.match(view, /groupIllustrated\(items\.value, groupMode\.value\)/)
  assert.match(view, /searchIllustrated\(\[item\], query\.value\)/)
  assert.match(view, /v-model:filter="filter"/)
  assert.match(view, /role="group" aria-label="图鉴分组方式"/)
})
