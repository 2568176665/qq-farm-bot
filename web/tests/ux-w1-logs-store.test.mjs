import assert from 'node:assert/strict'
import test from 'node:test'
import { computed, ref } from 'vue'
import { loadSource } from './load-source.mjs'

const realLogBuffer = loadSource('utils/log-buffer.ts')

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createHarness(initialAccountId = 'acc-1') {
  const accountState = { currentAccountId: initialAccountId }
  let getImpl = async () => ({ data: { ok: true, data: [] } })
  const apiMock = {
    get: (...args) => getImpl(...args),
  }
  const getApiErrorMessage = (err, fallback = '请求失败') => {
    const raw = err?.response?.data?.error || err?.data?.error || err?.error || err?.message
    return String(raw || fallback)
  }

  const exports = loadSource('stores/status.ts', {
    'vue': { __esModule: true, computed, ref },
    'pinia': { __esModule: true, defineStore: (_id, setup) => setup },
    '@vueuse/core': { __esModule: true, useStorage: (_k, def) => ref(def) },
    'socket.io-client': { __esModule: true, io: () => ({ on() {}, off() {}, emit() {}, connect() {}, disconnect() {} }) },
    '@/api': { __esModule: true, default: apiMock, getApiErrorMessage },
    '@/constants/log-filters': { __esModule: true, LOG_CACHE_LIMIT: 500 },
    '@/stores/account': { __esModule: true, useAccountStore: () => accountState },
    '@/utils/log-buffer': { __esModule: true, ...realLogBuffer },
  })

  return {
    store: exports.useStatusStore(),
    accountState,
    setGetImpl(fn) { getImpl = fn },
  }
}

test('fetchDiamond 加载开始时保留旧余额不清零，失败写 diamondError 且不伪造 0', async () => {
  const h = createHarness()
  h.setGetImpl(async () => ({ data: { ok: true, data: { diamond: 128 } } }))
  assert.equal(await h.store.fetchDiamond('acc-1'), true)
  assert.equal(h.store.diamondBalance.value, 128)
  assert.equal(h.store.diamondError.value, '')

  const pending = deferred()
  h.setGetImpl(() => pending.promise)
  const p1 = h.store.fetchDiamond('acc-1')
  assert.equal(h.store.diamondBalance.value, 128, '开始刷新时仍显示上次余额')
  assert.equal(h.store.diamondLoading.value, true)
  pending.reject(new Error('钻石服务超时'))
  assert.equal(await p1, false)
  assert.equal(h.store.diamondBalance.value, 128, '失败后仍保留旧余额')
  assert.ok(h.store.diamondError.value.includes('钻石服务超时'))
  assert.equal(h.store.diamondLoading.value, false)

  h.setGetImpl(async () => ({ data: { ok: false, error: '余额读取被拒绝' } }))
  assert.equal(await h.store.fetchDiamond('acc-1'), false)
  assert.equal(h.store.diamondBalance.value, 128)
  assert.equal(h.store.diamondError.value, '余额读取被拒绝')

  const hFresh = createHarness()
  hFresh.setGetImpl(async () => { throw new Error('首次加载断网') })
  await hFresh.store.fetchDiamond('acc-1')
  assert.equal(hFresh.store.diamondBalance.value, null, '首次失败保持 null 而非 0')
  assert.ok(hFresh.store.diamondError.value)
})

test('fetchDiamond 切账号后的迟到响应不写回新账号', async () => {
  const h = createHarness('acc-1')
  const slow = deferred()
  h.setGetImpl(() => slow.promise)
  const p = h.store.fetchDiamond('acc-1')
  h.accountState.currentAccountId = 'acc-2'
  slow.resolve({ data: { ok: true, data: { diamond: 999 } } })
  assert.equal(await p, false)
  assert.equal(h.store.diamondBalance.value, null)
  assert.equal(h.store.diamondError.value, '')
})

test('fetchLogs 请求序号防迟到覆盖，失败保留旧列表并写 logsError（不清空全局 status error）', async () => {
  const h = createHarness('acc-1')
  h.setGetImpl(async () => ({ data: { ok: true, data: [{ msg: '初始' }] } }))
  assert.equal(await h.store.fetchLogs('acc-1'), true)
  assert.deepEqual(h.store.logs.value.map(l => l.msg), ['初始'])

  const d1 = deferred()
  const d2 = deferred()
  const calls = []
  h.setGetImpl((_url, config) => {
    calls.push(config)
    return calls.length === 1 ? d1.promise : d2.promise
  })
  const p1 = h.store.fetchLogs('acc-1', { keyword: '慢' })
  const p2 = h.store.fetchLogs('acc-1', { keyword: '快' })
  d2.resolve({ data: { ok: true, data: [{ msg: '最新结果' }] } })
  assert.equal(await p2, true)
  d1.resolve({ data: { ok: true, data: [{ msg: '过期结果' }] } })
  assert.equal(await p1, false)
  assert.deepEqual(h.store.logs.value.map(l => l.msg), ['最新结果'])
  assert.equal(calls[1].params.keyword, '快')

  // 写入一个状态错误，模拟日志轮询不应抹掉首页状态错误
  h.store.error.value = '状态接口失败'
  h.setGetImpl(async () => { throw new Error('筛选接口 500') })
  assert.equal(await h.store.fetchLogs('acc-1', { module: 'task' }), false)
  assert.deepEqual(h.store.logs.value.map(l => l.msg), ['最新结果'], '失败保留上次列表')
  assert.ok(h.store.logsError.value.includes('筛选接口 500'))
  assert.equal(h.store.error.value, '状态接口失败')

  h.setGetImpl(async () => ({ data: { ok: false, error: '账号未运行' } }))
  assert.equal(await h.store.fetchLogs('acc-1'), false)
  assert.equal(h.store.logsError.value, '账号未运行')
  assert.deepEqual(h.store.logs.value.map(l => l.msg), ['最新结果'])

  h.setGetImpl(async () => ({ data: { ok: true, data: [{ msg: '恢复' }] } }))
  assert.equal(await h.store.fetchLogs('acc-1'), true)
  assert.equal(h.store.logsError.value, '')
  assert.deepEqual(h.store.logs.value.map(l => l.msg), ['恢复'])
})

test('fetchLogs 账号已切换时即使序号最新也不接受旧账号响应', async () => {
  const h = createHarness('acc-1')
  const d = deferred()
  h.setGetImpl(() => d.promise)
  const p = h.store.fetchLogs('acc-1', { module: 'farm' })
  h.accountState.currentAccountId = 'acc-2'
  d.resolve({ data: { ok: true, data: [{ msg: 'A账号日志' }] } })
  assert.equal(await p, false)
  assert.deepEqual(h.store.logs.value, [])
})
