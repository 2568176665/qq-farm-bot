import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { reactive } from 'vue'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')

function apiErrorMessage(error, fallback = '请求失败') {
  return String(error?.response?.data?.error || error?.response?.data?.errorMessage || error?.message || error?.error || fallback)
}

function makeDeferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function setupFriendStore(t, accountId = 'acc-a') {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const account = reactive({ currentAccountId: accountId })
  const calls = []
  const toastErrors = []
  const api = {
    get: (url, config) => {
      const d = makeDeferred()
      calls.push({ method: 'get', url, config, ...d })
      return d.promise
    },
    post: (url, body, config) => {
      const d = makeDeferred()
      calls.push({ method: 'post', url, body, config, ...d })
      return d.promise
    },
  }
  const { useFriendStore } = loadSource('stores/friend.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: apiErrorMessage, normalizeApiErrorMessage: v => String(v || '') },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/toast': { useToastStore: () => ({ error: msg => toastErrors.push(msg) }) },
  })
  const store = useFriendStore(pinia)
  return { store, account, calls, toastErrors }
}

test('101: 黑名单跨账号迟到响应丢弃、请求序号只认最新、失败写入 error 不静默', async (t) => {
  const { store, account, calls } = setupFriendStore(t, 'acc-a')

  // 在 A 账号发起黑名单请求，响应未回就切到 B：旧响应必须被丢弃且不污染 B 的黑名单
  const fetchA = store.fetchBlacklist('acc-a')
  assert.equal(store.blacklistLoading, true)
  account.currentAccountId = 'acc-b'
  assert.deepEqual(store.blacklist, [], '切账号立即清空黑名单数组')
  assert.equal(store.blacklistLoading, false)
  assert.equal(store.blacklistLoadedAccount, '')

  calls[0].resolve({ data: { ok: true, data: [{ gid: 111, name: 'A的黑名单' }] } })
  assert.equal(await fetchA, false)
  assert.deepEqual(store.blacklist, [])
  assert.equal(store.blacklistLoadedAccount, '')

  // 同一账号两次并发拉取：先发后回的旧请求不能覆盖后发先回的新请求
  const oldFetch = store.fetchBlacklist('acc-b')
  const newFetch = store.fetchBlacklist('acc-b')
  calls[2].resolve({ data: { ok: true, data: [{ gid: 202, name: 'B最新' }] } })
  assert.equal(await newFetch, true)
  calls[1].resolve({ data: { ok: true, data: [{ gid: 999, name: '过期数据' }] } })
  assert.equal(await oldFetch, false)
  assert.deepEqual(store.blacklist.map(i => i.gid), [202])
  assert.equal(store.blacklistLoadedAccount, 'acc-b')

  // 网络失败与 ok:false 都写入 blacklistError，不再纯静默
  const failNet = store.fetchBlacklist('acc-b')
  calls[3].reject(new Error('网络连接失败'))
  assert.equal(await failNet, false)
  assert.match(store.blacklistError, /网络连接失败/)

  const failOk = store.fetchBlacklist('acc-b')
  calls[4].resolve({ data: { ok: false, error: '服务端拒绝读取黑名单' } })
  assert.equal(await failOk, false)
  assert.equal(store.blacklistError, '服务端拒绝读取黑名单')

  // toggle 失败返回明确错误且不改坏列表，成功才更新
  const beforeList = [...store.blacklist]
  const toggleFail = store.toggleBlacklist('acc-b', 202)
  calls[5].resolve({ data: { ok: false, error: '网关繁忙' } })
  assert.deepEqual(await toggleFail, { ok: false, message: '网关繁忙' })
  assert.deepEqual(store.blacklist, beforeList)

  const toggleThrow = store.toggleBlacklist('acc-b', 202)
  calls[6].reject(new Error('请求超时'))
  const throwResult = await toggleThrow
  assert.equal(throwResult.ok, false)
  assert.match(throwResult.message, /请求超时/)

  const toggleOk = store.toggleBlacklist('acc-b', 203)
  calls[7].resolve({ data: { ok: true, data: [{ gid: 202 }, { gid: 203 }] } })
  assert.equal((await toggleOk).ok, true)
  assert.deepEqual(store.blacklist.map(i => i.gid), [202, 203])

  // 不偷黑名单同样按账号隔离与错误反馈
  const stealA = store.fetchStealBlacklist('acc-b')
  calls[8].resolve({ data: { ok: true, data: [{ gid: 5 }] } })
  assert.equal(await stealA, true)
  assert.deepEqual(store.stealBlacklist.map(i => i.gid), [5])
  account.currentAccountId = 'acc-c'
  assert.deepEqual(store.stealBlacklist, [])
  const stealFail = store.fetchStealBlacklist('acc-c')
  calls[9].reject(new Error('不偷名单接口超时'))
  assert.equal(await stealFail, false)
  assert.match(store.stealBlacklistError, /不偷名单接口超时/)
})

