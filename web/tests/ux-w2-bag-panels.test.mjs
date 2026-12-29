import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { parse, compileScript } = require('vue/compiler-sfc')
const vue = require('vue')
const { computed, effectScope, nextTick, ref, toRaw } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readSrc = relative => fs.readFileSync(path.join(WEB_DIR, 'src', relative), 'utf8')

const NAIVE_EXPORTS = {
  'naive-ui/es/button': 'NButton',
  'naive-ui/es/card': 'NCard',
  'naive-ui/es/modal': 'NModal',
  'naive-ui/es/input-number': 'NInputNumber',
  'naive-ui/es/dropdown': 'NDropdown',
}

const testVue = { ...vue, onMounted: () => {} }

function loadSfcSetup(relativePath, imports) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const compiled = compileScript(descriptor, { id: 'ux-w2-bag', inlineTemplate: false })
  const { outputText } = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id))
      return imports[id]
    if (id === 'vue')
      return testVue
    if (id === '@vueuse/core')
      return { useIntervalFn: () => ({ pause() {}, resume() {}, isActive: ref(false) }) }
    if (NAIVE_EXPORTS[id])
      return { [NAIVE_EXPORTS[id]]: {} }
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    if (id === '@/directives/lazy-src')
      return { vLazySrc: {} }
    throw new Error(`未 mock 的依赖: ${id}`)
  }, mod, mod.exports)
  return mod.exports.default || mod.exports
}

function runSetup(component, props = {}) {
  const scope = effectScope()
  let bindings
  scope.run(() => {
    bindings = component.setup(props, { expose() {}, emit() {}, attrs: {}, slots: {} })
  })
  return { bindings, scope }
}

function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function makeToasts() {
  const calls = { success: [], error: [], warning: [] }
  return {
    calls,
    store: {
      success: msg => calls.success.push(String(msg)),
      error: msg => calls.error.push(String(msg)),
      warning: msg => calls.warning.push(String(msg)),
      info() {},
    },
  }
}

function setupBag(options = {}) {
  const currentAccountId = ref('acc-1')
  const account = { currentAccountId, currentAccount: computed(() => ({ id: currentAccountId.value, running: true })) }
  const bagItems = options.items || [
    { id: 101, itemType: 6, name: '苹果', count: 5, uid: 1001, sellable: true, price: 10, priceUnit: '金' },
    { id: 201, itemType: 17, name: '金苹果', count: 3, uid: 1002, sellable: true, price: 50, priceUnit: '金' },
    { id: 301, itemType: 5, name: '种子', count: 2, uid: 1003, sellable: false },
  ]
  const bagStore = {
    items: ref(bagItems),
    loading: ref(false),
    originalItems: ref(bagItems),
    bagError: ref(''),
    fetchBag: async () => {},
    sellItems: async () => ({ ok: true, data: {} }),
    useItem: async () => ({ ok: true, data: {} }),
    setItemsLocked: async () => ({ ok: true, data: { changed: 1 } }),
    ...(options.bagStore || {}),
  }
  const status = {
    status: ref({ connection: { connected: true } }),
    loading: ref(false),
    error: ref(''),
    realtimeConnected: ref(true),
    fetchStatus: async () => true,
  }
  const pet = {
    snapshot: ref(null),
    activeDog: ref(null),
    error: ref(''),
    fetchPetInfo: async () => true,
    useDogFood: async () => true,
  }
  const farm = {
    interactionItems: [],
    interactionUseError: '',
    fetchInteractionItems: async () => true,
    useSelfFarmItem: async () => ({ successCount: 1 }),
    ...(options.farm || {}),
  }
  const friend = {
    friends: [{ gid: 9001, name: '好友甲' }],
    interactionItems: [],
    interactionUseError: '',
    fetchInteractionItems: async () => true,
    fetchFriends: async () => true,
    useFarmInteractionItem: async () => ({ successCount: 1 }),
    ...(options.friend || {}),
  }
  const toast = makeToasts()
  const component = loadSfcSetup('components/BagPanel.vue', {
    pinia: { storeToRefs: s => s },
    '@/api': { getApiErrorMessage: (err, fallback) => err?.response?.data?.error || err?.message || fallback },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/bag': { useBagStore: () => bagStore },
    '@/stores/status': { useStatusStore: () => status },
    '@/stores/pet': { usePetStore: () => pet },
    '@/stores/farm': { useFarmStore: () => farm },
    '@/stores/friend': { useFriendStore: () => friend },
    '@/stores/toast': { useToastStore: () => toast.store },
  })
  const { bindings, scope } = runSetup(component)
  return { bindings, scope, bagStore, currentAccountId, toast: toast.calls, farm, friend }
}

