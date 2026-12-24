import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('牧场商店「购买后自动放养」开关：切 tab / 刷新后按账号隔离保留', () => {
  const panel = read('web/src/components/ranch/RanchMallPanel.vue')
  const view = read('web/src/views/Ranch.vue')

  assert.ok(/component :is="current\.panel"[\s\S]*?:key=/.test(view), '牧场页按 tab key 重建面板，组件内状态会丢失')
  assert.ok(!panel.includes("useStorage('ranch_auto_place', false)"), '不能再使用全账号共用的 ranch_auto_place 单键')
  assert.ok(panel.includes('`ranch_auto_place_${accountId}`'), 'autoPlace localStorage key 必须包含当前账号 id')
  assert.ok(panel.includes('localStorage.setItem(autoPlaceStorageKey(accountId)'), 'autoPlace 需持久化到本账号 localStorage')
  assert.ok(panel.includes('localStorage.getItem(autoPlaceStorageKey(accountId))'), 'autoPlace 需从本账号 localStorage 读取')
  assert.ok(panel.includes('watch(currentAccountId,'), '切账号时必须重新读取对应账号的 autoPlace 偏好')
  assert.ok(!panel.includes('const autoPlace = ref(false)'), 'autoPlace 初始值不能只写死 false')
  assert.ok(panel.includes('autoPlace: place'), '购买请求未携带 autoPlace')
  assert.ok(panel.includes('v-model="autoPlace"'), '开关未绑定 autoPlace')
})
