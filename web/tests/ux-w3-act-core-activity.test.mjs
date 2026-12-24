import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const vue = require('vue')
const { createPinia, disposePinia } = require('pinia')
const { effectScope, nextTick, reactive } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SRC_DIR = path.join(WEB_DIR, 'src')

function readSource(relativePath) {
  return fs.readFileSync(path.join(SRC_DIR, relativePath), 'utf8')
}

function loadSfcSetup(relativePath, imports = {}) {
  const filename = path.join(SRC_DIR, relativePath)
  const source = fs.readFileSync(filename, 'utf8')
  const { descriptor, errors } = parse(source, { filename })
  assert.deepEqual(errors, [], `${relativePath} SFC 解析失败`)
  const compiled = compileScript(descriptor, { id: 'ux-w3-act-core', inlineTemplate: false })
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
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    return fallbackRequire(id)
  }, mod, mod.exports)
  return mod.exports.default || mod.exports
}

function runSfcSetup(component, props, emitted) {
  const scope = effectScope()
  let bindings
  scope.run(() => {
    bindings = component.setup(props, {
      expose() {},
      emit: (event, ...args) => { emitted?.push([event, ...args]) },
      attrs: {},
      slots: {},
    })
  })
  return { bindings, scope }
}

function installWebStorageStub(t, seed = {}) {
  const localMap = new Map(Object.entries(seed.local || {}))
  const sessionMap = new Map(Object.entries(seed.session || {}))
  const makeStorage = map => ({
    getItem: key => (map.has(String(key)) ? map.get(String(key)) : null),
    setItem: (key, value) => map.set(String(key), String(value)),
    removeItem: key => map.delete(String(key)),
    clear: () => map.clear(),
  })
  const prevLocal = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const prevSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: makeStorage(localMap) })
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, value: makeStorage(sessionMap) })
  t.after(() => {
    if (prevLocal) Object.defineProperty(globalThis, 'localStorage', prevLocal)
    else delete globalThis.localStorage
    if (prevSession) Object.defineProperty(globalThis, 'sessionStorage', prevSession)
    else delete globalThis.sessionStorage
  })
  return { localMap, sessionMap }
}

test('87: normalizeQingMei 保留材料单价、报价倍率与特惠商城 offers，缺失时不伪造 1', () => {
  const { normalizeQingMei } = loadSource('stores/activity-center.ts', {
    '@/api': { __esModule: true, default: {} },
  })
  const normalized = normalizeQingMei({
    activityId: '2026121702',
    name: '琼酿换万金',
    ingredients: [
      { uid: '1001', id: 40017, count: '6', qingMeiUnitGold: 4, mutantTypes: ['2'], mutantTypeNames: ['金'] },
      { uid: '1002', id: 40017, count: '3' },
    ],
    quoteRate: 1.25,
    mallOffers: [
      {
        goodsId: '9001',
        kind: 'coupon',
        name: '黑布林点券礼包',
        price: { id: '1002', name: '点券', count: '120', balance: '600' },
        limit: { type: 1, typeName: '每日限购', bought: 1, max: 5, remaining: 4 },
        purchasable: true,
        rewards: [{ id: '20017', name: '黑布林种子', count: '10' }],
      },
      {
        goodsId: '9002',
        kind: 'diamond',
        name: '黑布林钻石礼包',
        price: { id: '1004', name: '钻石', count: '30' },
        limit: null,
        purchasable: false,
        unavailableReason: '余额不足',
      },
    ],
  })

  assert.equal(normalized.ingredients[0].qingMeiUnitGold, 4, '材料单价不能归一化成 1')
  assert.equal(normalized.ingredients[1].qingMeiUnitGold, undefined, '未下发单价时保持 undefined')
  assert.equal(normalized.quoteRate, 1.25)
  assert.equal(normalized.mallOffers.length, 2)
  assert.equal(normalized.mallOffers[0].kind, 'coupon')
  assert.equal(normalized.mallOffers[0].goodsId, '9001')
  assert.equal(normalized.mallOffers[0].price.count, '120')
  assert.equal(normalized.mallOffers[0].limit.remaining, 4)
  assert.equal(normalized.mallOffers[0].purchasable, true)
  assert.equal(normalized.mallOffers[1].purchasable, false)

  const missing = normalizeQingMei({ activityId: '2026121702', quoteRate: null })
  assert.equal(missing.quoteRate, null, '报价倍率缺失时应为 null，不默认 1.1')
  assert.deepEqual(missing.mallOffers, [])
})