test('102: 好友土地按好友独立序号并发加载，A 不被 B 卡成永久转圈，旧请求不覆盖同好友新请求', async (t) => {
  const { store, account, calls } = setupFriendStore(t, 'acc-a')

  const pA = store.fetchFriendLands('acc-a', '101')
  const pB = store.fetchFriendLands('acc-a', '102')
  assert.equal(store.friendLandsLoading['101'], true)
  assert.equal(store.friendLandsLoading['102'], true)

  // B 先返回并继续发起新一轮 B 请求：A 的 loading 不受任何影响
  calls[1].resolve({ data: { ok: true, data: { lands: [{ id: 1, host: 'B' }], summary: {} } } })
  assert.equal(await pB, true)
  assert.equal(store.friendLandsLoading['102'], false)
  assert.equal(store.friendLandsLoaded['102'], true)
  assert.equal(store.friendLandsLoading['101'], true, 'B 完成不能让 A 的 loading 提前结束或被卡死')

  const pB2 = store.fetchFriendLands('acc-a', '102')
  // A 再发一次刷新（同好友新请求使 A 旧请求过期），但同好友内部序号只影响 A 不影响 B2
  const pA2 = store.fetchFriendLands('acc-a', '101')
  calls[3].resolve({ data: { ok: true, data: { lands: [{ id: 1, host: 'A-new' }], summary: {} } } })
  assert.equal(await pA2, true)
  assert.equal(store.friendLandsLoaded['101'], true)
  assert.equal(store.friendLandsLoading['101'], false)

  // 旧 A 请求迟到：返回 false，不覆盖 A 最新数据，也不把 A 的 loading 状态改乱
  calls[0].resolve({ data: { ok: true, data: { lands: [{ id: 9, host: 'A-old' }], summary: {} } } })
  assert.equal(await pA, false)
  assert.equal(store.friendLands['101'][0].host, 'A-new')
  assert.equal(store.friendLandsLoading['101'], false)

  calls[2].resolve({ data: { ok: true, data: { lands: [{ id: 2, host: 'B-new' }], summary: {} } } })
  assert.equal(await pB2, true)
  assert.equal(store.friendLands['102'][0].host, 'B-new')
  assert.equal(store.friendLandsLoading['102'], false)

  // 切账号代际重置：在途请求响应回来整体失效
  const pOld = store.fetchFriendLands('acc-a', '103')
  account.currentAccountId = 'acc-b'
  assert.deepEqual(store.friendLands, {})
  assert.deepEqual(store.friendLandsLoading, {})
  calls[4].resolve({ data: { ok: true, data: { lands: [{ id: 3, host: 'stale' }], summary: {} } } })
  assert.equal(await pOld, false)
  assert.equal(store.friendLands['103'], undefined)
})

function setupCloseFriendStore(t) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const calls = []
  const api = {
    get: (url, config) => {
      const d = makeDeferred()
      calls.push({ method: 'get', url, config, ...d })
      return d.promise
    },
    post: (url, body, config) => {
      const d = makeDeferred()
      calls.push({ method: 'post', url, body, config, ...d })
      return d.promise
    },
  }
  const { useCloseFriendStore } = loadSource('stores/close-friend.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: apiErrorMessage },
  })
  return { store: useCloseFriendStore(pinia), calls }
}

