import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')

function makeStore(replies) {
  const pinia = createPinia()
  const account = { currentAccountId: '1' }
  let calls = 0
  const api = { get: async () => ({ data: replies[Math.min(calls++, replies.length - 1)] }) }
  const imports = { '@/api': { __esModule: true, default: api }, '@/stores/account': { useAccountStore: () => account } }
  const loaded = loadSource('stores/bag.ts', imports)
  return { store: loaded.useBagStore(pinia), account, calls: () => calls, close: () => disposePinia(pinia) }
}

test('背包繁忙时重试一次并读取成功', async () => {
  const fixture = makeStore([{ ok: false, code: 'AUTOMATION_LOCK_WAIT_TIMEOUT' }, { ok: true, data: { items: [{ id: 3 }] } }])
  try {
    await fixture.store.fetchBag('1')
    assert.equal(fixture.calls(), 2)
    assert.equal(fixture.store.items[0].id, 3)
  } finally { fixture.close() }
})

test('连续繁忙保留已有背包，切换账号后不再重试', async () => {
  const fixture = makeStore([{ ok: true, data: { items: [{ id: 3 }] } }, { ok: false, code: 'AUTOMATION_LOCK_WAIT_TIMEOUT' }])
  try {
    await fixture.store.fetchBag('1')
    await fixture.store.fetchBag('1')
    assert.equal(fixture.store.items[0].id, 3)
    const pending = fixture.store.fetchBag('1')
    fixture.account.currentAccountId = '2'
    await pending
    assert.equal(fixture.calls(), 4)
  } finally { fixture.close() }
})