test('84: weather catalog 保留 owned/available/reason，研究节点保留 affordable（缺省 true）', () => {
  const { normalizeWeather } = loadSource('stores/activity-center.ts', {
    '@/api': { __esModule: true, default: {} },
  })
  const local = normalizeWeather({
    activity: { id: '1', name: '雨落成诗' },
    inventory: [{ id: '1027', count: '10', name: '雷电徽章' }],
    shop: {
      goodsId: '200',
      item: { id: '5001', name: '天气采集瓶', count: '1' },
      cost: { id: '1001', name: '金豆豆', count: '1000' },
      statusCode: '0',
      owned: true,
      available: false,
      reason: '今日已经兑换过天气采集瓶',
    },
    research: {
      nodes: [
        { node_id: '1', statusCode: '2', availableByStatus: true, affordable: false, cost: { id: '1027', count: '50' } },
        { node_id: '2', statusCode: '2', availableByStatus: true, cost: { id: '1027', count: '80' } },
      ],
    },
  })
  assert.equal(local.catalog[0].available, false)
  assert.equal(local.catalog[0].owned, true)
  assert.equal(local.catalog[0].reason, '今日已经兑换过天气采集瓶')
  assert.equal(local.research[0].affordable, false)
  assert.equal(local.research[0].claimable, true)
  assert.equal(local.research[0].cost.count, '50')
  assert.equal(local.research[1].affordable, true, '缺省 affordable 时按 true 兼容')

  const upstream = normalizeWeather({
    catalog: [{ id: 'g1', item: { id: '5001' }, cost: { id: '1001', count: '100' } }],
    research: [{ id: 'n1', claimable: true, cost: { id: '1027', count: '20' } }],
  })
  assert.equal(upstream.catalog[0].available, true)
  assert.equal(upstream.research[0].affordable, true)
})

function setupActivityStore(t, apiHandlers) {
  installWebStorageStub(t, { local: { current_account_id: 'acc-1' } })
  const api = {
    get: async (url, config) => {
      if (apiHandlers.get) return apiHandlers.get(url, config)
      throw new Error(`unexpected GET ${url}`)
    },
    post: async (url, body, config) => {
      if (apiHandlers.post) return apiHandlers.post(url, body, config)
      throw new Error(`unexpected POST ${url}`)
    },
  }
  const { useActivityCenterStore } = loadSource('stores/activity-center.ts', {
    '@/api': { __esModule: true, default: api },
  })
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  return useActivityCenterStore(pinia)
}

test('66/82: store noticeType 区分成功与普通提示，weatherFriendsError 开始清空/失败写入/成功清空', async (t) => {
  let friendsShouldFail = true
  const store = setupActivityStore(t, {
    get: async () => {
      if (friendsShouldFail)
        return { data: { ok: false, error: '好友接口超时' } }
      return { data: { ok: true, data: { friends: [{ gid: '1001', name: '小明' }] } } }
    },
    post: async (url) => {
      if (url.includes('/friends/scan'))
        return { data: { ok: true, data: { friends: [] } } }
      return { data: { ok: true, data: { message: '购买成功', rewards: [{ id: '5001', count: '1', name: '天气采集瓶' }] } } }
    },
  })

  const friendsOk = await store.loadWeatherFriends('acc-1')
  assert.equal(friendsOk, false)
  assert.equal(store.weatherFriendsError, '好友接口超时')
  assert.equal(store.actionError, '好友接口超时')

  friendsShouldFail = false
  const friendsOk2 = await store.loadWeatherFriends('acc-1')
  assert.equal(friendsOk2, true)
  assert.equal(store.weatherFriendsError, '')
  assert.equal(store.weatherFriends.length, 1)
  store.clearActionMessages()

  // 扫描被好友任务让路：notice 为中性提示而非成功
  await store.inspectWeatherFriend('acc-1', '1001')
  assert.match(store.notice, /正在执行|稍后/)
  assert.equal(store.noticeType, 'info')

  // 明确成功的操作写 success
  store.clearActionMessages()
  await store.buyWeatherBottle('acc-1', 1)
  assert.equal(store.notice, '购买成功')
  assert.equal(store.noticeType, 'success')
  store.clearActionMessages()
  assert.equal(store.notice, '')
  assert.equal(store.actionError, '')
})