function overviewOf(accTag) {
  return {
    weeklyLimit: 500,
    weeklies: [],
    weeklyError: null,
    friends: { count: 1, friends: [{ gid: '1', name: accTag, relationType: 3, remark: '' }] },
    friendsError: null,
    applications: { count: 0, applications: [], unreadCount: 0 },
    applicationsError: null,
    candidates: { count: 0, candidates: [] },
    candidatesError: null,
    interactions: { count: 0, interactions: [], unread: 0, page: 1 },
    interactionsError: null,
    fetchedAt: Date.now(),
    cached: false,
    marker: accTag,
  }
}

test('107: 密友写操作捕获发起账号请求头，迟到重读不倒回 accountId 也不覆盖 B 的 overview', async (t) => {
  const { store, calls } = setupCloseFriendStore(t)
  store.setActiveAccount('A')
  const initialLoad = store.fetchOverview('A')
  calls[0].resolve({ data: { ok: true, data: overviewOf('A-initial') } })
  await initialLoad
  assert.equal(store.overview.marker, 'A-initial')
  assert.equal(store.accountId, 'A')

  // 在 A 上发起保存称谓，请求头必须是 A
  const writePromise = store.setRemark('1001', '老铁')
  assert.equal(calls[1].method, 'post')
  assert.equal(calls[1].config.headers['x-account-id'], 'A')

  // 写请求未回，用户已切到 B 并发起 B 的概览加载
  store.setActiveAccount('B')
  const loadB = store.fetchOverview('B')
  assert.equal(store.accountId, 'B')

  // A 写成功，触发 fetchOverview(acc, true) 重读 A
  calls[1].resolve({ data: { ok: true, data: {} } })
  await new Promise(resolve => setImmediate(resolve))
  const reloadA = calls.find(c => c.method === 'get' && c !== calls[0] && c.config.headers['x-account-id'] === 'A' && c.config.params?.refresh === 'true')
  assert.ok(reloadA, '写成功后应重读发起时的 A 账号')
  assert.equal(reloadA.config.headers['x-account-id'], 'A')

  // B 概览先回来：展示 B
  const bGet = calls.find(c => c.method === 'get' && c.config.headers['x-account-id'] === 'B')
  bGet.resolve({ data: { ok: true, data: overviewOf('B-live') } })
  await loadB
  assert.equal(store.overview.marker, 'B-live')

  // A 迟到的重读响应：不允许倒回 accountId，也不允许覆盖 B 的 overview
  reloadA.resolve({ data: { ok: true, data: overviewOf('A-late') } })
  await writePromise
  assert.equal(store.accountId, 'B')
  assert.equal(store.overview.marker, 'B-live')
  assert.equal(store.loading, false)

  // A 的更早一次普通读请求在 B 展示后回来，同样被忽略
  store.setActiveAccount('A')
  const readA2 = store.fetchOverview('A')
  const aGet2 = calls.filter(c => c.method === 'get' && c.config.headers['x-account-id'] === 'A').at(-1)
  store.setActiveAccount('B')
  const readB2 = store.fetchOverview('B')
  const bGet2 = calls.filter(c => c.method === 'get' && c.config.headers['x-account-id'] === 'B').at(-1)
  bGet2.resolve({ data: { ok: true, data: overviewOf('B-again') } })
  await readB2
  aGet2.resolve({ data: { ok: true, data: overviewOf('A-stale') } })
  await readA2
  assert.equal(store.overview.marker, 'B-again')
  assert.equal(store.accountId, 'B')
})

test('访客记录忽略切换账号前的迟到响应', async (t) => {
  const { store, account, calls } = setupFriendStore(t)
  const first = store.fetchInteractRecords('acc-a')
  account.currentAccountId = 'acc-b'
  await Promise.resolve()
  const second = store.fetchInteractRecords('acc-b')
  calls[1].resolve({ data: { ok: true, data: [2] } })
  await second
  calls[0].resolve({ data: { ok: true, data: [1] } })
  await first
  assert.deepEqual(store.interactRecords, [2])
})
