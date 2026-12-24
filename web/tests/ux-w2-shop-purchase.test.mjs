import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { parse, compileScript } = require('vue/compiler-sfc')
const vue = require('vue')
const { computed, effectScope, reactive, ref } = vue
const { createPinia, disposePinia } = require('pinia')

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const readSrc = relative => fs.readFileSync(path.join(WEB_DIR, 'src', relative), 'utf8')

const NAIVE_EXPORTS = {
  'naive-ui/es/button': 'NButton',
  'naive-ui/es/card': 'NCard',
  'naive-ui/es/modal': 'NModal',
  'naive-ui/es/input-number': 'NInputNumber',
}
const testVue = {
  ...vue,
  onMounted: () => {},
  onBeforeUnmount: () => {},
  onUnmounted: () => {},
}

function loadSfcSetup(relativePath, imports = {}, extra = {}) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const compiled = compileScript(descriptor, { id: 'ux-w2-shop-test', inlineTemplate: false })
  const { outputText } = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id))
      return imports[id]
    if (id === 'vue')
      return { ...testVue, ...extra }
    if (NAIVE_EXPORTS[id])
      return { [NAIVE_EXPORTS[id]]: {} }
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    throw new Error(`未 mock 的依赖: ${id}`)
  }, mod, mod.exports)
  return mod.exports.default || mod.exports
}

function runSetup(component, props, emit) {
  const scope = effectScope()
  let bindings
  const events = []
  scope.run(() => {
    bindings = component.setup(props, {
      expose() {},
      emit: (name, ...args) => { events.push([name, ...args]); emit?.(name, ...args) },
      attrs: {},
      slots: {},
    })
  })
  return { bindings, scope, events }
}

const purchaseCount = loadSource('utils/purchase-count.ts')
const mallPurchase = loadSource('utils/mall-purchase.ts')

function mallGoods(overrides = {}) {
  return {
    id: 501,
    name: '测试礼包',
    type: 1,
    rewards: [{ id: 7001, name: '种子', image: '', rarity: 1, count: 1 }],
    price: { id: 1001, name: '金币', image: '', rarity: 1, count: 10, balance: 35 },
    originalPrice: null,
    isFree: false,
    limit: { type: 4, bought: 0, max: 10, remaining: 10 },
    isLimited: true,
    discountText: '',
    isDiscounted: false,
    discountEndTime: 0,
    available: true,
    purchasable: true,
    purchaseStatus: 'available',
    ...overrides,
  }
}

test('45 PurchaseDialog 输入保留 raw 字符串、失焦/确认夹取，并区分限购与余额上限', () => {
  const goods = mallGoods()
  const component = loadSfcSetup('components/commerce/PurchaseDialog.vue', {
    '@/composables/use-modal-a11y': { useModalA11y: () => ({ onKeydown() {} }) },
    '@/utils/purchase-count': purchaseCount,
  })
  const props = reactive({ open: true, goods, pending: false, error: '' })
  const { bindings, events } = runSetup(component, props)
  assert.equal(bindings.rawInput.value, '1')
  assert.equal(bindings.maxCount.value, 3, '上限取限购与余额可负担较小值')
  assert.equal(bindings.balanceMaxCount.value, 3)

  bindings.inputCount({ target: { value: '99' } })
  assert.equal(bindings.rawInput.value, '99', '输入过程不被改写成上限')
  bindings.inputCount({ target: { value: '' } })
  assert.equal(bindings.rawInput.value, '', '允许清空成空串')
  bindings.normalizeInput()
  assert.equal(bindings.rawInput.value, '1', '失焦时夹回合法整数')

  bindings.inputCount({ target: { value: '999' } })
  bindings.submit()
  assert.deepEqual(events.at(-1), ['confirm', 3], '确认提交前夹到 maxCount')
  assert.equal(bindings.rawInput.value, '3')

  const source = readSrc('components/commerce/PurchaseDialog.vue')
  assert.match(source, /限购剩余 \{\{ goods\.limit\.remaining \}\}/)
  assert.match(source, /当前余额最多可买/)
  assert.match(source, /v-if="error"[^>]*role="alert"/)
  assert.doesNotMatch(source, /还可\{\{ actionVerb \}\}/)
})

