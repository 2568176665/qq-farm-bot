import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('牧场策略页的稀有商店设置只由自动化面板显示', () => {
  const view = readFileSync(new URL('../src/views/RanchStrategy.vue', import.meta.url), 'utf8')
  const form = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
  assert.match(view, /<AutomationSettingsForm\b[^>]*panel="strategy"/s)
  assert.match(view, /<AutomationSettingsForm\b[^>]*panel="automation"/s)
  assert.equal((form.match(/>稀有商店<\/h4>/g) || []).length, 1)
  assert.match(form, /<section\s+v-if="panel === 'automation'"[^>]*>\s*<h4[^>]*>稀有商店<\/h4>/)
})
