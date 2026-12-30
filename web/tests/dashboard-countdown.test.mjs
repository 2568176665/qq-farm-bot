import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import ts from 'typescript'

test('同步巡查状态不额外扣秒或累加在线时间，定时刷新按实际经过时间计算', () => {
  const source = fs.readFileSync(new URL('../src/views/Dashboard.vue', import.meta.url), 'utf8')
  const script = source.slice(source.indexOf('const nextFarmCheck'), source.indexOf('const manualFriendAction'))
    + source.slice(source.indexOf('function updateCountdowns'), source.indexOf('watch(() => status.value?.uptime'))
  let now = 10000
  const status = { value: { connection: { connected: true }, nextChecks: { farmRemainSec: 20, friendRemainSec: 30 } } }
  const run = new Function('ref', 'watch', 'status', 'formatDuration', 'Date', ts.transpile(script, { target: ts.ScriptTarget.ES2022 })
    + ';return { updateCountdowns, nextFarmCheck, nextFriendCheck, localUptime }')
  const view = run(value => ({ value }), (get, cb) => { cb(get()); cb(get()) }, status, String, { now: () => now })
  assert.equal(view.nextFarmCheck.value, '20')
  assert.equal(view.localUptime.value, 0)
  now += 4000
  view.updateCountdowns()
  assert.equal(view.nextFarmCheck.value, '16')
  assert.equal(view.nextFriendCheck.value, '26')
})