test('67/83/84/85/82: WeatherActivityView 恢复好友、排队补扫 B、购买/研究先确认、5004 名称统一', async (t) => {
  const { sessionMap } = installWebStorageStub(t, { session: { 'weather_selected_friend:acc-1': '1002' } })
  const component = loadSfcSetup('components/activity/gameplays/weather/WeatherActivityView.vue', {
    'vue-router': { useRouter: () => ({ push: () => Promise.resolve() }) },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: 'acc-1' }) },
  })

  const baseFriend = (gid, name) => ({
    gid, name, level: 10, avatarUrl: '', inspected: false, inspectedAt: null, scanError: '',
    availability: 'unknown', availabilityReason: '', canCollect: false, eligibleCloudLandIds: [], weather: {},
  })
  const props = reactive({
    activity: {
      inventory: { known: true, rainBottle: { count: '2', name: '雷雨召唤瓶' }, lightningAttractBottle: { name: '霹雳引雷瓶' } },
      catalog: [{ id: '200', name: '补给', available: false, reason: '今日已经兑换过天气采集瓶', item: { name: '天气采集瓶', count: '1' }, cost: { name: '金豆豆', count: '1000' } }],
      friends: [],
      research: [{ id: '1', claimable: true, claimed: false, affordable: false, cost: { count: '50', name: '雷电徽章' }, reward: { name: '徽章奖励' } }],
      tasks: [],
      balances: { known: true, badge: '10' },
    },
    pendingResearch: false,
    pendingBuy: false,
    pendingCollect: false,
    pendingSummon: false,
    inspectingGid: '1001',
    loadingFriends: true,
    friendsError: '',
  })
  const emitted = []
  const { bindings, scope } = runSfcSetup(component, props, emitted)
  t.after(() => scope.stop())

  assert.equal(bindings.selectedFriendGid.value, '1002', '初始空列表不应清掉 sessionStorage 恢复的 gid')
  props.activity = { ...props.activity, friends: [baseFriend('1001', '甲'), baseFriend('1002', '乙'), baseFriend('1003', '丙')] }
  props.loadingFriends = false
  await nextTick()
  await nextTick()
  assert.equal(bindings.selectedFriendGid.value, '1002', '好友列表加载完成后仍保留存在的好友选择')

  // 扫描 1001 未结束时点好友 1003：先记录排队，等 1001 结束后自动补扫
  bindings.chooseFriend(props.activity.friends[2])
  assert.equal(bindings.selectedFriendGid.value, '1003')
  assert.equal(bindings.queuedInspectGid.value, '1003')
  assert.equal(emitted.filter(([ev]) => ev === 'inspect').length, 0, '扫描中不应并发发新扫描')

  props.inspectingGid = ''
  await nextTick()
  assert.deepEqual(emitted.filter(([ev]) => ev === 'inspect'), [['inspect', '1003']], '当前扫描结束后必须自动补扫 B')
  assert.equal(bindings.queuedInspectGid.value, '')

  // 购买不可用时不能进入确认
  bindings.requestBuy()
  assert.equal(bindings.confirmKind.value, '', 'available === false 时不能发起购买确认')

  // 研究不可负担时不能发起，改可负担后先弹确认再 emit
  bindings.requestResearch(props.activity.research[0])
  assert.equal(emitted.filter(([ev]) => ev === 'light').length, 0)
  props.activity = { ...props.activity, research: [{ ...props.activity.research[0], affordable: true }] }
  bindings.requestResearch(props.activity.research[0])
  assert.equal(bindings.confirmKind.value, 'research')
  assert.match(bindings.confirmMessage.value, /50/)
  assert.equal(emitted.filter(([ev]) => ev === 'light').length, 0, '确认前不发研究请求')
  bindings.executeConfirmed()
  assert.deepEqual(emitted.filter(([ev]) => ev === 'light'), [['light', '1']])
  assert.equal(sessionMap.get('weather_selected_friend:acc-1'), '1003', '选择变化持久化到按账号 sessionStorage')
})

