import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const vue = require('vue')
const { effectScope, isRef, nextTick, reactive, ref, toRef } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function loadSfcSetup(relativePath, imports = {}) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.deepEqual(errors, [], `${relativePath} SFC 解析失败`)
  const compiled = compileScript(descriptor, { id: 'ux-w3-test', inlineTemplate: false })
  const { outputText } = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  const fallbackRequire = createRequire(filename)
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id))
      return imports[id]
    if (id === 'vue')
      return vue
    if (id.startsWith('naive-ui/'))
      return { NButton: {}, NPopover: {}, NTab: {}, NTabs: {} }
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    return fallbackRequire(id)
  }, mod, mod.exports)
  return { component: mod.exports.default || mod.exports, source }
}

function runSetup(component, props = {}) {
  const scope = effectScope()
  let bindings
  scope.run(() => {
    bindings = component.setup(props, { expose() {}, emit() {}, attrs: {}, slots: {} })
  })
  return { bindings, scope }
}

const flush = async () => {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

const farmUtils = loadSource('utils/farm-batch.ts')
const itemRules = loadSource('utils/interaction-item-rules.ts')

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('farm store operate 设置 3 分钟超时与 skipErrorToast，失败抛出中文错误且不触发后台 loading', async (t) => {
  let postImpl
  const getDeferred = createDeferred()
  const posts = []
  const api = {
    post: async (url, body, options) => {
      posts.push({ url, body, options })
      return postImpl(url, body, options)
    },
    get: () => getDeferred.promise,
  }
  const getApiErrorMessage = (err, fallback = '请求失败') => {
    const msg = err?.response?.data?.error || err?.error || err?.message
    if (err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || '')))
      return '请求超时，服务器可能仍在处理，请稍后核对结果'
    return msg || fallback
  }
  const { useFarmStore } = loadSource('stores/farm.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage, normalizeApiErrorMessage: value => String(value || '') },
  })
  const piniaMod = require('pinia')
  const pinia = piniaMod.createPinia()
  piniaMod.setActivePinia(pinia)
  t.after(() => piniaMod.disposePinia(pinia))
  const store = useFarmStore(pinia)
  store.lands = [{ id: 1, status: 'growing', matureInSec: 50 }]

  postImpl = async () => ({ data: { ok: true, data: { hadWork: true, actions: ['解锁1'] } } })
  const pending = store.operate('acc-1', 'upgrade', null)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.loading, false, 'operate 后后台刷新列表不应触发整屏 loading')
  assert.equal(posts[0].options.timeout, 180000)
  assert.equal(posts[0].options.skipErrorToast, true)
  getDeferred.resolve({ data: { ok: true, data: { lands: [{ id: 1, status: 'growing', matureInSec: 40 }], summary: {} } } })
  const result = await pending
  assert.equal(result.hadWork, true)
  assert.equal(store.lands[0].matureInSec, 40)

  postImpl = async () => ({ data: { ok: false, error: '金币不足，无法解锁' } })
  await assert.rejects(store.operate('acc-1', 'upgrade'), /金币不足，无法解锁/)

  postImpl = async () => {
    throw Object.assign(new Error('timeout of 180000ms exceeded'), { code: 'ECONNABORTED' })
  }
  await assert.rejects(store.operate('acc-1', 'all'), (err) => {
    assert.match(err.message, /请求超时/)
    assert.equal(farmUtils.isFarmOperateTimeout(err), true, '包装后的超时错误仍可被识别为超时')
    return true
  })
})

test('farm-batch 进度比例统一为已生长比例并合理夹取，操作汇总区分 hadWork', () => {
  assert.equal(farmUtils.getLandGrowthProgressPercent({ status: 'growing', totalGrowTime: 100, matureInSec: 80 }), 20)
  assert.equal(farmUtils.getLandGrowthProgressPercent({ status: 'growing', totalGrowTime: 100, matureInSec: 50 }), 50)
  assert.equal(farmUtils.getLandGrowthProgressPercent({ status: 'growing', totalGrowTime: 100, matureInSec: 10 }), 90)
  assert.equal(farmUtils.getLandGrowthProgressPercent({ status: 'growing', totalGrowTime: 100, matureInSec: 150 }), 0)
  assert.equal(farmUtils.getLandGrowthProgressPercent({ status: 'harvestable', totalGrowTime: 100, matureInSec: 0 }), 100)
  assert.equal(farmUtils.getLandGrowthProgressPercent({ status: 'growing', totalGrowTime: 0, matureInSec: 0 }), 0)

  assert.deepEqual(farmUtils.summarizeFarmOperateResult({ hadWork: true, actions: ['解锁2', '升级3'] }), {
    message: '已完成：解锁 2 块、升级 3 块',
    hadWork: true,
  })
  assert.equal(farmUtils.summarizeFarmOperateResult({ hadWork: false, actions: [] }).message, '本次没有需要处理的土地')
  assert.equal(farmUtils.isFarmOperateTimeout({ message: '请求超时，服务器可能仍在处理，请稍后核对结果' }), true)
  assert.equal(farmUtils.isFarmOperateTimeout(new Error('金币不足')), false)
})

