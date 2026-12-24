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
const { effectScope, isRef, nextTick, reactive, ref } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readSrc(relative) {
  return fs.readFileSync(path.join(WEB_DIR, 'src', relative), 'utf8')
}

const NAIVE_EXPORTS = {
  'naive-ui/es/button': 'NButton',
  'naive-ui/es/input': 'NInput',
  'naive-ui/es/input-number': 'NInputNumber',
  'naive-ui/es/pagination': 'NPagination',
  'naive-ui/es/tabs': 'NTab',
  'naive-ui/es/select': 'NSelect',
  'naive-ui/es/card': 'NCard',
  'naive-ui/es/modal': 'NModal',
}

function loadSfcSetup(relativePath, imports = {}, options = {}) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const compiled = compileScript(descriptor, { id: 'ux-w1-cfg', inlineTemplate: false })
  const { outputText } = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  const fallbackRequire = createRequire(filename)
  const vueModule = options.vueModule || vue
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id))
      return imports[id]
    if (id === 'vue')
      return vueModule
    if (NAIVE_EXPORTS[id]) {
      const key = NAIVE_EXPORTS[id]
      return { [key]: {}, default: {} }
    }
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    return fallbackRequire(id)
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

const flush = async () => {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

function pickRefs(store) {
  return Object.fromEntries(Object.entries(store).filter(([, value]) => isRef(value)))
}

test('13: Personal 与 PetPanelHost 双向同步 query、保留其它参数并支持川蜀跳转契约', async (t) => {
  const route = reactive({ query: { tab: 'pet', sub: 'travel', from: 'chuanshu' } })
  const replaceCalls = []
  const router = {
    replace: (location) => {
      replaceCalls.push(location)
      route.query = { ...route.query, ...location.query }
      return Promise.resolve()
    },
  }
  const routerMock = { useRoute: () => route, useRouter: () => router }
  const Personal = loadSfcSetup('views/Personal.vue', { 'vue-router': routerMock })
  const PetHost = loadSfcSetup('components/pet/PetPanelHost.vue', { 'vue-router': routerMock })
  const p = runSetup(Personal)
  const h = runSetup(PetHost)
  t.after(() => {
    p.scope.stop()
    h.scope.stop()
  })

  assert.equal(p.bindings.currentTab.value, 'pet')
  assert.equal(h.bindings.currentTab.value, 'travel')

  route.query = { ...route.query, tab: 'bag', sub: 'shop' }
  await nextTick()
  assert.equal(p.bindings.currentTab.value, 'bag')
  assert.equal(h.bindings.currentTab.value, 'shop')
  assert.equal(replaceCalls.length, 0, 'URL 驱动的同步不应再回写 router.replace')

  p.bindings.currentTab.value = 'pet'
  await flush()
  assert.equal(route.query.tab, 'pet')
  assert.equal(route.query.from, 'chuanshu')
  const countAfterClick = replaceCalls.length

  h.bindings.selectTab('guard')
  await flush()
  assert.equal(route.query.sub, 'guard')
  assert.equal(route.query.tab, 'pet')
  assert.equal(route.query.from, 'chuanshu')
  assert.ok(replaceCalls.length > countAfterClick)

  route.query = { ...route.query, tab: 'invalid', sub: 'invalid' }
  await nextTick()
  assert.equal(p.bindings.currentTab.value, 'pet')
  assert.equal(h.bindings.currentTab.value, 'guard')
  await flush()
  assert.equal(route.query.tab, 'invalid', '不合法的 query 不强行回写或循环替换')
})

test('42: CareerHarvestSteal formatWan 小于 1 万显示千分位整数，大于等于 1 万去尾零', () => {
  const CareerHarvestSteal = loadSfcSetup('components/CareerHarvestSteal.vue')
  const { bindings: b, scope } = runSetup(CareerHarvestSteal, { career: { harvest: 49, steal: 12500 } })
  try {
    assert.equal(b.formatWan(0), '0')
    assert.equal(b.formatWan(1), '1')
    assert.equal(b.formatWan(49), '49')
    assert.equal(b.formatWan(9999), '9,999')
    assert.equal(b.formatWan(10000), '1万')
    assert.equal(b.formatWan(12500), '1.25万')
    assert.equal(b.formatWan(1234567), '123.46万')
    assert.equal(b.harvestText.value, '49')
    assert.equal(b.stealText.value, '1.25万')
  }
  finally {
    scope.stop()
  }
})

function deferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test('38/39: ConfigManage 按 tab 区分 loading/loadError、筛选空态与黑名单确认序号防竞态', async (t) => {
  const listData = {
    seeds: [{ seedId: 11, name: '草莓', seasons: 1 }],
    fruits: [{ id: 21, name: '草莓果', rarity: 3 }],
    items: [{ id: 31, name: '化肥', type: 7, rarity: 0 }],
  }
  const getResponses = []
  const api = {
    get: (url) => {
      const handler = getResponses.shift()
      if (handler)
        return handler(url)
      return Promise.resolve({ data: { ok: true, data: listData[url.split('/').pop()] } })
    },
  }
  const account = reactive({ currentAccountId: 'acc1' })
  const toastCalls = { success: [], error: [] }
  const toast = {
    success: (msg) => toastCalls.success.push(msg),
    error: (msg) => toastCalls.error.push(msg),
  }
  const blRef = ref([11])
  const blStore = {
    loading: false,
    error: '',
    isBlacklisted: id => blRef.value.includes(id),
    fetchBlacklist: async () => true,
    addToBlacklist: async id => {
      blRef.value = [...blRef.value, id]
      return true
    },
    removeFromBlacklist: null,
  }

  const ConfigManage = loadSfcSetup('views/ConfigManage.vue', {
    '@vueuse/core': { useMediaQuery: () => ref(true) },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (e, fallback) => e?.error || e?.message || fallback },
    '@/directives/lazy-src': { vLazySrc: {} },
    '@/stores/toast': { useToastStore: () => toast },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/plant-blacklist': { usePlantBlacklistStore: () => blStore },
  }, {
    vueModule: Object.assign(Object.create(vue), { onMounted: () => {} }),
  })

  const props = reactive({ section: 'seeds' })
  const { bindings: b, scope } = runSetup(ConfigManage, props)
  t.after(() => scope.stop())

  getResponses.push(() => Promise.resolve({ data: { ok: false, error: '种子接口故障' } }))
  await b.loadCurrentTab()
  assert.equal(b.loadError.value, '种子接口故障')
  assert.equal(b.loading.value, false)

  getResponses.push(() => Promise.resolve({ data: { ok: true, data: listData.seeds } }))
  await b.loadCurrentTab()
  assert.equal(b.loadError.value, '')
  assert.equal(b.seedList.value.length, 1)

  b.seedSeasonFilter.value = '2'
  assert.equal(b.filteredSeeds.value.length, 0)
  assert.equal(b.hasActiveFilters.value, true)
  assert.match(b.emptyFilteredText.value, /季节：双季/)
  b.resetFilters()
  assert.equal(b.hasActiveFilters.value, false)
  assert.equal(b.seedSeasonFilter.value, '')

  // 切到 fruits 时 fruits loading 独立，不闪 fruits 的假空态，也不影响 seeds 的 loading 状态。
  const fruitRequest = deferred()
  getResponses.push(() => fruitRequest.promise)
  props.section = 'fruits'
  await nextTick()
  assert.equal(b.loading.value, true)
  assert.equal(b.loadError.value, '')
  fruitRequest.resolve({ data: { ok: true, data: listData.fruits } })
  await flush()
  assert.equal(b.loading.value, false)
  assert.equal(b.fruitList.value.length, 1)

  // 黑名单行已在黑名单 -> 确认标题为移出；双击被 confirmSubmitting 拦截。
  props.section = 'seeds'
  await nextTick()
  let resolveRemove
  let removeCount = 0
  blStore.removeFromBlacklist = () => new Promise((resolve) => {
    removeCount++
    resolveRemove = resolve
  })
  b.handleToggleBlacklist(11)
  assert.equal(b.confirmTitle.value, '移出黑名单')
  assert.equal(b.confirmVisible.value, true)
  const first = b.executeConfirm()
  const second = b.executeConfirm()
  assert.equal(b.confirmSubmitting.value, true)
  assert.equal(removeCount, 1)
  blRef.value = []
  resolveRemove(true)
  await Promise.all([first, second])
  assert.equal(b.confirmVisible.value, false)
  assert.equal(b.confirmSubmitting.value, false)

  // 未加入 -> 加入确认并同步 store
  b.handleToggleBlacklist(11)
  assert.equal(b.confirmTitle.value, '加入黑名单')
  await b.executeConfirm()
  assert.equal(b.plantBlacklistStore.isBlacklisted(11), true)

  // 慢任务 A 未结束时弹出 B：A 的 finally 不得关闭 B 或清掉 B 的 loading。
  const slowA = deferred()
  const slowB = deferred()
  b.showConfirm('任务A', '', () => slowA.promise)
  const taskA = b.executeConfirm()
  b.showConfirm('任务B', '', () => slowB.promise)
  assert.equal(b.confirmSubmitting.value, false)
  const taskB = b.executeConfirm()
  assert.equal(b.confirmSubmitting.value, true)
  slowA.resolve(true)
  await taskA
  assert.equal(b.confirmVisible.value, true, '旧任务 finally 不能关闭后来打开的新弹窗')
  assert.equal(b.confirmSubmitting.value, true, '旧任务 finally 不能清掉新任务的 submitting')
  slowB.resolve(true)
  await taskB
  assert.equal(b.confirmVisible.value, false)
  assert.equal(b.confirmSubmitting.value, false)

  const source = readSrc('views/ConfigManage.vue')
  assert.match(source, /:loading="confirmSubmitting"/)
  assert.match(source, /@click="resetFilters"/)
  assert.match(source, /加载失败/)
  assert.doesNotMatch(source, /circle\s*\n\s*size="small"[\s\S]{0,120}🚫/)
})