test('51 ShopBuyDialog 把 limitRemaining=0 视为已达限购、余额约束与 singleOnly 生效', () => {
  const component = loadSfcSetup('components/commerce/ShopBuyDialog.vue', {
    '@/utils/purchase-count': purchaseCount,
  })
  const makeProps = item => reactive({ show: true, item, pending: false, error: '' })
  const soldOut = runSetup(component, makeProps({ key: 'a', name: '时装', image: '', rarity: 3, rarityColor: '#fff', price: 10, currencyName: '金币', currencyImage: '', limitRemaining: 0, owned: false, singleOnly: true }))
  assert.equal(soldOut.bindings.maxCount.value, 0)
  soldOut.bindings.confirm()
  assert.equal(soldOut.events.length, 0, '已达限购不能发出 confirm')

  const normal = runSetup(component, makeProps({ key: 'b', name: '食物', image: '', rarity: 1, rarityColor: '#fff', price: 10, currencyName: '金币', currencyImage: '', limitRemaining: null, balance: 35, owned: false }))
  assert.equal(normal.bindings.maxCount.value, 3, '上限同时受当前货币余额可负担数约束')

  const source = readSrc('components/commerce/ShopBuyDialog.vue')
  assert.doesNotMatch(source, /limit > 0 \? limit : 999/)
  assert.match(source, /已达限购/)
  assert.match(source, /:close-on-esc="!pending"/)
  assert.match(source, /:mask-closable="!pending"/)
  assert.match(source, /v-if="error"[^>]*class="buy-error"/)
})

function createStoreHarness(t, api) {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const previousLocalStorage = globalThis.localStorage
  globalThis.localStorage = { getItem: () => 'acc-1' }
  t.after(() => { globalThis.localStorage = previousLocalStorage })
  const loaded = loadSource('stores/commerce.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (value, fallback) => value?.error || value?.message || value?.response?.data?.error || (value instanceof Error ? value.message : '') || fallback },
  })
  return loaded.useCommerceStore(pinia)
}

test('50 store 单次购买/装备/刷新失败只写 actionError，列表保留；列表失败才写 loadError', async (t) => {
  let postImpl = async () => ({ data: { ok: false, error: '服务器余额不足' } })
  let getImpl = async () => ({ data: { ok: true, data: { owned: [], slots: {}, shopDecor: [], activityDecor: [], activityGroups: [] } } })
  const api = {
    post: (...args) => postImpl(...args),
    get: (...args) => getImpl(...args),
  }
  const store = createStoreHarness(t, api)
  const seedDecor = { owned: [{ skinId: 1, slotType: 3 }], slots: { 3: [{ skinId: 1 }] }, shopDecor: [], activityDecor: [], activityGroups: {} }
  getImpl = async () => ({ data: { ok: true, data: seedDecor } })
  await store.fetchDecor('acc-1')
  assert.ok(store.decor)

  assert.equal(await store.buyShopGoods('acc-1', 3, { id: 9, price: 10 }, 1), false)
  assert.match(store.actionError, /服务器余额不足/)
  assert.equal(store.error, '', '购买失败不污染列表 loadError/error')
  assert.equal(store.decor.slots['3'][0].skinId, 1, '列表不被失败操作抹掉')

  assert.equal(await store.equipDecor('acc-1', 203001, 0), false)
  assert.ok(store.actionError.length > 0)
  assert.equal(store.error, '')

  let sentBody = null
  postImpl = async (_url, body) => { sentBody = body; return { data: { ok: true } } }
  getImpl = async () => ({ data: { ok: true, data: seedDecor } })
  assert.equal(await store.equipDecor('acc-1', 203001, 0), true)
  assert.equal(sentBody.slotType, 1, 'equipDecor 兜底传非零 slotType')

  getImpl = async () => { throw new Error('列表接口 502') }
  await store.fetchDecor('acc-1')
  assert.match(store.error, /502/)
  assert.equal(store.loadError, store.error, 'loadError 与兼容 error 同步')

  const mall = { slotType: 1, currencies: [], goods: [mallGoods()] }
  getImpl = async url => url === '/api/game-mall'
    ? { data: { ok: true, data: mall } }
    : { data: { ok: false, error: '稀有读取失败' } }
  await store.fetchMall('acc-1')
  assert.equal(store.error, '')
  store.clearActionError()
  postImpl = async () => ({ data: { ok: false, error: '商城购买失败' } })
  assert.equal(await store.purchaseMall('acc-1', mallGoods(), 1), false)
  assert.ok(store.actionError.includes('商城购买失败'))
  assert.equal(store.error, '')
  assert.ok(store.mall, '商城购买失败保留目录')
})