function createFarmPanelHarness(t, options = {}) {
  const lands = [
    { id: 1, unlocked: true, status: 'growing', plantName: '白萝卜', phaseName: '种子', matureInSec: 80, totalGrowTime: 100, needWater: true, leftInorcFertTimes: 0 },
    { id: 2, unlocked: true, status: 'growing', plantName: '胡萝卜', phaseName: '叶子', matureInSec: 50, totalGrowTime: 100, needWater: true, leftInorcFertTimes: 4 },
    { id: 3, unlocked: true, status: 'growing', plantName: '番茄', phaseName: '开花', matureInSec: 20, totalGrowTime: 100, needWeed: true, leftInorcFertTimes: null },
    { id: 4, unlocked: true, status: 'harvestable', plantName: '草莓', phaseName: '成熟', matureInSec: 0, totalGrowTime: 100 },
  ]
  const farmStore = reactive({
    lands: options.lands || lands,
    summary: {},
    socialEvents: [],
    career: null,
    loading: false,
    loaded: true,
    error: '',
    interactionItems: [
      { itemId: '5003', name: '闪电道具', count: 5, targetKind: 'land' },
      { itemId: '5004', name: '普通道具', count: 3, targetKind: 'land' },
    ],
    interactionItemsLoading: false,
    interactionItemsError: '',
    interactionUsePending: false,
    interactionUseError: '',
    fertilizePending: false,
    fertilizeError: '',
    resetLandState() {},
    getInteractionUsedLandIds: () => [],
    fetchLands: async () => true,
    fetchInteractionItems: async () => true,
    fertilizeAll: async () => ({ successCount: 1, skippedCount: 0, updatedLands: [] }),
    operate: async () => ({ hadWork: true, actions: ['收获1'] }),
    useSelfFarmItem: async () => null,
    useInteractionItemBatch: async () => null,
    cleanOwnFarmItems: async () => null,
  })
  const accountStore = reactive({ currentAccountId: 'acc-1', currentAccount: { id: 'acc-1', running: true } })
  const settingStore = reactive({ settings: { automation: { show_manual_fertilizer: true } }, fetchSettings: async () => true })
  const statusStore = reactive({ status: { accountId: 'acc-1', connection: { connected: true }, status: {} } })
  const toastCalls = { success: [], error: [], warning: [], info: [] }
  const toastStore = Object.fromEntries(Object.keys(toastCalls).map(type => [type, (message, duration) => {
    toastCalls[type].push({ message, duration })
  }]))
  const route = reactive({ query: options.query || {} })

  const { component, source } = loadSfcSetup('components/FarmPanel.vue', {
    '@vueuse/core': { useIntervalFn: () => ({ pause() {}, resume() {} }), useResizeObserver: () => {} },
    'pinia': { storeToRefs: store => Object.fromEntries(Object.keys(store).filter(key => typeof store[key] !== 'function').map(key => [key, toRef(store, key)])) },
    'vue-router': { useRoute: () => route },
    '@/api': { getApiErrorMessage: (err, fallback = '请求失败') => err?.response?.data?.error || err?.message || fallback },
    '@/stores/farm': { useFarmStore: () => farmStore },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/setting': { useSettingStore: () => settingStore },
    '@/stores/status': { useStatusStore: () => statusStore },
    '@/stores/toast': { useToastStore: () => toastStore },
    '@/utils/farm-batch': farmUtils,
    '@/utils/interaction-item-rules': itemRules,
  })
  const { bindings: b, scope } = runSetup(component)
  t.after(() => scope.stop())
  return { b, farmStore, accountStore, toastCalls, route, source }
}

