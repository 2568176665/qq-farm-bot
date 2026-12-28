import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const vue = require('vue')

const read = relative => readFileSync(new URL(`../src/${relative}`, import.meta.url), 'utf8')

function sharedHelpers() {
  return loadSource('components/ranch/ranch-shared.ts', {
    '@vueuse/core': { useNow: () => vue.ref(new Date()) },
    pinia: { storeToRefs: value => value },
    '@/stores/ranch': { useRanchStore: () => ({}) },
    '@/stores/account': { useAccountStore: () => ({}) },
    '@/stores/toast': { useToastStore: () => ({}) },
  })
}

test('canBucketFillMax uses remaining bucket capacity and per-item seconds, clamped by owned count', () => {
  const { CAN_BUCKET_CAPACITY, canBucketFillMax } = sharedHelpers()
  assert.equal(CAN_BUCKET_CAPACITY, 3_599_999)
  const normalCan = { count: 10, can: { feed_type: '无机罐头', speed_up_secs: 3600 } }
  const buckets = [
    { id: 7003, seconds: String(CAN_BUCKET_CAPACITY - 3600) },
    { id: 7004, seconds: String(CAN_BUCKET_CAPACITY - 2 * 3600) },
  ]
  assert.equal(canBucketFillMax(normalCan, buckets), 1)
  assert.equal(canBucketFillMax({ ...normalCan, count: 1 }, buckets), 1)

  const organicCan = { count: 10, can: { feed_type: '有机罐头', speed_up_secs: 14400 } }
  const organicBuckets = [{ id: 7004, seconds: String(CAN_BUCKET_CAPACITY - 2 * 14400 - 10) }]
  assert.equal(canBucketFillMax(organicCan, organicBuckets), 2, '有机罐头只按 7004 桶剩余秒数计算')
  assert.equal(canBucketFillMax(normalCan, [{ id: 7003, seconds: String(CAN_BUCKET_CAPACITY) }]), 0, '满桶可填数为 0')
})

test('shine label and dot color helpers format adult shine tiers', () => {
  const { shineColorClass, shineScoreLabel } = sharedHelpers()
  assert.equal(shineScoreLabel({ colorName: '黄金', tierName: '流光', score: 320 }), '黄金·流光 320')
  assert.equal(shineScoreLabel({ colorName: '黑晶', tierName: '微光', score: 0 }), '黑晶·微光')
  assert.equal(shineScoreLabel(null), '')
  assert.equal(shineColorClass(1), 'bg-amber-400')
  assert.equal(shineColorClass(5), 'bg-gray-800')
  assert.equal(shineColorClass(99), 'bg-gray-400')
})

test('RanchBagPanel wires useCan fillable default and shine badge next to giant badge', () => {
  const panel = read('components/ranch/RanchBagPanel.vue')
  assert.match(panel, /if \(activeAction\.value\?\.key === 'useCan'\)\s*\n\s*return canBucketFillMax\(item, state\.value\?\.buckets\)/)
  assert.match(panel, /:default-count="activeMax"/)
  assert.match(panel, /:label="activeAction\?\.key === 'useCan' \? '添加数量' : '数量'"/)
  assert.match(panel, /v-if="item\.giantCub" class="is-giant">巨大<\/span>\s*<span\s+v-if="item\.shine"/)
  assert.match(panel, /成色 \{\{ shineScoreLabel\(item\.shine\) \}\}/)
  assert.match(panel, /:class="shineColorClass\(item\.shine\.colorId\)"/)
})

test('RanchAmountDialog supports custom label and clamped defaultCount on open', () => {
  const dialog = read('components/ranch/RanchAmountDialog.vue')
  assert.match(dialog, /label\?: string/)
  assert.match(dialog, /defaultCount\?: number/)
  assert.match(dialog, /const wanted = Math\.floor\(Number\(props\.defaultCount\) \|\| 1\)\s*\n\s*count\.value = Math\.max\(1, Math\.min\(limit\.value, wanted\)\)/)
  assert.match(dialog, /<label :for="quantityId">\{\{ label \}\}<\/label>/)
})

test('RanchFriendsPanel shows bigFarmLevel badge and settings expose new switches and max interval', () => {
  const panel = read('components/ranch/RanchFriendsPanel.vue')
  assert.match(panel, /<template #name-extra>/)
  assert.match(panel, /v-if="Number\(entry\.friend\.bigFarmLevel\) > 0"/)
  assert.match(panel, /牧场 Lv\.\{\{ entry\.friend\.bigFarmLevel \}\}/)

  const form = read('components/settings/AutomationSettingsForm.vue')
  for (const key of ['ranch_market_pinecone_gold', 'ranch_open_shiny_gift', 'open_companion_gift', 'ranch_check_max_minutes']) {
    assert.ok(form.includes(key), `AutomationSettingsForm 缺少 ${key}`)
  }
  assert.match(form, /每日抚摸按好友牧场等级从高到低/)
})