test('23: 背包确认框业务失败/校验失败/异常都保持打开并保留数量与内联错误，成功才关闭', async (t) => {
  let useImpl = async () => ({ ok: false, error: '该道具正在冷却' })
  const { bindings, scope } = setupBag({
    bagStore: { useItem: (...args) => useImpl(...args) },
  })
  t.after(() => scope.stop())

  const item = { id: 501, itemType: 11, name: '经验肥料', count: 20, uid: 77 }
  await bindings.handleUseClick(item)
  assert.equal(bindings.confirmModal.value.show, true)
  bindings.setUseCount(3)

  await bindings.handleConfirm()
  assert.equal(bindings.confirmModal.value.show, true, 'res.ok=false 时不应关闭确认框')
  assert.equal(bindings.confirmModal.value.useCount, 3, '失败后保留已填 useCount')
  assert.match(bindings.confirmModal.value.error, /冷却/)
  assert.equal(bindings.confirmModal.value.loading, false)

  // 抛异常分支同样保留
  useImpl = async () => { throw new Error('断网了') }
  await bindings.handleConfirm()
  assert.equal(bindings.confirmModal.value.show, true)
  assert.equal(bindings.confirmModal.value.useCount, 3)
  assert.match(bindings.confirmModal.value.error, /断网了/)

  // 成功后才关闭
  useImpl = async () => ({ ok: true, data: { rewards: [] } })
  await bindings.handleConfirm()
  assert.equal(bindings.confirmModal.value.show, false, '业务成功才关闭确认框')

  // 出售校验失败 early return 也保留弹窗
  bindings.handleSellClick({ id: 999, itemType: 6, name: '不存在物品', count: 1, sellable: true })
  await bindings.handleConfirm()
  assert.equal(bindings.confirmModal.value.show, true)
  assert.match(bindings.confirmModal.value.error, /未找到/)
})

test('24: 切账号立即关闭 confirmModal/placement/viewModal 三个弹窗并提示', async (t) => {
  const { bindings, scope, currentAccountId, toast } = setupBag()
  t.after(() => scope.stop())

  await bindings.handleUseClick({ id: 601, itemType: 11, name: '道具甲', count: 2, uid: 1 })
  bindings.placement.value.show = true
  bindings.handleViewClick({ viewable: true, sourceInfo: { senderName: '好友' } })
  assert.equal(bindings.confirmModal.value.show, true)
  assert.equal(bindings.placement.value.show, true)
  assert.equal(bindings.viewModal.value.show, true)

  currentAccountId.value = 'acc-2'
  await nextTick()
  assert.equal(bindings.confirmModal.value.show, false)
  assert.equal(bindings.placement.value.show, false)
  assert.equal(bindings.viewModal.value.show, false)
  assert.equal(bindings.placement.value.item, null)
  assert.ok(toast.warning.some(msg => msg.includes('已切换账号，原弹窗已关闭，请勿重复提交')))
})