test('94/96/97：普通肥与有机肥候选拆分、勾选不被每秒递减或切换模式清掉、道具原因具体且路由道具只消费一次', async (t) => {
  const { b, farmStore, route } = createFarmPanelHarness(t, { query: { interactionItem: '5004' } })
  await flush()

  // 初始路由道具 5004 被应用；之后用户手动改选 5003，轮询刷新不会强制改回 5004。
  assert.equal(b.selectedInteractionItemId.value, '5004')
  assert.equal(b.batchAction.value, 'item')
  b.selectedInteractionItemId.value = '5003'
  farmStore.interactionItems = [...farmStore.interactionItems]
  await flush()
  assert.equal(b.selectedInteractionItemId.value, '5003', '道具轮询不应把用户手选改回 route.query')

  // 普通肥模式：id 1（0 次）与 id 3（null 即 proto3 0 缺省）次数耗尽不可选，提示准确；有机肥模式可施且不误报有机肥次数。
  b.batchAction.value = 'normal'
  const [l1, l2, l3, l4] = farmStore.lands
  assert.equal(b.canSelectLand(l1), false)
  assert.equal(b.selectReason(l1), '普通化肥次数已用完')
  assert.equal(b.canSelectLand(l2), true)
  assert.equal(b.canSelectLand(l3), false, 'leftInorcFertTimes 为 null 表示普通肥 0 次，不可选普通肥')
  assert.equal(b.selectReason(l3), '普通化肥次数已用完')
  assert.equal(b.canOrganicFertilize(l1), true, '有机肥不检查 leftInorcFertTimes')
  assert.equal(b.canOrganicFertilize(l3), true, 'null 普通肥次数不影响有机肥')

  b.batchAction.value = 'organic'
  assert.equal(b.canSelectLand(l1), true, '普通肥次数耗尽仍可施有机肥')
  assert.equal(b.selectReason(l1), '')
  assert.equal(b.canSelectLand(l4), false)

  b.batchAction.value = 'normal'
  b.selectedIds.value = ['1', '2', '3']
  assert.deepEqual(b.normalTargets.value.map(land => land.id), [2])
  assert.equal(b.activeTargets.value.length, 1, '已选 3 块但普通肥适用子集只有 1 块')
  assert.deepEqual(b.organicTargets.value.map(land => land.id), [1, 2, 3])
  assert.equal(b.bulkFertilizerCount.value, 1)
  b.bulkFertilizerType.value = 'organic'
  assert.equal(b.bulkFertilizerCount.value, 3)

  // 每秒 matureInSec 本地递减 / 后端轮询替换对象 / 切换模式都不清勾选。
  farmStore.lands[0].matureInSec = 79
  farmStore.lands = farmStore.lands.map(land => ({ ...land, matureInSec: Math.max(1, land.matureInSec - 1) }))
  await flush()
  assert.deepEqual(b.selectedIds.value, ['1', '2', '3'])
  b.batchAction.value = 'organic'
  await flush()
  assert.deepEqual(b.selectedIds.value, ['1', '2', '3'])
  assert.deepEqual(b.activeTargets.value.map(land => land.id), [1, 2, 3], '有机肥模式适用子集为 3 块')

  // 道具规则原因直接展示具体文案。
  b.batchAction.value = 'item'
  b.selectedInteractionItemId.value = '5003'
  assert.equal(b.selectReason(l1), '种子不可用', '种子期使用 5003 返回具体规则原因')
  assert.equal(b.selectReason(l4), '成熟不可用')

  // 选中道具从列表消失后才回退默认项。
  farmStore.interactionItems = farmStore.interactionItems.filter(item => item.itemId !== '5003')
  await flush()
  assert.equal(b.selectedInteractionItemId.value, '5004')
})

test('FarmLandCard 徽标标注普通肥次数且禁用原因可见，LandCard/FarmLandCard 进度方向一致', async (t) => {
  const imports = { '@/utils/farm-batch': farmUtils }
  const { component: FarmLandCard, source: farmCardSource } = loadSfcSetup('components/FarmLandCard.vue', imports)
  assert.ok(!farmCardSource.includes('还可施有机肥'), '不得再把普通肥次数写成有机肥次数')
  assert.match(farmCardSource, /普通肥剩/)
  assert.match(farmCardSource, /plot__selection-reason/)
  assert.match(farmCardSource, /生长进度/)
  const land = reactive({ id: 5, unlocked: true, status: 'growing', plantName: '小麦', totalGrowTime: 100, matureInSec: 40, leftInorcFertTimes: 3 })
  const card = runSetup(FarmLandCard, { land, selectable: true, selectionDisabled: true, selectionLabel: '普通化肥次数已用完' })
  t.after(() => card.scope.stop())
  assert.equal(card.bindings.growPercent.value, 60)
  assert.ok(card.bindings.traits.value.some(trait => trait.title === '普通肥剩 3 次'))
  land.leftInorcFertTimes = 0
  await nextTick()
  assert.ok(card.bindings.traits.value.some(trait => trait.title === '普通肥次数已用完'))

  const LandCard = loadSfcSetup('components/LandCard.vue', imports).component
  const otherCard = runSetup(LandCard, { land })
  t.after(() => otherCard.scope.stop())
  assert.equal(otherCard.bindings.growProgress.value, card.bindings.growPercent.value)
})
