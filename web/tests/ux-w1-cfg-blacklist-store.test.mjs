import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { reactive } from 'vue'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')

test('plant-blacklist store 暴露 error/loaded：失败保留旧列表并写错误，成功同步清空错误', async (t) => {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const account = reactive({ currentAccountId: 'a' })
  const calls = []
  const api = {
    get: (...args) => new Promise((resolve, reject) => calls.push({ args, resolve, reject })),
    post: (...args) => new Promise((resolve, reject) => calls.push({ args, resolve, reject })),
    delete: (...args) => new Promise((resolve, reject) => calls.push({ args, resolve, reject })),
  }
  const { usePlantBlacklistStore } = loadSource('stores/plant-blacklist.ts', {
    '@/api': { __esModule: true, default: api },
    './account': { useAccountStore: () => account },
  })
  const store = usePlantBlacklistStore(pinia)
  assert.equal(store.loaded, false)
  assert.equal(store.error, '')

  const initial = store.fetchBlacklist()
  assert.equal(store.loading, true)
  calls[0].resolve({ data: { ok: true, data: [5, 6] } })
  assert.equal(await initial, true)
  assert.deepEqual(store.blacklist, [5, 6])
  assert.equal(store.loaded, true)
  assert.equal(store.error, '')

  const failedOk = store.fetchBlacklist()
  calls[1].resolve({ data: { ok: false, data: [], error: '服务端拒绝读取' } })
  assert.equal(await failedOk, false)
  assert.deepEqual(store.blacklist, [5, 6])
  assert.equal(store.error, '服务端拒绝读取')
  assert.equal(store.loading, false)

  const failedThrow = store.fetchBlacklist()
  calls[2].reject(new Error('网络连接中断'))
  assert.equal(await failedThrow, false)
  assert.deepEqual(store.blacklist, [5, 6])
  assert.match(store.error, /网络连接中断/)

  account.currentAccountId = 'b'
  assert.deepEqual(store.blacklist, [])
  assert.equal(store.error, '')
  assert.equal(store.loaded, false)
  assert.equal(store.loading, false)
})