test('24: 切换分类保留批量模式与跨分类勾选，批量出售汇总提交全部合法目标', async (t) => {
  const sellCalls = []
  const { bindings, scope } = setupBag({
    bagStore: {
      sellItems: async (accountId, items) => {
        sellCalls.push({ accountId, items })
        return { ok: true, data: {} }
      },
    },
  })
  t.after(() => scope.stop())

  assert.equal(bindings.selectedCategory.value, 'all', '打开背包默认显示全部物品')
  bindings.selectedCategory.value = 'fruit'
  bindings.toggleBatchMode('sell')
  assert.equal(bindings.batchMode.value, true)
  bindings.toggleBatchSelection({ id: 101, itemType: 6, count: 5, uid: 1001, sellable: true })
  assert.equal(bindings.selectedBatchCount.value, 1)

  bindings.selectedCategory.value = 'mutant'
  await nextTick()
  assert.equal(bindings.batchMode.value, true, '切分类不应退出批量模式')
  assert.equal(bindings.selectedForBatch.value.has('101'), true, '切分类不应清空已勾选 key')
  assert.equal(bindings.selectedBatchCount.value, 1)
  assert.equal(bindings.batchSelectedVisibleCount.value, 0)

  // 再勾当前分类一件，跨分类共 2 项
  bindings.toggleBatchSelection({ id: 201, itemType: 17, count: 3, uid: 1002, sellable: true })
  assert.equal(bindings.selectedBatchCount.value, 2)
  assert.equal(bindings.batchSelectedVisibleCount.value, 1)

  bindings.handleBatchActionClick()
  assert.equal(bindings.confirmModal.value.show, true)
  assert.equal(bindings.confirmModal.value.selectedItems.length, 2, '确认弹窗包含跨分类目标')
  await bindings.handleConfirm()
  assert.equal(sellCalls.length, 1)
  assert.deepEqual(sellCalls[0].items.map(i => i.id).sort(), [101, 201])
  assert.equal(bindings.selectedBatchCount.value, 0)
  assert.equal(bindings.confirmModal.value.show, false)
})

test('25: 投放弹窗迟到响应在已关弹窗/已换新物品/切账号后丢弃，不写状态不弹提示', async (t) => {
  const firstFarm = deferred()
  const secondFarm = deferred()
  let call = 0
  const farmFetch = () => (++call === 1 ? firstFarm.promise : secondFarm.promise)
  const { bindings, scope, farm, toast } = setupBag({
    farm: { fetchInteractionItems: farmFetch },
  })
  t.after(() => scope.stop())

  const itemA = { id: 90001, itemType: 23, name: '小兔子A' }
  const itemB = { id: 90002, itemType: 23, name: '烟花B' }
  farm.interactionItems = [{ itemId: 90002, targetKind: 'farm', count: 1 }]
  bindings.friendStore.interactionItems = [{ itemId: 90002, targetKind: 'farm', count: 1 }]

  const p1 = bindings.openPlacementModal(itemA)
  const p2 = bindings.openPlacementModal(itemB)
  assert.equal(bindings.placement.value.item.id, itemB.id)

  // 先发起的 A 后返回：不能覆盖 B 的弹窗状态
  firstFarm.resolve(true)
  await p1
  assert.equal(bindings.placement.value.item.id, itemB.id)
  assert.equal(bindings.placement.value.loading, true)

  secondFarm.resolve(true)
  await p2
  assert.equal(bindings.placement.value.loading, false)
  assert.equal(bindings.placement.value.selfAvailable, true)
  assert.equal(toast.warning.length, 0)

  // 弹窗被外部关闭后迟到返回：不重新打开、不弹「没有可投放农场」警告
  const third = deferred()
  farm.fetchInteractionItems = () => third.promise
  bindings.farmStore.interactionItems = []
  bindings.friendStore.interactionItems = []
  const p3 = bindings.openPlacementModal(itemA)
  bindings.placement.value.show = false
  third.resolve(true)
  await p3
  assert.equal(bindings.placement.value.show, false)
  assert.equal(toast.warning.filter(m => m.includes('没有可投放')).length, 0)
})

