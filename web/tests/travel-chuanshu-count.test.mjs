import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const source = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('明信片册显示每张卡的持有张数', () => {
  const travel = source('core/src/services/activity-center/travel.ts')
  const panel = source('web/src/components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue')
  const store = source('web/src/stores/travel.ts')
  assert.match(travel, /const count = num\(row\?\.count\)/)
  assert.match(travel, /counts\.set\(id, count\)/)
  assert.match(travel, /cardDto\(id, owned, cardCount\(id\)/)
  assert.match(store, /持有张数（卡册 count）/)
  assert.match(panel, /v-if="card\.count > 0" class="card__count"/)
  assert.match(panel, /pickedCard\.count \}\} 张/)
})

test('结伴出发（受邀方）豁免食物必选，只要求选狗', () => {
  const trip = source('web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue')
  assert.match(trip, /const joined = computed\(\(\) => !!props\.companion\?\.uid\)/)
  assert.match(trip, /if \(joined\.value \|\| !foodId\.value \|\| foodUsableNow\.value\)/)
  assert.match(trip, /\(!joined(?:\.value)? && !foodUsableNow\)/)
})
