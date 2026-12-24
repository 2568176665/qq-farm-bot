import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia, setActivePinia } = require('pinia')

function yishuHarness(t, api) {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  const { useYishuHuanfuStore } = loadSource('stores/yishuhuanfu.ts', {
    '@/api': { __esModule: true, default: api },
    '@/stores/account': { useAccountStore: () => ({ currentAccount: { id: 'a1' } }) },
  })
  return useYishuHuanfuStore(pinia)
}

test('73: yishu operate treats post-submit reload failure as unconfirmed and blocks duplicate sells until reload', async (t) => {
  let failReload = false
  let postCount = 0
  const store = yishuHarness(t, {
    post: async () => {
      postCount++
      return { data: { ok: true } }
    },
    get: async (url) => {
      if (url === '/api/activity-center/yishuhuanfu') {
        if (failReload)
          throw new Error('网络连接失败')
        return { data: { ok: true, data: { activityId: '2026111708', active: true, sweetPotato: { balance: '100', balanceKnown: true }, luckCoin: { balance: '5000', balanceKnown: true } } } }
      }
      return { data: { ok: true, data: {} } }
    },
  })
  assert.equal(await store.load('a1', true), true)
  failReload = true
  assert.equal(await store.operate('sell', { count: 10 }, 'a1'), false)
  assert.equal(store.needsRefresh, true)
  assert.match(store.error, /余额\/额度刷新失败，请先刷新核对/)
  // 结果未确认期间不允许再次出售/兑换。
  assert.equal(await store.operate('sell', { count: 10 }, 'a1'), false)
  assert.equal(await store.operate('exchange', { index: 5, count: 1 }, 'a1'), false)
  assert.equal(postCount, 1)

  failReload = false
  assert.equal(await store.load('a1', true), true)
  assert.equal(store.needsRefresh, false)
  assert.equal(await store.operate('sell', {}, 'a1'), true)
  assert.equal(postCount, 2)
})

test('73: yishu non-force load dedupes in-flight GET while force load starts a fresh GET and ignores stale replies', async (t) => {
  let snapshotCalls = 0
  const pending = new Map()
  const store = yishuHarness(t, {
    post: async () => ({ data: { ok: true } }),
    get: async (url) => {
      if (url !== '/api/activity-center/yishuhuanfu')
        return { data: { ok: true, data: {} } }
      snapshotCalls++
      const id = snapshotCalls
      return new Promise((resolve) => {
        pending.set(id, balance => resolve({ data: { ok: true, data: { activityId: '2026111708', active: true, sweetPotato: { balance: String(balance), balanceKnown: true } } } }))
      })
    },
  })
  // 非 force 并发读取复用同一在途 GET
  const p1 = store.load('a1')
  const p2 = store.load('a1')
  assert.equal(snapshotCalls, 1, '非 force 读取应复用在途请求')
  pending.get(1)(100)
  assert.deepEqual(await Promise.all([p1, p2]), [true, true])

  // 先在途一个普通轮询（id=2，仍是写前旧快照），随后写后 force 回读（id=3）必须新发 GET
  const backgroundPoll = store.load('a1')
  assert.equal(snapshotCalls, 2)
  const writeReload = store.load('a1', true)
  assert.equal(snapshotCalls, 3, 'force 回读必须发起新 GET 而非复用写前在途请求')
  pending.get(3)(180)
  assert.equal(await writeReload, true)
  assert.equal(store.state.sweetPotato.balance, '180')
  // 旧的 id=2 迟到返回写前余额也不能覆盖新快照
  pending.get(2)(100)
  assert.equal(await backgroundPoll, false, '过期迟到响应应丢弃')
  assert.equal(store.state.sweetPotato.balance, '180', '旧响应不能覆盖新快照')
})

test('73: yishu business rejection does not set needsRefresh while network failure does', async (t) => {
  let businessReject = true
  const store = yishuHarness(t, {
    post: async () => {
      if (businessReject)
        return { data: { ok: false, error: '今日分享次数已用完' } }
      throw new Error('网络连接超时')
    },
    get: async () => ({ data: { ok: true, data: { activityId: '2026111708', active: true } } }),
  })
  assert.equal(await store.load('a1', true), true)
  assert.equal(await store.operate('share', {}, 'a1'), false)
  assert.equal(store.needsRefresh, false, '业务明确拒绝不应锁 needsRefresh')
  assert.match(store.error, /今日分享次数已用完/)

  businessReject = false
  assert.equal(await store.operate('share', {}, 'a1'), false)
  assert.equal(store.needsRefresh, true, '网络超时结果不确定应置 needsRefresh')
})

function petHarness(t, api) {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  const { usePetDiaryStore } = loadSource('stores/pet-diary.ts', {
    '@/api': {
      __esModule: true,
      default: api,
      getApiErrorMessage: (e, fallback = '请求失败') => e?.response?.data?.error || e?.error || e?.message || fallback,
    },
  })
  const store = usePetDiaryStore(pinia)
  store.selectAccount('a1')
  store.activity = { active: true }
  return store
}

test('75: pet diary business rejections do not set stale, while network timeouts do and reload recovers', async (t) => {
  let mode = 'business'
  let attempts = 0
  const store = petHarness(t, {
    post: async () => {
      attempts++
      if (mode === 'business')
        return { data: { ok: false, error: '挑战次数不足' } }
      if (mode === 'timeout')
        throw { code: 'ECONNABORTED', message: 'timeout of 185000ms exceeded', request: {} }
      return { data: { ok: true, data: { message: 'ok', snapshot: { active: true } } } }
    },
    get: async () => ({ data: { ok: true, data: { active: true } } }),
  })
  await store.operate('draw')
  assert.equal(store.stale, false)
  assert.match(store.error, /挑战次数不足/)
  assert.doesNotMatch(store.error, /请刷新确认最新状态后再操作/)
  // 业务报错后可直接重试（不会被 stale 静默早退）。
  await store.operate('draw')
  assert.equal(attempts, 2)

  mode = 'timeout'
  await store.operate('draw')
  assert.equal(store.stale, true)
  await store.operate('draw')
  assert.equal(attempts, 3, 'stale 期间未确认操作被拦截')

  mode = 'ok'
  await store.load('a1')
  assert.equal(store.stale, false)
  await store.operate('draw')
  assert.equal(attempts, 4)
  assert.equal(store.stale, false)
})

test('75: pet diary friend switching clears previous list, supports superseding reads and ignores out-of-order response', async (t) => {
  const pending = new Map()
  const store = petHarness(t, {
    get: async (url, config) => new Promise((resolve) => {
      pending.set(String(config.params.gid), resolve)
    }),
  })
  const first = store.readExtra('friend', '111')
  assert.equal(store.friendLoading, true)
  assert.equal(store.friend, null)
  const second = store.readExtra('friend', '222')
  // 旧请求后返回也不能覆盖新好友列表。
  pending.get('222')({ data: { ok: true, data: { gid: '222', treasures: [{ id: 't2' }] } } })
  await second
  assert.equal(store.friend.gid, '222')
  assert.equal(store.friendLoading, false)
  pending.get('111')({ data: { ok: true, data: { gid: '111', treasures: [{ id: 't1' }] } } })
  await first
  assert.equal(store.friend.gid, '222')
})