test('48 稀有刷新成功使用诚实文案，不宣称“已看完广告”', async (t) => {
  const api = {
    post: async () => ({ data: { ok: true, data: { goods: [], adSupported: true } } }),
    get: async () => { throw new Error('unused') },
  }
  const store = createStoreHarness(t, api)
  assert.equal(await store.refreshRare('acc-1'), true)
  assert.equal(store.notice, '商品列表已刷新')
  assert.doesNotMatch(store.notice, /已看完广告/)
})

test('47/48 RareShopPanel 默认数量 1、pending 禁止关窗、失败内联保留弹窗且广告刷新先确认', async () => {
  const slot = { index: 0, reward: { id: 1, name: '种子', image: '', count: 1, rarity: 4 }, price: { id: 1004, name: '钻石', image: '', count: 5, balance: 100 }, remaining: 4, totalLimit: 10, boughtCount: 6, discountText: '', isDiscounted: false, status: 'available', available: true, affordable: true }
  const rare = ref({ goods: [slot], adSupported: true, currencies: [], nextRefreshTime: 0, serverTime: 0 })
  const rarePurchasingIndex = ref(null)
  const actionError = ref('')
  const notices = []
  const commerce = {
    rare,
    rareLoading: ref(false),
    rareRefreshing: ref(false),
    rarePurchasingIndex,
    error: ref(''),
    actionError,
    notice: ref(''),
    clearActionError: () => { actionError.value = '' },
    clearMessages() {},
    fetchRare() {},
    purchaseRare: async () => { actionError.value = '货架已变化，请重试'; return false },
    refreshRare: async () => true,
  }
  const toasts = []
  const setupComponent = loadSfcSetup('components/commerce/RareShopPanel.vue', {
    'pinia': { storeToRefs: s => s },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('acc-1') }) },
    '@/stores/commerce': { useCommerceStore: () => commerce },
    '@/stores/toast': { useToastStore: () => ({ success: m => toasts.push(['ok', m]), error: m => toasts.push(['err', m]), warning: m => toasts.push(['warn', m]) }) },
    '@/utils/purchase-count': purchaseCount,
  })
  const { bindings } = runSetup(setupComponent)

  bindings.choose(slot)
  assert.equal(bindings.countInput.value, '1')
  bindings.countInput.value = '99'
  assert.match(bindings.purchaseInputError.value, /1～4/)
  await bindings.confirmPurchase()
  assert.ok(bindings.selected.value, '超范围输入被拦截且弹窗保留')

  bindings.countInput.value = '2'
  await bindings.confirmPurchase()
  assert.ok(bindings.selected.value, '购买失败不关窗')
  assert.equal(actionError.value, '货架已变化，请重试')
  assert.ok(!toasts.some(t => t[0] === 'ok'))

  rarePurchasingIndex.value = 0
  bindings.closePurchase()
  assert.ok(bindings.selected.value, 'pending 期间 closePurchase 不关闭')
  rarePurchasingIndex.value = null
  bindings.closePurchase()
  assert.equal(bindings.selected.value, null)

  bindings.refreshByAd()
  assert.equal(bindings.showAdRefreshConfirm.value, true, '点击广告刷新先打开二次确认')
  const source = readSrc('components/commerce/RareShopPanel.vue')
  assert.match(source, /:mask-closable="!purchasePending"/)
  assert.match(source, /:close-on-esc="!purchasePending"/)
  assert.match(source, /:closable="!purchasePending"/)
  assert.match(source, /当前平台不支持广告刷新，请等待自然刷新或手动刷新页面/)
  assert.doesNotMatch(source, /已看完广告/)
})

