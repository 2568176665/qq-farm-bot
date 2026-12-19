import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { reactive } from 'vue'
import { loadSource } from './load-source.mjs'

const { createPinia, disposePinia } = createRequire(import.meta.url)('pinia')

test('黑名单切换账号立即清空，旧请求和失败写入不能覆盖当前列表或报告成功', async (t) => {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const account = reactive({ currentAccountId: 'a' })
  const calls = []
  const request = (...args) => new Promise(resolve => calls.push({
    args, finish: (data, ok = true) => resolve({ data: { ok, data } }),
  }))
  const { usePlantBlacklistStore } = loadSource('stores/plant-blacklist.ts', {
    '@/api': { __esModule: true, default: { get: request, post: request, delete: request } },
    './account': { useAccountStore: () => account },
  })
  const store = usePlantBlacklistStore(pinia)
  const initial = store.fetchBlacklist()
  calls[0].finish([1])
  await initial
  assert.deepEqual(store.blacklist, [1])
  const pending = store.clearBlacklist()
  account.currentAccountId = 'b'
  assert.deepEqual(store.blacklist, [])
  const old = store.fetchBlacklist()
  account.currentAccountId = 'a'
  const current = store.fetchBlacklist()
  calls[2].finish([2])
  await old
  assert.equal(store.loading, true)
  calls[3].finish([3])
  await current
  calls[1].finish([])
  assert.equal(await pending, false)
  assert.deepEqual(store.blacklist, [3])
  const batch = store.addAllToBlacklist([4])
  assert.deepEqual(calls[4].args, ['/api/plant-blacklist/batch', { seedIds: [4] }, { headers: { 'x-account-id': 'a' } }])
  calls[4].finish([], false)
  assert.equal(await batch, false)
  assert.deepEqual(store.blacklist, [3])
  const remove = store.removeFromBlacklist(3)
  calls[5].finish([])
  assert.equal(await remove, true)
  assert.deepEqual(store.blacklist, [])
  account.currentAccountId = ''
  assert.equal(await store.addToBlacklist(1), false)
  assert.equal(calls.length, 6)
})
