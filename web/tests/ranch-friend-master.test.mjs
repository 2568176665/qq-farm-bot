import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = relative => fs.readFileSync(path.join(ROOT, relative), 'utf8')

test('好友牧场总开关接入设置页与 store 类型，子动作受总开关禁用', () => {
  const form = read('web/src/components/settings/AutomationSettingsForm.vue')
  const store = read('web/src/stores/setting.ts')
  const settings = read('web/src/views/Settings.vue')

  assert.match(store, /ranch_friend_enabled\?:\s*boolean/)
  assert.match(form, /v-model="settings\.automation\.ranch_friend_enabled"/)
  assert.match(form, /:disabled="!settings\.automation\.ranch_friend_enabled"/)
  assert.match(settings, /savedAutomation\.ranch_friend_enabled !== 'boolean'/)
})