test('40/41: Analytics 策略未加载/失败不误标、bag_smart 文案、批量加黑按筛选与清空撤销', async (t) => {
  const rows = [
    { seedId: 101, name: '苹果', level: 1, expPerHour: 100 },
    { seedId: 102, name: '草莓', level: 1, expPerHour: 90 },
    { seedId: 103, name: '蓝莓', level: 1, expPerHour: 80 },
  ]
  const api = {
    get: async (url) => {
      if (url === '/api/analytics')
        return { data: { ok: true, data: rows } }
      return { data: { ok: true, data: {} } }
    },
  }
  const accountStore = { currentAccountId: ref('a1') }
  const blState = ref([102])
  const blLoading = ref(false)
  const blError = ref('')
  const batchCalls = []
  const blStore = {
    blacklist: blState,
    loading: blLoading,
    error: blError,
    isBlacklisted: id => blState.value.includes(id),
    fetchBlacklist: async () => true,
    addAllToBlacklist: async (ids) => {
      batchCalls.push(['addAll', [...ids]])
      blState.value = [...new Set([...blState.value, ...ids])]
      return true
    },
    clearBlacklist: async () => {
      batchCalls.push(['clear'])
      blState.value = []
      return true
    },
    removeFromBlacklist: async id => {
      blState.value = blState.value.filter(v => v !== id)
      return true
    },
  }
  const settingsRef = ref({ plantingStrategy: 'bag_smart', preferredSeedId: 0 })
  let settingsBehavior = async () => false
  const settingStore = {
    settings: settingsRef,
    loading: ref(false),
    loadedAccountId: '',
    fetchSettings: async (accountId) => {
      const result = await settingsBehavior(accountId)
      if (result)
        settingStore.loadedAccountId = accountId
      return result
    },
  }
  const statusStore = { status: ref({ status: { level: 10 } }) }
  const toastMessages = { success: [], info: [], error: [] }
  const toast = {
    success: (msg) => toastMessages.success.push(msg),
    info: (msg) => toastMessages.info.push(msg),
    error: (msg) => toastMessages.error.push(msg),
  }

  const Analytics = loadSfcSetup('views/Analytics.vue', {
    'pinia': { storeToRefs: pickRefs },
    '@/api': { __esModule: true, default: api },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/plant-blacklist': { usePlantBlacklistStore: () => blStore },
    '@/stores/setting': { useSettingStore: () => settingStore },
    '@/stores/status': { useStatusStore: () => statusStore },
    '@/stores/toast': { useToastStore: () => toast },
    '@/utils/crop-strategies': loadSource('utils/crop-strategies.ts'),
  }, {
    vueModule: Object.assign(Object.create(vue), { onUnmounted: () => {} }),
  })
  const { bindings: b, scope } = runSetup(Analytics)
  t.after(() => {
    b.clearUndoState()
    scope.stop()
  })

  await flush()
  // 初始 fetchSettings 失败（返回 false），不能显示 max_exp 策略。
  assert.equal(b.settingsLoadFailed.value, true)
  assert.equal(b.currentStrategy.value, '')
  assert.notEqual(b.currentStrategyLabel.value, '最大经验/时')

  // 读取中状态
  const pendingSettings = deferred()
  settingsBehavior = () => pendingSettings.promise
  b.retryLoadSettings()
  assert.equal(b.settingsLoadFailed.value, false)
  assert.equal(b.settingsReady.value, false)
  assert.equal(b.currentStrategy.value, '')
  pendingSettings.resolve(false)
  await flush()

  // 读取成功后 bag_smart 正确显示策略与专用文案逻辑
  settingsBehavior = async () => true
  settingsRef.value = { plantingStrategy: 'bag_smart', preferredSeedId: 0 }
  b.retryLoadSettings()
  await flush()
  assert.equal(b.settingsReady.value, true)
  assert.equal(b.currentStrategy.value, 'bag_smart')
  assert.equal(b.currentStrategyLabel.value, '背包智能种植')
  assert.equal(b.currentStrategyBestPlant.value, null)

  // 批量加入只作用于当前筛选后的可见列表：关键词「莓」命中草莓(102 已在)、蓝莓(103 未加)
  b.blacklistKeyword.value = '莓'
  assert.deepEqual(b.blacklistCandidateRows.value.map(r => r.seedId), [102, 103])
  b.handleAddAllToBlacklist()
  assert.equal(b.blacklistConfirm.show, true)
  assert.equal(batchCalls.length, 0, '未确认前不发批量请求')
  assert.match(b.blacklistConfirm.message, /关键词「莓」/)
  assert.match(b.blacklistConfirm.message, /2 个作物/)
  assert.match(b.blacklistConfirm.message, /已在黑名单将跳过/)
  await b.executeBlacklistConfirm()
  assert.deepEqual(batchCalls[0], ['addAll', [103]])
  assert.match(toastMessages.success.at(-1), /实际新增 1 个/)
  assert.match(toastMessages.success.at(-1), /跳过 1 个/)
  assert.equal(b.blacklistConfirm.show, false)

  // 清空确认 + 一键撤销恢复
  b.handleClearBlacklist()
  assert.equal(b.blacklistConfirm.danger, true)
  assert.equal(blState.value.includes(102), true, '确认前不清空')
  await b.executeBlacklistConfirm()
  assert.deepEqual(blState.value, [])
  assert.deepEqual(b.undoClearIds.value, [102, 103])
  await b.handleUndoClear()
  assert.deepEqual([...blState.value].sort(), [102, 103])
  assert.equal(b.undoClearIds.value, null)

  const source = readSrc('views/Analytics.vue')
  assert.match(source, /正在加载黑名单…/)
  assert.match(source, /黑名单加载失败/)
  assert.match(source, /撤销清空/)
  assert.match(source, /背包优先：按背包已有种子智能匹配/)
  assert.match(source, /策略读取中…/)
  assert.match(source, /策略读取失败/)
})

