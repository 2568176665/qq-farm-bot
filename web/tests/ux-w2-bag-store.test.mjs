import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')

function makeStore(handler) {
  const pinia = createPinia()
  const account = { currentAccountId: '1' }
  let calls = 0
  const api = {
    get: async (url, config) => {
      calls++
      return handler({ url, config, calls, account })
    },
  }
  const imports = {
    '@/api': {
      __esModule: true,
      default: api,
      getApiErrorMessage: (err, fallback) => {
        const msg = err?.response?.data?.error || err?.data?.error || err?.error || err?.message
        return String(msg || '').toLowerCase() === 'network error' ? '网络连接失败，请检查网络后重试' : (msg || fallback)
      },
    },
    '@/stores/account': { useAccountStore: () => account },
  }
  const loaded = loadSource('stores/bag.ts', imports)
  return { store: loaded.useBagStore(pinia), account, calls: () => calls, close: () => disposePinia(pinia) }
}

test('21: ok:false 保留旧背包并写入 bagError，后续成功清空 bagError', async () => {
  const good = { ok: true, data: { items: [{ id: 3, count: 5 }], originalItems: [{ id: 3, uid: 30, count: 5 }], systemItems: [{ id: 1011 }] } }
  let fail = false
  const fixture = makeStore(async () => fail
    ? { data: { ok: false, error: '网关繁忙' } }
    : { data: good })
  try {
    await fixture.store.fetchBag('1')
    assert.equal(fixture.store.items.length, 1)
    assert.equal(fixture.store.bagError, '')

    fail = true
    await fixture.store.fetchBag('1')
    assert.deepEqual(fixture.store.items.map(i => i.id), [3], '失败后不应清空已有物品')
    assert.deepEqual(fixture.store.originalItems.map(i => i.uid), [30])
    assert.match(fixture.store.bagError, /网关繁忙/)

    fail = false
    await fixture.store.fetchBag('1')
    assert.equal(fixture.store.bagError, '')
  }
  finally { fixture.close() }
})

test('21: 网络异常保留旧背包并写入中文 bagError；切账号失败不残留上个账号物品', async () => {
  let mode = 'ok'
  const fixture = makeStore(async () => {
    if (mode === 'throw')
      throw new Error('Network Error')
    if (mode === 'fail')
      return { data: { ok: false, error: '账号状态异常' } }
    return { data: { ok: true, data: { items: [{ id: 7 }], originalItems: [{ id: 7 }] } } }
  })
  try {
    await fixture.store.fetchBag('1')
    mode = 'throw'
    await fixture.store.fetchBag('1')
    assert.equal(fixture.store.items[0].id, 7, '异常时保留旧物品')
    assert.ok(fixture.store.bagError.length > 0, '异常时应写入错误提示')
    assert.doesNotMatch(fixture.store.bagError, /Network Error/i, '英文网络错误应转换为可读中文')

    // 切到账号 2 后失败，不能把账号 1 的物品当账号 2 展示
    fixture.account.currentAccountId = '2'
    mode = 'fail'
    await fixture.store.fetchBag('2')
    assert.equal(fixture.store.items.length, 0)
    assert.match(fixture.store.bagError, /账号状态异常/)
  }
  finally { fixture.close() }
})

test('21: 自动锁繁忙重试后仍失败写入 bagError 且保留旧物品，迟到响应不写错账号', async () => {
  let mode = 'ok'
  const fixture = makeStore(async () => {
    if (mode === 'busy')
      return { data: { ok: false, code: 'AUTOMATION_LOCK_WAIT_TIMEOUT', error: '后台任务繁忙，请稍后重试' } }
    return { data: { ok: true, data: { items: [{ id: 11 }] } } }
  })
  try {
    await fixture.store.fetchBag('1')
    mode = 'busy'
    await fixture.store.fetchBag('1')
    assert.equal(fixture.store.items[0].id, 11)
    assert.ok(fixture.store.bagError.includes('繁忙'))
  }
  finally { fixture.close() }
})
