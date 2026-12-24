import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

test('休息倒计时基准只跟 serverTime 走，分区刷新不重置', () => {
  const trip = fs.readFileSync(path.join(ROOT, 'web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue'), 'utf8')
  assert.match(trip, /watch\(\(\) => props\.activity\?\.serverTime,/)
  assert.doesNotMatch(trip, /watch\(\(\) => props\.activity, \(\) =>/)
  assert.match(trip, /props\.activity\?\.serverTime \?\? 0\) \+ tickSinceLoad\.value/)
})

test('旅行归家倒计时跨零自动通知刷新，归零同步期有明确提示', () => {
  const trip = fs.readFileSync(path.join(ROOT, 'web/src/components/activity/gameplays/chuanshu/ChuanshuTripTab.vue'), 'utf8')
  assert.match(trip, /watch\(remaining, \(next, prev\) => \{/)
  assert.match(trip, /if \(prev > 0 && next <= 0\)\s+triggerReturnRefresh\(\)/)
  assert.match(trip, /emit\('refresh'\)/)
  assert.ok(trip.includes('即将归家，正在同步状态…'))
})