test('43: OperationLedger 按币种+原因分组、不混币趋势、刷新保留旧列表与错误重载状态', async (t) => {
  const currencyData = {
    entries: [
      { time: 1700000000000, currency: 'gold', delta: 100, balance: 1100, reason: '商城购买' },
      { time: 1700000100000, currency: 'coupon', delta: -50, balance: 450, reason: '商城购买' },
      { time: 1700000200000, currency: 'gold', delta: -30, balance: 1070, reason: '商城购买' },
    ],
    summary: {
      gold: { income: 100, expense: 30, net: 70, count: 2 },
      coupon: { income: 0, expense: 50, net: -50, count: 1 },
      diamond: { income: 0, expense: 0, net: 0, count: 0 },
      goldBean: { income: 0, expense: 0, net: 0, count: 0 },
    },
    total: 3,
  }
  let mode = 'ok'
  let pendingGet = null
  const api = {
    get: (url, options) => {
      if (pendingGet)
        return pendingGet.promise
      if (mode === 'fail')
        return Promise.reject(new Error('账本服务不可用'))
      if (url === '/api/currency-ledger') {
        const filter = options?.params?.currency
        const entries = filter ? currencyData.entries.filter(e => e.currency === filter) : currencyData.entries
        return Promise.resolve({ data: { ok: true, data: { ...currencyData, entries } } })
      }
      return Promise.resolve({ data: { ok: true, data: [] } })
    },
  }
  const accountStore = { currentAccountId: ref('a1') }
  const Ledger = loadSfcSetup('views/OperationLedger.vue', {
    'pinia': { storeToRefs: pickRefs },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (e, f) => e?.message || f },
    '@/stores/account': { useAccountStore: () => accountStore },
    'vue-router': { useRoute: () => ({ meta: {} }) },
  })
  const { bindings: b, scope } = runSetup(Ledger)
  t.after(() => scope.stop())

  b.mode.value = 'currency'
  await flush()
  assert.equal(b.currencyEntries.value.length, 3)
  assert.equal(b.currencyCategories.value.length, 2, '同原因不同币种必须拆开')
  const goldCat = b.currencyCategories.value.find(c => c.currency === 'gold')
  const couponCat = b.currencyCategories.value.find(c => c.currency === 'coupon')
  assert.equal(goldCat.net, 70)
  assert.equal(goldCat.count, 2)
  assert.equal(goldCat.currencyLabel, '金币')
  assert.equal(couponCat.net, -50)
  assert.notEqual(goldCat.key, couponCat.key)
  assert.deepEqual(b.currencyTrendPoints.value, [], '全部货币时不合并计算趋势总和')

  // 筛选金币后趋势只统计金币
  b.currencyFilter.value = 'gold'
  await flush()
  assert.equal(b.currencyTrendPoints.value.length, 1)
  assert.equal(b.currencyTrendPoints.value[0].income, 100)
  assert.equal(b.currencyTrendPoints.value[0].expense, 30)
  b.currencyFilter.value = ''
  await flush()

  // 手动刷新期间保留旧列表
  const slowRefresh = deferred()
  pendingGet = slowRefresh
  const refreshPromise = b.refresh()
  assert.equal(b.loading.value, true)
  assert.equal(b.currencyEntries.value.length, 3, '刷新中不能清空旧列表')
  slowRefresh.resolve({ data: { ok: true, data: currencyData } })
  await refreshPromise
  pendingGet = null

  // 刷新失败保留数据并写入 error
  mode = 'fail'
  await b.refresh()
  assert.equal(b.loading.value, false)
  assert.match(b.error.value, /账本服务不可用/)
  assert.equal(b.currencyEntries.value.length, 3, '失败后保留旧数据')

  const source = readSrc('views/OperationLedger.vue')
  assert.match(source, /重新加载/)
  assert.match(source, /最近 200 条明细/)
  assert.match(source, /不受当前币种筛选/)
})

