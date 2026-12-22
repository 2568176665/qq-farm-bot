import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

const read = relative => readFileSync(new URL(relative, import.meta.url), 'utf8')

test('宠物页购买按钮只对未拥有、无可激活卡片且可购买的商品显示', () => {
  const panel = read('../src/components/PetPanel.vue')
  assert.match(panel, /const PET_CARD_CURRENCY_IDS = new Set\(\[1001, 1005\]\)/)
  assert.match(panel, /!pet\.owned && !pet\.activatable && dog\.unlocked/)
  assert.match(panel, /PET_CARD_CURRENCY_IDS\.has\(dog\.priceId\)/)
  assert.match(panel, /dog\.limitCount > 0 && dog\.bought >= dog\.limitCount/)
  assert.match(panel, /if \(pet\.activatable\)\s*\n\s*return '背包已有宠物卡'/)
  assert.match(panel, /v-if="canBuyShopDog\(pet\)"/)
  assert.match(panel, /shopDogHint\(pet\)/)
  assert.match(panel, /commerceStore\.buyShopGoods\(id, 3, g, count\)/)
})