test('25: 投放清单加载 reject 时给出友好错误并结束 loading，保留弹窗可重试', async (t) => {
  let shouldReject = true
  const { bindings, scope, toast } = setupBag({
    farm: {
      fetchInteractionItems: async () => {
        if (shouldReject) throw new Error('server 500')
        return true
      },
    },
  })
  t.after(() => scope.stop())

  const item = { id: 90003, itemType: 23, name: '大葱' }
  await bindings.openPlacementModal(item)
  assert.equal(bindings.placement.value.loading, false)
  assert.equal(bindings.placement.value.show, true)
  assert.equal(bindings.placement.value.ready, false)
  assert.ok(bindings.placement.value.error.length > 0)
  assert.ok(toast.error.length > 0)

  // 未加载到清单时点击确认不会直接投放，而是重新拉取清单
  shouldReject = false
  await bindings.confirmPlacement()
  assert.equal(bindings.placement.value.ready, true)
  assert.equal(bindings.placement.value.loading, false)

  await bindings.openPlacementModal(item)
  assert.equal(bindings.placement.value.error, '')
  assert.equal(bindings.placement.value.loading, false)
})

function setupIllustrated(options = {}) {
  const items = options.items || [
    { seedId: 1001, name: '白萝卜', unlocked: false, sort: 10011, shopSeed: { goodsId: 11, price: 10, itemCount: 1 } },
    { seedId: 1002, name: '胡萝卜', unlocked: false, sort: 10012, shopSeed: { goodsId: 12, price: 20, itemCount: 1 } },
    { seedId: 1003, name: '玉米', unlocked: false, sort: 10013, shopSeed: { goodsId: 13, price: 30, itemCount: 1 } },
  ]
  const initialData = options.data || {
    crop: { level: 1, progress: 0, nextLevelProgress: 10, claimable: options.claimable !== false, items, levels: [], buffs: [] },
    mutant: { level: 1, progress: 0, nextLevelProgress: 10, claimable: false, items: [], levels: [], buffs: [] },
  }
  const data = ref(initialData)
  let resetCount = 0
  const fetchCalls = []
  let fetchImpl = options.fetch || (async () => true)
  const illustratedStore = {
    data,
    loading: ref(false),
    error: ref(''),
    fetch: async (accountId) => {
      fetchCalls.push(accountId)
      return fetchImpl(accountId)
    },
    reset() {
      resetCount++
      data.value = null
      illustratedStore.error.value = ''
    },
    clearNew: async () => [],
  }
  const currentAccountId = ref('acc-1')
  const account = { currentAccountId }
  const status = {
    status: ref({ status: { gold: 999999 }, connection: { connected: true } }),
    currentAccountConnected: ref(true),
  }
  const toast = makeToasts()
  const postCalls = []
  const api = {
    post: async (url, body, config) => {
      postCalls.push({ url, body, config })
      if (!options.post)
        return { data: { ok: true, data: {} } }
      return options.post(url, body, config)
    },
  }
  const component = loadSfcSetup('components/IllustratedPanel.vue', {
    pinia: { storeToRefs: s => s },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (err, fallback) => err?.response?.data?.error || err?.error || err?.message || fallback },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/illustrated': { useIllustratedStore: () => illustratedStore },
    '@/stores/status': { useStatusStore: () => status },
    '@/stores/toast': { useToastStore: () => toast.store },
    '@/utils/illustrated-purchase': loadSource('utils/illustrated-purchase.ts'),
    '@/utils/illustrated': loadSource('utils/illustrated.ts'),
    '@/utils/purchase-count': loadSource('utils/purchase-count.ts'),
  })
  const { bindings, scope } = runSetup(component, { bookType: options.bookType || 'crop' })
  return {
    bindings,
    scope,
    data,
    illustratedStore,
    postCalls,
    fetchCalls,
    toast: toast.calls,
    getResetCount: () => resetCount,
    setFetch: fn => { fetchImpl = fn },
  }
}