test('90: SolarTermsTab canClaim 同时校验 claimable 与 locked，按钮文案同步区分', async (t) => {
  const component = loadSfcSetup('components/activity/SolarTermsTab.vue')
  const now = 1700000000000
  const term = (overrides = {}) => ({
    id: 't1', name: '立冬', claimable: true, locked: false, claimed: false,
    startTime: now - 3600_000, endTime: now + 3600_000, rewards: [], ...overrides,
  })
  const props = reactive({ solar: { currentTermId: 't1', terms: [term()] }, now, pending: false })
  const { bindings, scope } = runSfcSetup(component, props)
  t.after(() => scope.stop())

  assert.equal(bindings.canClaim.value, true)
  assert.equal(bindings.buttonLabel.value, '领取')

  props.solar = { currentTermId: 't1', terms: [term({ claimable: false })] }
  assert.equal(bindings.canClaim.value, false)
  assert.equal(bindings.buttonLabel.value, '暂不可领取')

  props.solar = { currentTermId: 't1', terms: [term({ claimable: true, locked: true })] }
  assert.equal(bindings.canClaim.value, false)
  assert.equal(bindings.buttonLabel.value, '未解锁')
})

test('所有本次修改的 SFC 模板均可编译，并包含关键交互契约', () => {
  const files = [
    'views/ActivityCenter.vue',
    'views/activity-center/ActivityDirectoryPage.vue',
    'views/activity-center/WeatherActivityPage.vue',
    'components/activity/gameplays/weather/WeatherActivityView.vue',
    'views/activity-center/QixiActivityPage.vue',
    'components/activity/gameplays/qixi/QixiActivityView.vue',
    'views/activity-center/SnowVillagePage.vue',
    'components/activity/SolarTermsTab.vue',
    'components/activity/RewardItem.vue',
    'components/activity/QingMeiBrewTab.vue',
  ]
  for (const relativePath of files) {
    const filename = path.join(SRC_DIR, relativePath)
    const { descriptor, errors } = parse(readSource(relativePath), { filename })
    assert.deepEqual(errors, [], `${relativePath} 解析失败`)
    const result = compileTemplate({ source: descriptor.template.content, filename, id: 'ux-w3-act-core' })
    assert.deepEqual(result.errors, [], `${relativePath} 模板编译失败: ${result.errors.join(', ')}`)
  }

  const center = readSource('views/ActivityCenter.vue')
  assert.doesNotMatch(center, /selectedYishuAvailable,/)
  const globalWatch = center.slice(center.indexOf('watch([notice, actionError]'))
  assert.ok(!globalWatch.slice(0, globalWatch.indexOf('watch(stellarDetailsAvailable')).includes('clearActionMessages()'), '全局 watcher 不能清空内联消息')
  assert.match(center, /通知|notification\.info/)
  assert.match(center, /以薯交易窗口已结束，出售\/兑换暂不可用，你未提交的输入已保留/)

  const directory = readSource('views/activity-center/ActivityDirectoryPage.vue')
  assert.match(directory, /error && hasActivities/)
  assert.match(directory, /activityCardInteractive\(activity\) \? 'button' : 'span'/)
  assert.match(directory, /交易时段未开放（详见活动规则）/)

  const weatherView = readSource('components/activity/gameplays/weather/WeatherActivityView.vue')
  assert.match(weatherView, /使用\$\{ITEM_5004_NAME\}/)
  assert.match(weatherView, /当前持有/)
  assert.match(weatherView, /将在当前读取结束后自动读取该好友/)

  const snow = readSource('views/activity-center/SnowVillagePage.vue')
  assert.match(snow, /技术调试信息（普通玩家无需查看）/)
  assert.ok(!/<details[^>]*class="debug-details"[^>]*\bopen\b/.test(snow), '技术调试信息 details 默认必须关闭')

  const reward = readSource('components/activity/RewardItem.vue')
  assert.match(reward, /<span class="reward-item__name">\{\{ name \}\}<\/span>/)
})