test('44/89: SolarCalendar 答错内嵌正确答案且不关弹窗、失败保留日历、distance 与奖励名精确显示', async (t) => {
  const makeCalendar = (overrides = {}) => ({
    serverTime: 1700000000,
    defaultEventId: 401,
    seasons: [{
      id: 1,
      name: '冬季',
      eventIds: [401],
      litCount: 0,
      totalCount: 1,
      rewards: [{ id: 1, name: '金币袋', count: 50, image: '' }],
      claimed: false,
      canClaim: false,
    }],
    events: [{
      id: 401,
      name: '大雪',
      description: '农历十月二十',
      startTime: 1699990000,
      endTime: 1700100000,
      status: 2,
      directClaimed: false,
      quizClaimed: false,
      quizWrongToday: false,
      wrongOptions: [],
      question: '1+1=?',
      options: ['A.1', 'B.2'],
      answerIndex: 1,
      errorTips: '答错明日再来',
      questionRewards: [{ id: 2, name: '金豆', count: 2 }],
      rewards: [{ id: 1, name: '金币', count: 10 }],
      canAnswer: true,
      canClaim: true,
      ...overrides,
    }],
  })

  let calendar = makeCalendar()
  let postImpl = async () => ({ data: { ok: true, data: {} } })
  const api = {
    get: async () => {
      if (getShouldFail)
        throw new Error('手动刷新超时')
      return { data: { ok: true, data: calendar } }
    },
    post: (...args) => postImpl(...args),
  }
  let getShouldFail = false
  const accountStore = {
    currentAccountId: ref('a1'),
    currentAccount: ref({ running: true }),
  }
  const toastCalls = { success: [], warning: [], info: [], error: [] }
  const toast = {
    success: msg => toastCalls.success.push(msg),
    warning: msg => toastCalls.warning.push(msg),
    info: msg => toastCalls.info.push(msg),
    error: msg => toastCalls.error.push(msg),
  }

  const SolarCalendar = loadSfcSetup('views/SolarCalendar.vue', {
    '@vueuse/core': { useIntervalFn: () => ({ pause() {}, resume() {} }) },
    'pinia': { storeToRefs: pickRefs },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (e, f) => e?.response?.data?.error || e?.message || f },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/toast': { useToastStore: () => toast },
    '@/utils/solar-calendar': loadSource('utils/solar-calendar.ts'),
  }, {
    vueModule: Object.assign(Object.create(vue), { onUnmounted: () => {} }),
  })
  const { bindings: b, scope } = runSetup(SolarCalendar)
  t.after(() => scope.stop())
  await flush()

  assert.ok(b.data.value, '初始日历应加载成功')
  assert.equal(b.distance(3660), '1小时1分')
  assert.equal(b.distance(3600), '1小时')
  assert.equal(b.distance(1800), '30分钟')
  assert.equal(b.distance(3599), '1小时')
  assert.equal(b.distance(90000), '1天1小时')

  // 答错：弹窗不关闭、内嵌正确答案与所选答案，不弹 success toast
  b.openQuestion(b.data.value.events[0])
  b.answer.value = 0
  calendar = makeCalendar({ quizWrongToday: true, canAnswer: false, wrongOptions: [0] })
  postImpl = async () => ({ data: { ok: true, data: { correct: false, rewards: [], calendar } } })
  await b.submitCurrentAnswer()
  assert.equal(b.questionId.value, 401, '答错后保留 questionId，不立即关弹窗')
  assert.ok(b.answerResult.value)
  assert.equal(b.answerResult.value.correct, false)
  assert.equal(b.answerResult.value.correctAnswerText, 'B. 2')
  assert.equal(b.answerResult.value.selectedText, 'A. 1')
  assert.equal(toastCalls.success.length, 0, '答错不能弹绿色 success toast')
  assert.equal(toastCalls.info.length, 1)

  b.closeQuestion()
  assert.equal(b.questionId.value, 0)
  assert.equal(b.answerResult.value, null)

  // 答对：toast 成功并在弹窗内展示奖励，点「知道了」关闭
  calendar = makeCalendar()
  b.openQuestion(b.data.value.events[0])
  b.answer.value = 1
  const rewardCalendar = makeCalendar({ quizClaimed: true, canAnswer: false })
  postImpl = async () => ({ data: { ok: true, data: { correct: true, rewards: [{ id: 2, name: '金豆', count: 2 }], calendar: rewardCalendar } } })
  await b.submitCurrentAnswer()
  assert.equal(b.answerResult.value.correct, true)
  assert.equal(b.answerResult.value.rewardText, '金豆 ×2')
  assert.equal(b.questionId.value, 401)
  assert.equal(toastCalls.success.length, 1)
  b.closeQuestion()

  // action 失败：保留 data 与弹窗，错误写入顶部 banner 与弹窗内提示
  calendar = makeCalendar()
  b.data.value = calendar
  b.questionId.value = 401
  postImpl = async () => {
    throw new Error('提交网络异常')
  }
  await b.request('answer', { id: 401, optionIndex: 1, expectedQuestion: '1+1=?', expectedQuizVersion: undefined })
  assert.equal(vue.toRaw(b.data.value), calendar, 'action 失败绝不把 data 清空')
  assert.equal(b.questionId.value, 401, 'action 失败保留弹窗')
  assert.match(b.error.value, /提交网络异常/)
  assert.match(b.actionError.value, /提交网络异常/)

  // 手动 GET 刷新失败：有旧数据时保留 data 与 error 横幅
  getShouldFail = true
  await b.request()
  assert.equal(vue.toRaw(b.data.value), calendar)
  assert.match(b.error.value, /手动刷新超时/)

  const source = readSrc('views/SolarCalendar.vue')
  const chipNameCount = (source.match(/class="chip__name"/g) || []).length
  assert.equal(chipNameCount, 3, '三处奖励 chips 都要显示名称')
  assert.match(source, /知道了/)
  assert.doesNotMatch(source, /data\.value = null\s*\n\s*questionId\.value = 0/)
})
