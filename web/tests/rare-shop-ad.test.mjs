import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'

function read(relative) {
  return readFileSync(new URL(relative, import.meta.url), 'utf8')
}

test('稀有商店广告刷新按 ad_unit_id 能力显隐，不用 ad_remaining 猜剩余次数', () => {
  const panel = read('../src/components/commerce/RareShopPanel.vue')
  const store = read('../src/stores/commerce.ts')
  const service = read('../../core/src/services/commerce.ts')
  assert.match(service, /adSupported: info\.adSupported === true/)
  assert.match(store, /adSupported: boolean/)
  assert.match(panel, /v-if="adSupported"/)
  assert.match(panel, /:disabled="!currentAccountId \|\| !rare \|\| rareRefreshing"/)
  assert.doesNotMatch(panel, /adRemaining <= 0/)
  assert.doesNotMatch(panel, /广告刷新次数/)
})
