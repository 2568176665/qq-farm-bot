import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

test('牧场概览合并同账号在途读取，换号后忽略旧响应', async (t) => {
  let account = 'a'
  const requests = []
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => account } })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  const store = loadSource('stores/ranch.ts', {
    'pinia': { defineStore: (_, setup) => setup },
    '@/api': { get: () => new Promise(resolve => requests.push(resolve)) },
  }).useRanchStore()
  const a = store.load(account, 'overview')
  const duplicate = store.load(account, 'overview')
  account = 'b'
  const b = store.load(account, 'overview')
  assert.equal(requests.length, 2)
  requests[1]({ data: { ok: true, data: { cachedAt: 123 } } })
  await b
  requests[0]({ data: { ok: true, data: { cachedAt: 456 } } })
  await Promise.all([a, duplicate])
  assert.equal(store.receivedAt.value, 123)
})
