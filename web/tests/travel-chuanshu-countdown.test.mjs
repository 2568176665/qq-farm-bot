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
