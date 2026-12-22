import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
// This repository runs its tests with Node's built-in runner.
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, setActivePinia } = require('pinia')

function harness(t, api) {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => pinia.$dispose?.())
  const { useFarmStore } = loadSource('stores/farm.ts', {
    '@/api': {
      __esModule: true,
      default: api,
      getApiErrorMessage: (value, fallback) => value?.error || value?.message || fallback,
      normalizeApiErrorMessage: value => value,
    },
  })
  return { store: useFarmStore(pinia) }
}

test('账号启动窗口内种子读取失败不会泄漏为未处理异常并保留已有列表', async (t) => {
  const originalError = console.error
  console.error = () => {}
  t.after(() => { console.error = originalError })
  let fail = false
  const { store } = harness(t, {
    get: async (url) => {
      if (fail)
        throw new Error('Request failed with status code 500')
      return { data: { ok: true, data: url === '/api/seeds' ? [{ seedId: 1001, name: '白萝卜种子' }] : [] } }
    },
  })
  await store.fetchSeeds('1')
  fail = true
  await assert.doesNotReject(store.fetchSeeds('1'))
  assert.equal(store.seeds.length, 1)
  assert.equal(store.seeds[0].seedId, 1001)
})

test('连接就绪后种子数据恢复正常写入', async (t) => {
  const { store } = harness(t, {
    get: async () => ({ data: { ok: true, data: [{ seedId: 1001, name: '白萝卜种子' }] } }),
  })
  await store.fetchSeeds('1')
  assert.equal(store.seeds[0].seedId, 1001)
})