test('49 MysteryShopPanel 有效期、余额未知与免费价格判断准确，支持 useModalA11y Esc 关闭', () => {
  const now = Date.now()
  const mystery = ref({
    active: true,
    serverTime: now,
    activeTime: now - 1000,
    expireTime: now + 60000,
    npc: { id: 8, reward: { id: 1, name: '礼盒', image: '', count: 1, rarity: 3 }, price: { id: 1001, name: '金币', image: '', count: 100, balance: null }, originalPrice: 100, unitPrice: 100, unitOriginalPrice: 100, discountPercent: 0 },
  })
  const commerce = { mystery, mysteryLoading: ref(false), mysteryPurchasing: ref(false), error: ref(''), actionError: ref(''), notice: ref(''), clearActionError() {}, fetchMystery() {} }
  let modalClose = null
  const component = loadSfcSetup('components/commerce/MysteryShopPanel.vue', {
    'pinia': { storeToRefs: s => s },
    '@/composables/use-modal-a11y': { useModalA11y: (_el, _open, onClose) => { modalClose = onClose; return { onKeydown() {} } } },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('acc-1') }) },
    '@/stores/commerce': { useCommerceStore: () => commerce },
    '@/stores/toast': { useToastStore: () => ({ error() {} }) },
  })
  const { bindings } = runSetup(component)

  assert.equal(bindings.canPurchase.value, false, '余额 null 不允许支付')
  mystery.value.npc.price.balance = 200
  assert.equal(bindings.canPurchase.value, true)
  bindings.clock.value = now + 61000
  assert.equal(bindings.canPurchase.value, false, '过期立即不可购买')
  assert.equal(bindings.purchaseHint.value, '商人已离开，暂不可购买')
  assert.equal(bindings.buttonLabel.value, '商人已离开')

  bindings.clock.value = now
  mystery.value.npc.price.balance = null
  mystery.value.npc.price.count = 0
  assert.equal(bindings.canPurchase.value, true, '免费商品允许 balance 为 null')

  bindings.purchaseDialogOpen.value = true
  commerce.mysteryPurchasing.value = true
  modalClose()
  assert.equal(bindings.purchaseDialogOpen.value, true, 'pending 时 Esc 回调也不关窗')
  commerce.mysteryPurchasing.value = false
  modalClose()
  assert.equal(bindings.purchaseDialogOpen.value, false)

  const source = readSrc('components/commerce/MysteryShopPanel.vue')
  assert.match(source, /useModalA11y/)
  assert.match(source, /@keydown="onKeydown"/)
  assert.match(source, /余额未确认/)
})

test('46/89 MallCatalogPanel 活动筛选不混普通折扣、广告/分享给说明、禁用原因可见且货币胶囊带名称', () => {
  const discountedNormal = mallGoods({ id: 601, name: '普通打折化肥', isDiscounted: true, discountText: '8折' })
  const activityItem = mallGoods({ id: 602, name: '活动装扮礼包', activityOnly: true })
  const adGoods = mallGoods({ id: 603, name: '广告礼包', purchaseStatus: 'ad_required', purchasable: false, unavailableReason: '请在游戏内观看广告领取' })
  const shareGoods = mallGoods({ id: 604, name: '分享礼包', purchaseStatus: 'share_required', purchasable: false, unavailableReason: '请在游戏内完成分享条件' })
  const mall = ref({ slotType: 1, currencies: [], goods: [discountedNormal, activityItem, adGoods, shareGoods], membership: null })
  const infoToasts = []
  const commerce = {
    mall,
    mallLoading: ref(false),
    purchasingGoodsId: ref(null),
    error: ref(''),
    actionError: ref(''),
    notice: ref(''),
    clearActionError() {},
    clearMessages() {},
    fetchMall() {},
  }
  const component = loadSfcSetup('components/commerce/MallCatalogPanel.vue', {
    'pinia': { storeToRefs: s => s },
    'vue-router': { useRoute: () => ({ query: {} }) },
    '@/utils/mall-purchase': mallPurchase,
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('acc-1') }) },
    '@/stores/commerce': { useCommerceStore: () => commerce },
    '@/stores/toast': { useToastStore: () => ({ info: m => infoToasts.push(m), success() {}, error() {} }) },
  })
  const { bindings } = runSetup(component, { slotType: 1, propsShop: false })

  bindings.filter.value = 'activity'
  assert.deepEqual(bindings.filteredGoods.value.map(row => row.goods.id), [602], '普通 isDiscounted 不进活动限定')
  bindings.filter.value = 'discount'
  assert.deepEqual(bindings.filteredGoods.value.map(row => row.goods.id), [601], '折扣项仍在折扣筛选')

  bindings.choose(adGoods)
  assert.ok(bindings.guideDialog.value)
  assert.match(bindings.guideDialog.value.message, /游戏内.*广告/)
  bindings.guideDialog.value = null
  bindings.choose(shareGoods)
  assert.ok(bindings.guideDialog.value)
  assert.match(bindings.guideDialog.value.message, /游戏内.*分享/)
  assert.equal(infoToasts.length, 2)
  assert.equal(bindings.isBuyDisabled(adGoods, { enabled: false }), false, '广告/分享按钮可点击以弹出说明')

  const mallSource = readSrc('components/commerce/MallCatalogPanel.vue')
  assert.match(mallSource, /class="goods-card__reason"/)
  assert.match(mallSource, /:error="selected \? actionError : ''"/)
  const barSource = readSrc('components/commerce/CommerceShopBar.vue')
  assert.match(barSource, /shop-currency__name">\{\{ currency\.name/)
})