test('26: 领奖成功 snapshot 为 null 且刷新失败时保留旧 data，不 reset，给出常驻错误与刷新提示', async (t) => {
  const post = async () => ({ data: { ok: true, data: { rewards: [{ name: '点券', count: 50 }], snapshot: null } } })
  const ctx = setupIllustrated({ post, fetch: async () => true })
  t.after(() => ctx.scope.stop())
  await nextTick()
  ctx.illustratedStore.error.value = ''
  const beforeData = ctx.data.value

  ctx.setFetch(async () => {
    // 模拟真实 illustratedStore.fetch 失败：设置 error 但不清 data
    ctx.illustratedStore.error.value = '刷新超时'
    return false
  })
  await ctx.bindings.claimRewards()
  assert.equal(ctx.getResetCount(), 0, '领奖成功不应调用 reset() 清空页面')
  assert.equal(toRaw(ctx.data.value), toRaw(beforeData), '刷新失败时保留旧 data')
  assert.ok(ctx.bindings.book.value, '页面仍有可用 book 数据')
  assert.equal(ctx.bindings.claimRefreshError.value, '奖励已领取成功，但最新进度拉取失败')
  assert.equal(ctx.toast.error.filter(m => m.includes('领取失败')).length, 0, '不能把刷新失败报成「领取失败」')
  assert.ok(ctx.toast.warning.some(m => m.includes('奖励已领取成功，但最新进度拉取失败')))

  // 点击「立即刷新」对应 refresh 成功后清掉横幅
  const fresh = { ...beforeData, crop: { ...beforeData.crop, claimable: false } }
  ctx.setFetch(async () => {
    ctx.data.value = fresh
    return true
  })
  await ctx.bindings.refresh()
  assert.equal(ctx.bindings.claimRefreshError.value, '')
  assert.equal(toRaw(ctx.data.value), toRaw(fresh))
})

test('26: 领奖返回 snapshot 时直接写入且不触发多余 reset', async (t) => {
  const snapshot = { crop: { level: 2, progress: 10, nextLevelProgress: 20, claimable: false, items: [], levels: [], buffs: [] } }
  const ctx = setupIllustrated({ post: async () => ({ data: { ok: true, data: { rewards: [], snapshot } } }) })
  t.after(() => ctx.scope.stop())
  await nextTick()
  await ctx.bindings.claimRewards()
  assert.equal(ctx.getResetCount(), 0)
  assert.equal(toRaw(ctx.data.value), toRaw(snapshot))
  assert.equal(ctx.bindings.claimRefreshError.value, '')
  assert.ok(ctx.toast.success.length > 0)
})

test('27: 批量购买汇总总价、实时进度回调与取消后续购买，结束统计成功/失败/已取消', async (t) => {
  let ctx
  let seedOrder = 0
  const post = async (url, body) => {
    assert.equal(url, '/api/seeds/purchase')
    const goodsId = body.goodsId
    const currentIdx = ++seedOrder
    if (goodsId === 12)
      ctx.illustratedStore.error.value = '' // no-op keep reference
    // 在买第 2 个商品时点击取消购买
    if (currentIdx === 2)
      ctx.bindings.cancelBulkPurchase()
    if (goodsId === 11)
      return { data: { ok: false, error: '金币不足' } }
    return { data: { ok: true, data: {} } }
  }
  ctx = setupIllustrated({ post })
  t.after(() => ctx.scope.stop())
  await nextTick()

  ctx.bindings.openBulkPurchase()
  assert.equal(ctx.bindings.bulkDialogOpen.value, true)
  assert.equal(ctx.bindings.bulkTotalPrice.value, 60)
  assert.equal(ctx.bindings.bulkPurchaseCount.value, 3)

  await ctx.bindings.purchaseBulk()
  const purchasePosts = ctx.postCalls.filter(call => call.url === '/api/seeds/purchase')
  assert.equal(purchasePosts.length, 2, '取消后第 3 个商品不应发出请求')
  assert.equal(ctx.bindings.bulkPurchasing.value, false)
  assert.deepEqual(
    { success: ctx.bindings.bulkSuccessCount.value, fail: ctx.bindings.bulkFailCount.value, cancelled: ctx.bindings.bulkCancelledCount.value },
    { success: 1, fail: 1, cancelled: 1 },
  )
  assert.equal(ctx.bindings.bulkSummaryText.value, '成功 1 件，失败 1 件，已取消 1 件')
  assert.equal(ctx.bindings.purchaseProgress.value.total, 3)
  assert.equal(ctx.bindings.purchaseProgress.value.done, 2, '进度回调推进到已处理的商品序号')
  assert.ok(ctx.toast.warning.some(m => m.includes('成功 1 件，失败 1 件，已取消 1 件')))
})

