import assert from 'node:assert/strict'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

function setupStore(t, { post, get } = {}) {
  let account = 'a'
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => key === 'current_account_id' ? account : null },
  })
  t.after(() => {
    if (oldStorage)
      Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else delete globalThis.localStorage
  })
  const api = {
    get: get || (() => Promise.resolve({ data: { ok: true, data: { unlocked: true } } })),
    post: post || (() => Promise.resolve({ data: { ok: true, data: { status: 'confirmed' } } })),
    getApiErrorMessage: (error, fallback) => error?.message || fallback,
  }
  const store = loadSource('stores/ranch.ts', {
    pinia: { defineStore: (_, setup) => setup },
    '@/api': api,
  }).useRanchStore()
  store.reset('a')
  return { store, setAccount: (id) => { account = id } }
}

test('110：视图刷新递增 viewGeneration 不会导致进行中的 quote 丢弃结果或卡死 busy', async (t) => {
  const pendingPosts = []
  const pendingGets = []
  const { store } = setupStore(t, {
    post: () => new Promise(resolve => pendingPosts.push(resolve)),
    get: () => new Promise(resolve => pendingGets.push(resolve)),
  })

  const quotePromise = store.quote('a', 'buy', { goodsId: 1 })
  assert.equal(store.busy.value, true)
  assert.ok(store.quoting.value, '报价期间应导出 quoting 文案')

  // 报价途中触发视图刷新
  const viewPromise = store.load('a', 'shop', 5)
  assert.equal(store.busy.value, true, '视图刷新不应清掉写操作的 busy')

  pendingPosts[0]({ data: { ok: true, data: { action: 'buy', label: '购买', expected: { signature: 's1' }, costItems: [], rewards: [] } } })
  const quoted = await quotePromise
  assert.equal(quoted?.expected.signature, 's1', '视图刷新不应丢弃报价结果')
  assert.equal(store.busy.value, false, '报价完成必须释放 busy')
  assert.equal(store.quoting.value, '', '报价完成必须清空 quoting')

  // submit 途中触发视图刷新
  const submitPromise = store.submit('a', 'buy', {}, { expected: { signature: 's1' } }, {})
  assert.equal(store.busy.value, true)
  const viewPromise2 = store.load('a', 'shop', 6)
  pendingPosts[1]({ data: { ok: true, data: { status: 'confirmed', notice: '购买成功', snapshot: { grass: '100' } } } })
  const result = await submitPromise
  assert.equal(result?.status, 'confirmed')
  assert.equal(store.notice.value, '购买成功')
  assert.equal(store.busy.value, false, '提交完成必须释放 busy')

  pendingGets[0]({ data: { ok: true, data: { unlocked: true } } })
  pendingGets[1]({ data: { ok: true, data: { unlocked: true } } })
  await Promise.all([viewPromise, viewPromise2])
  assert.equal(store.busy.value, false)
})

test('112：stateView 记录当前 state 所属视图，跨视图旧 state 不会被误标为新视图数据', async (t) => {
  let resolveLab
  let labFailed = false
  const { store } = setupStore(t, {
    get: (_url, config) => {
      if (config?.params?.view === 'overview')
        return Promise.resolve({ data: { ok: true, data: { unlocked: true, viewTag: 'overview' } } })
      if (config?.params?.view === 'lab') {
        if (labFailed)
          return Promise.resolve({ data: { ok: false, error: '培育所读取失败' } })
        return new Promise(resolve => { resolveLab = resolve })
      }
      return Promise.resolve({ data: { ok: true, data: { unlocked: true } } })
    },
  })
  await store.load('a', 'overview')
  assert.equal(store.stateView.value, 'overview')

  const labLoad = store.load('a', 'lab')
  assert.equal(store.stateView.value, 'overview', '新视图未返回前 stateView 仍是旧视图')
  assert.equal(store.loading.value, true)
  resolveLab({ data: { ok: true, data: { unlocked: true, lab: { active: true, freeRemaining: 3 } } } })
  await labLoad
  assert.equal(store.stateView.value, 'lab')

  labFailed = true
  store.stateView.value = 'overview'
  await store.load('a', 'lab')
  assert.equal(store.stateView.value, 'overview', '加载失败不应把 stateView 写成失败视图')
  assert.ok(store.error.value.includes('培育所读取失败'))
})

test('113：noticeTone 按结果状态区分 info/warning/success；quiet 报价失败不写全局 error', async (t) => {
  let mode = 'skipped'
  const { store } = setupStore(t, {
    post: async (url) => {
      if (url.endsWith('/quote'))
        return { data: { ok: false, error: '后台静默报价失败' } }
      if (mode === 'skipped')
        return { data: { ok: true, data: { status: 'skipped', notice: '当前没有可操作项目' } } }
      if (mode === 'partial')
        return { data: { ok: true, data: { status: 'confirmed', completed: 2, notice: '已完成 2 / 5 项，其余状态已变化，请刷新核对' } } }
      return { data: { ok: true, data: { status: 'confirmed', completed: 5, notice: '已全部完成' } } }
    },
  })

  await store.submit('a', 'clean', {}, { direct: true }, {})
  assert.equal(store.noticeTone.value, 'info')
  assert.equal(store.lastResultStatus.value, 'skipped')
  store.notice.value = ''

  mode = 'partial'
  await store.submit('a', 'harvest', {}, { direct: true }, {})
  assert.equal(store.noticeTone.value, 'warning')
  assert.equal(store.lastResultStatus.value, 'partial')
  store.notice.value = ''

  mode = 'full'
  await store.submit('a', 'harvest', {}, { direct: true }, {})
  assert.equal(store.noticeTone.value, 'success')

  const failed = await store.quote('a', 'reportEntry', {}, { quiet: true })
  assert.equal(failed, null)
  assert.equal(store.error.value, '', 'quiet 报价失败不污染全局 error')
  assert.equal(store.busy.value, false)
})