test('50/51 DecorPanel 与 PetShopPanel 错误分层、装备真实槽位与时装单件限制', async () => {
  const decorState = ref({
    owned: [{ skinId: 203001, slotType: 3, name: '栅栏', image: '', rarity: 1, rarityColor: '#fff', isNew: false, equipped: false }],
    slots: { 3: [{ skinId: 203001, slotType: 3, name: '栅栏', image: '', rarity: 1, rarityColor: '#fff', isNew: false, equipped: false }] },
    shopDecor: [],
    activityDecor: [],
    activityGroups: {},
  })
  const equipCalls = []
  const actionError = ref('装备被拒绝')
  const decorCommerce = {
    decor: decorState,
    decorLoading: ref(false),
    equippingSkinId: ref(null),
    purchasingGoodsId: ref(null),
    error: ref(''),
    actionError,
    notice: ref(''),
    clearActionError: () => { actionError.value = '' },
    fetchDecor() {},
    equipDecor: async (id, skinId, slotType) => { equipCalls.push([id, skinId, slotType]); return false },
    buyShopGoods: async () => false,
  }
  const decorComponent = loadSfcSetup('components/commerce/DecorPanel.vue', {
    'pinia': { storeToRefs: s => s },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('acc-1') }) },
    '@/stores/commerce': { useCommerceStore: () => decorCommerce },
    '@/stores/toast': { useToastStore: () => ({ success() {}, error() {} }) },
  })
  const decorRun = runSetup(decorComponent)
  await decorRun.bindings.equipActivity({ itemId: 203001, skinId: 203001, owned: true, equipped: false, name: '栅栏', image: '', rarity: 1, rarityColor: '#fff' })
  assert.deepEqual(equipCalls[0], ['acc-1', 203001, 3], '优先使用 owned 的真实槽位')

  const decorSource = readSrc('components/commerce/DecorPanel.vue')
  assert.doesNotMatch(decorSource, /3: '装饰', 4: '装饰', 5: '装饰'/)
  assert.match(decorSource, /v-else-if="error"/)
  assert.match(decorSource, /重试加载/)
  assert.match(decorSource, /actionError/)

  const petCommerce = {
    petDecor: ref({ skins: [], fashion: [] }),
    petDecorLoading: ref(false),
    purchasingGoodsId: ref(null),
    error: ref(''),
    actionError: ref(''),
    notice: ref(''),
    clearActionError() {},
    fetchPetDecor() {},
    buyShopGoods: async () => false,
  }
  const petComponent = loadSfcSetup('components/commerce/PetShopPanel.vue', {
    'pinia': { storeToRefs: s => s },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: ref('acc-1') }) },
    '@/stores/commerce': { useCommerceStore: () => petCommerce },
    '@/stores/toast': { useToastStore: () => ({ success() {}, error() {} }) },
  })
  const petRun = runSetup(petComponent)
  petRun.bindings.openBuy({ id: 77, name: '比熊时装', image: '', rarity: 3, rarityColor: '#fff', price: 20, currency: null, bought: 2, limitCount: 2, owned: false, unlocked: true })
  assert.equal(petRun.bindings.buyItem.value.singleOnly, true)
  assert.equal(petRun.bindings.buyItem.value.limitRemaining, 0, 'limitRemaining=0 不被转成 null')
  const petSource = readSrc('components/commerce/PetShopPanel.vue')
  assert.match(petSource, /已达限购/)
  assert.match(petSource, /重试加载/)
})