test('28: cropMeta 已收藏优先，商店限购/等级降级为次要提示；不可直接购买条目可查看详情', async (t) => {
  const items = [
    { seedId: 1, name: '已收藏未达级', unlocked: true, shopSeed: { goodsId: 1, price: 10, locked: true, requiredLevel: 30 } },
    { seedId: 2, name: '已收藏已限购', unlocked: true, shopSeed: { goodsId: 2, price: 10, soldOut: true } },
    { seedId: 3, name: '解锁卡作物', unlocked: false, shopSeed: { goodsId: 0, price: null, requiresUnlockCard: true } },
    { seedId: 4, name: '可买作物', unlocked: false, shopSeed: { goodsId: 4, price: 20 } },
  ]
  const ctx = setupIllustrated({ items, claimable: false })
  t.after(() => ctx.scope.stop())
  await nextTick()

  assert.equal(ctx.bindings.cropMeta(items[0]), '已收藏')
  assert.match(ctx.bindings.cropSecondaryHint(items[0]), /30 级解锁/)
  assert.equal(ctx.bindings.cropMeta(items[1]), '已收藏')
  assert.match(ctx.bindings.cropSecondaryHint(items[1]), /限购/)

  // 未收藏不可直接购买：点开详情并给出获取途径与解锁卡提示
  ctx.bindings.handleCropTileClick(items[2])
  assert.equal(ctx.bindings.cropDetailOpen.value, true)
  assert.equal(toRaw(ctx.bindings.cropDetailItem.value), toRaw(items[2]))
  assert.match(ctx.bindings.cropAcquireText(items[2]), /解锁卡/)
  assert.equal(ctx.bindings.cropMeta(items[2]), '需种子解锁卡')

  // 可购买未收藏：点击直接进入购买弹窗
  ctx.bindings.cropDetailOpen.value = false
  ctx.bindings.handleCropTileClick(items[3])
  assert.equal(ctx.bindings.purchaseDialogOpen.value, true)
  assert.equal(ctx.bindings.cropDetailOpen.value, false)
})

test('21/22/23/24/25/26/27/28: 模板源码契约（错误横幅/重试、首屏 spinner 条件、loading 绑定、跨分类提示、flex-wrap）', () => {
  const bag = readSrc('components/BagPanel.vue')
  assert.ok(bag.includes('bagError'), 'BagPanel 使用 bagStore 的 bagError')
  assert.ok(bag.includes('背包刷新失败（显示上次结果）'), '有旧数据时顶部黄色横幅文案')
  assert.ok(bag.includes('背包加载失败：'), '无数据失败态文案')
  assert.ok(bag.includes('title="这个分类暂无物品"'), '空态文案保留')
  assert.ok(bag.includes('v-if="items.length === 0 && (bagLoading || statusLoading)"'), '全屏 spinner 只在无数据加载时显示')
  assert.match(bag, /:loading="confirmModal\.loading"/)
  assert.match(bag, /:loading="placement\.loading \|\| placement\.submitting"/)
  assert.ok(bag.includes('跨分类已选'))
  assert.ok(bag.includes('confirmModal.error'))

  const panel = readSrc('components/IllustratedPanel.vue')
  assert.ok(panel.includes('奖励已领取成功，但最新进度拉取失败'))
  assert.ok(panel.includes('立即刷新'))
  assert.ok(panel.includes('正在购买 {{ purchaseProgress.done }}/{{ purchaseProgress.total }}：{{ purchaseProgress.currentName }}'))
  assert.ok(panel.includes('取消购买'))
  assert.ok(panel.includes('预计总价：{{ bulkTotalPrice.toLocaleString() }} 金币（共 {{ bulkPurchaseCount }} 件）'))
  assert.ok(!/illustratedStore\.reset\(\)\s*\n\s*if \(result\.snapshot\)/.test(panel), '领奖分支不再先 reset')

  const overview = readSrc('components/illustrated/BookOverview.vue')
  assert.match(overview, /\.book-overview__actions\s*\{[^}]*flex-wrap:\s*wrap/)
  assert.ok(overview.includes('flex: 1 1 120px'))
})
