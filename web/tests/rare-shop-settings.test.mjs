import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'

test('牧场策略页的稀有商店设置只由自动化面板显示', () => {
  const view = readFileSync(new URL('../src/views/RanchStrategy.vue', import.meta.url), 'utf8')
  const form = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
  assert.match(view, /<AutomationSettingsForm\b[^>]*panel="strategy"/s)
  assert.match(view, /<AutomationSettingsForm\b[^>]*panel="automation"/s)
  assert.equal((form.match(/>\s*稀有商店\s*<\/h4>/g) || []).length, 1)
  assert.match(form, /<section\s+v-if="panel === 'automation'"[^>]*>[\s\S]*?<h4[^>]*>\s*稀有商店\s*<\/h4>/)
})

test('稀有商店自动化不再提供钻石自动购买开关', () => {
  const form = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(form, /rare_shop_allow_diamond|允许钻石/)
  assert.match(form, /仅支持金币自动购买/)
})

test('牧场保存包含稀有商店设置且排除农场设置', () => {
  const view = readFileSync(new URL('../src/views/RanchStrategy.vue', import.meta.url), 'utf8')
  const match = view.match(/function ranchAutomationOnly\([\s\S]*?\n\}/)
  assert.ok(match)
  const ts = createRequire(import.meta.url)('typescript')
  const js = ts.transpile(match[0], { target: ts.ScriptTarget.ES2022 })
  const filter = vm.runInThisContext(`(${js.trim()})`)
  assert.deepEqual(filter({ ranch_buy: true, rare_shop_auto_refresh: true, rare_shop_execute_time: '09:30', friend: true }),
    { ranch_buy: true, rare_shop_auto_refresh: true, rare_shop_execute_time: '09:30' })
})
