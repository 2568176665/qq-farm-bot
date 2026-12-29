import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import ts from 'typescript'
import * as vue from 'vue'
import { loadSource } from './load-source.mjs'
import { saveBulkAccountSettings, saveBulkAccountSettingsBatch } from '../src/utils/bulk-account-settings.mjs'

const settingsSource = readFileSync(new URL('../src/views/Settings.vue', import.meta.url), 'utf8')
const formSource = readFileSync(new URL('../src/components/settings/AutomationSettingsForm.vue', import.meta.url), 'utf8')
const accountRuntimeModule = loadSource('utils/account-runtime.ts', {})

function getApiErrorMessageMock(error, fallback = '请求失败') {
  const candidate = error
  const data = candidate?.response?.data || (candidate && typeof candidate === 'object' ? candidate : null)
  return String(data?.error || data?.message || candidate?.message || fallback)
}

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: k => (map.has(String(k)) ? map.get(String(k)) : null),
    setItem: (k, v) => { map.set(String(k), String(v)) },
    removeItem: (k) => { map.delete(String(k)) },
  }
}

function storeToRefsMock(store) {
  const out = {}
  for (const key of Object.keys(store)) {
    const value = store[key]
    if (vue.isRef(value))
      out[key] = value
    else
      out[key] = vue.computed({ get: () => store[key], set: v => { store[key] = v } })
  }
  return out
}

function defaultOfflineConfig() {
  return {
    channel: 'webhook',
    endpoint: '',
    token: '',
    secret: '',
    channels: [],
    notificationTypes: { offline: true, mysteryArrival: false, mysteryPurchase: false },
    title: '默认标题',
    msg: '默认内容',
    offlineDeleteSec: 0,
  }
}

function createBaseSettingsData() {
  return {
    plantingStrategy: 'max_exp',
    preferredSeedId: 0,
    bagSeedPriority: [],
    bagSeedMultiLandReservationEnabled: false,
    bagSeedLandTypes: {},
    bagSeedDefaultLandTypes: [],
    bagSeedFallbackStrategy: 'level',
    plantingLandOverrides: {},
    twoByTwoRegion: { enabled: false, landIds: [] },
    intervals: { farmMin: 2, farmMax: 5, friendMin: 10, friendMax: 15 },
    friendQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
    friendStealQuietHours: { enabled: false, start: '23:00', end: '07:00', continueFarm: true },
    stealDelaySeconds: 0,
    stealMatureDelayMinutes: 0,
    plantOrderRandom: false,
    plantDelaySeconds: 0,
    emailClaimHour: 10,
    kickoutRelogin: true,
    kickoutDelayMinutes: null,
    offlineReminder: defaultOfflineConfig(),
    automation: { farm: true, friend: false, fertilizer_buy_organic: false, fertilizer_buy_normal: false },
  }
}

async function flushAsync(rounds = 8) {
  for (let i = 0; i < rounds; i++) {
    await vue.nextTick()
    await new Promise(resolve => setImmediate(resolve))
  }
}

function createHarness(t, options = {}) {
  const oldWindow = globalThis.window
  const oldLocalStorage = globalThis.localStorage

  const storage = createStorage(options.localStorageInit || {})
  const windowMock = {
    confirm: () => true,
    location: { href: '' },
    addEventListener() {},
    removeEventListener() {},
  }
  globalThis.localStorage = storage
  globalThis.window = windowMock

  const scope = vue.effectScope()
  t.after(() => {
    scope.stop()
    globalThis.window = oldWindow
    if (oldLocalStorage === undefined)
      delete globalThis.localStorage
    else
      globalThis.localStorage = oldLocalStorage
  })

  const toasts = []
  const toast = {
    info: msg => toasts.push({ type: 'info', message: msg }),
    success: msg => toasts.push({ type: 'success', message: msg }),
    warning: msg => toasts.push({ type: 'warning', message: msg }),
    error: msg => toasts.push({ type: 'error', message: msg }),
  }
  const routerPushes = []
  const route = vue.reactive({ query: options.routeQuery || {}, meta: options.routeMeta || {} })
  const router = {
    push: (...args) => { routerPushes.push(args); return Promise.resolve() },
    replace: () => Promise.resolve(),
  }

  const accountStore = vue.reactive({
    accounts: options.accounts || [
      { id: 'acc-1', name: '账号甲', running: false, runtimeState: 'stopped' },
      { id: 'acc-2', name: '账号乙', running: false, runtimeState: 'stopped' },
    ],
    currentAccountId: options.currentAccountId !== undefined ? options.currentAccountId : 'acc-1',
    loading: false,
    accountsError: '',
    fetchAccountsCalls: 0,
    async fetchAccounts() {
      this.fetchAccountsCalls++
      if (options.fetchAccountsImpl)
        return options.fetchAccountsImpl(this)
    },
    selectAccount(id) { this.currentAccountId = String(id) },
    startCalls: [],
    stopCalls: [],
    async startAccount(id) { this.startCalls.push(id) },
    async stopAccount(id) { this.stopCalls.push(id) },
    async deleteAccount(id) {
      if (options.deleteAccountImpl)
        return options.deleteAccountImpl(id)
    },
  })

  const settingsStore = vue.reactive({
    settings: null,
    loading: false,
    loadedAccountId: '',
    supportsPushChannels: true,
    savedCalls: [],
    async fetchSettings(accountId) {
      if (options.fetchSettingsImpl)
        return options.fetchSettingsImpl(this, accountId)
      const data = createBaseSettingsData()
      this.settings = JSON.parse(JSON.stringify({ ...data, accountTag: accountId }))
      this.loadedAccountId = accountId
      return true
    },
    async saveSettings(accountId, payload) {
      this.savedCalls.push({ accountId, payload: JSON.parse(JSON.stringify(payload)) })
      if (options.saveSettingsImpl)
        return options.saveSettingsImpl(accountId, payload)
      return { ok: true }
    },
    async saveOfflineConfig() { return { ok: true } },
  })

  const userStore = {
    changePasswordCalls: [],
    async changePassword(oldPwd, newPwd) {
      userStore.changePasswordCalls.push([oldPwd, newPwd])
      return options.changePasswordImpl ? options.changePasswordImpl(oldPwd, newPwd) : { ok: true }
    },
    logout() {},
  }

  const statusStore = vue.reactive({
    status: null,
    realtimeReconnectCount: 0,
  })

  const apiCalls = []
  const api = {
    async get(url, config) {
      apiCalls.push({ method: 'GET', url, config })
      if (options.apiGet)
        return options.apiGet(url, config)
      return { data: { ok: true, data: {} } }
    },
    async post(url, body, config) {
      apiCalls.push({ method: 'POST', url, body, config })
      if (options.apiPost)
        return options.apiPost(url, body, config)
      return { data: { ok: true } }
    },
  }

  const unsavedGuardCalls = []
  const lifecycle = { mount: [], unmount: [] }
  const vueMock = {
    ...vue,
    onMounted: fn => lifecycle.mount.push(fn),
    onBeforeUnmount: fn => lifecycle.unmount.push(fn),
  }

  const imports = {
    'vue': vueMock,
    'pinia': { storeToRefs: storeToRefsMock },
    'vue-router': { useRoute: () => route, useRouter: () => router },
    'naive-ui/es/button': { NButton: {} },
    'naive-ui/es/checkbox': { NCheckbox: {}, NCheckboxGroup: {} },
    'naive-ui/es/tabs': { NTab: {} },
    'naive-ui/es/time-picker': { NTimePicker: {} },
    '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
    '@/utils/password': loadSource('utils/password.ts', {}),
    '@/utils/account-runtime': accountRuntimeModule,
    '@/utils/bulk-account-settings.mjs': { saveBulkAccountSettings, saveBulkAccountSettingsBatch },
    '@/composables/useUnsavedEditGuard': {
      useUnsavedEditGuard: (dirty, opts) => unsavedGuardCalls.push({ dirty, opts }),
    },
    '@/stores/account': {
      getPlatformClass: () => '',
      getPlatformLabel: () => '',
      useAccountStore: () => accountStore,
    },
    '@/stores/setting': {
      getPushChannelLabel: (c) => String(c),
      normalizeOfflineConfig: (src) => ({
        ...defaultOfflineConfig(),
        ...(src || {}),
        notificationTypes: { ...defaultOfflineConfig().notificationTypes, ...(src?.notificationTypes || {}) },
      }),
      useSettingStore: () => settingsStore,
    },
    '@/stores/status': { useStatusStore: () => statusStore },
    '@/stores/toast': { useToastStore: () => toast },
    '@/stores/user': { useUserStore: () => userStore },
    '@/stores/app-update': { useAppUpdateStore: () => ({ setEditGuard() {}, removeEditGuard() {} }) },
    '@/stores/qqBotPush': { useQqBotPushStore: () => ({ config: { channelEnabled: false } }) },
  }

  const script = settingsSource.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script)
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const requireMock = id => (Object.hasOwn(imports, id) ? imports[id] : {})

  const names = [
    'activeTab', 'passwordCardRef', 'passwordCardHighlight', 'scrollToPasswordCard', 'handleChangePassword', 'passwordForm',
    'openSettings', 'toggleAccount', 'isAccountToggleDisabled', 'getAccountToggleLabel', 'togglingIds',
    'confirmClearStopped', 'showClearStoppedConfirm', 'clearStoppedFailures',
    'systemConfigLoading', 'systemConfigLoaded', 'systemConfigError', 'systemConfigSaving', 'systemConfigResetting',
    'loadSystemConfig', 'handleSaveSystemConfig', 'openResetSystemConfigConfirm', 'handleResetSystemConfig',
    'showResetSystemConfigConfirm', 'resetSystemConfigError',
    'saveAutomationSettings', 'confirmSaveAutomationWithFertilizer', 'showFertilizerBuyConfirm',
    'automationSaveNotice', 'fertilizerBuyResult', 'retryFertilizerAutoBuy',
    'localStrategySettings', 'localAutomationSettings', 'localOffline', 'localSystemConfig',
    'hasUnsavedSettings', 'hasRestoredDraft', 'discardRestoredDraft', 'reloadCurrentAccountSettings',
    'seedOptionsError', 'bagSeedsError', 'bagSeeds', 'bagSeedsLoading', 'seedOptions',
    'retrySeedOptions', 'retryBagSeeds', 'fetchSeedOptions', 'fetchBagSeeds',
    'preferredSeedOptions', 'strategyPreviewDisplayText', 'seedOptionsUnavailable',
    'openBulkSaveConfirm', 'saveSettingsToAllAccounts', 'cancelBulkAccountSettingsSave',
    'showBulkSaveConfirm', 'bulkAccountSettingsSaving', 'bulkSaveProgress', 'bulkSaveReport',
    'isOfflineDirty', 'settingsLoadError',
  ]

  const module = { exports: {} }
  const setupFn = new Function(
    'require', 'module', 'exports', 'defineProps', 'withDefaults', 'defineEmits', 'defineExpose',
    `${outputText}\nreturn { ${names.join(', ')} }`,
  )
  const result = scope.run(() => setupFn(
    requireMock, module, module.exports, () => ({}), p => p, () => {}, () => {},
  ))

  return {
    s: result,
    scope,
    storage,
    toasts,
    routerPushes,
    route,
    accountStore,
    settingsStore,
    userStore,
    statusStore,
    api,
    apiCalls,
    unsavedGuardCalls,
    lifecycle,
    async mount() {
      for (const fn of lifecycle.mount) {
        await fn()
      }
      await flushAsync()
    },
  }
}

test('第3条：mustChangeAdminPassword 自动切 system 页签、高亮密码卡并在改密成功清除标记', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const h = createHarness(t, { localStorageInit: { mustChangeAdminPassword: '1' } })
  assert.equal(h.s.systemConfigLoading.value, true, 'systemConfigLoading 初值应为 true')
  await h.mount()
  await flushAsync()
  assert.equal(h.s.activeTab.value, 'system')
  assert.equal(h.s.passwordCardHighlight.value, true)

  h.s.passwordForm.value = { old: 'admin', new: 'newpass123', confirm: 'newpass123' }
  await h.s.handleChangePassword()
  assert.equal(h.storage.getItem('mustChangeAdminPassword'), null, '改密成功后清除强制改密标记')
  assert.equal(h.userStore.changePasswordCalls.length, 1)
  t.mock.timers.tick(1500)
  assert.equal(window.location.href, '/login')

  assert.ok(settingsSource.includes('id="admin-password-card"'))
  const passwordIdx = settingsSource.indexOf('id="admin-password-card"')
  const notifyIdx = settingsSource.indexOf('通知设置', passwordIdx)
  assert.ok(passwordIdx > 0 && notifyIdx > passwordIdx, '修改密码卡片应移到系统页签顶部区域')
  assert.ok(settingsSource.includes('@click="scrollToPasswordCard(true)"'))
})

test('第9条：账号空态三分支（加载中 / accountsError+重试 / 真无账号）', () => {
  assert.match(settingsSource, /v-if="accountStore\.loading && accounts\.length === 0"/)
  assert.match(settingsSource, /v-else-if="accountStore\.accountsError && accounts\.length === 0"[\s\S]*?@click="accountStore\.fetchAccounts\(\)"[^>]*>\s*重试/)
  assert.match(settingsSource, /v-else-if="accounts\.length === 0"[\s\S]*?暂无账号[\s\S]*?立即添加/)
})

test('第30条：loadSystemConfig 优先并发启动不被策略失败阻断，ok:false 判失败且禁止保存默认配置', async (t) => {
  let releaseStrategy
  const strategyGate = new Promise(resolve => { releaseStrategy = resolve })
  const h = createHarness(t, {
    fetchSettingsImpl: async () => {
      await strategyGate
      throw new Error('策略接口挂了')
    },
    apiGet: async (url) => {
      if (url === '/api/settings/system-config') {
        return {
          data: {
            ok: true,
            data: {
              default: { serverUrl: 'wss://default', platform: 'qq' },
              saved: { serverUrl: 'wss://saved.example', platform: 'qq', timeZone: 'Asia/Shanghai' },
              loginSettings: { wechatQrLogin: true },
              timeZones: [],
            },
          },
        }
      }
      return { data: { ok: true, data: [] } }
    },
  })

  const mountPromise = h.mount()
  await flushAsync(4)
  assert.equal(h.s.systemConfigLoaded.value, true, '策略请求仍挂起时系统配置已优先加载成功')
  assert.equal(h.s.localSystemConfig.value.serverUrl, 'wss://saved.example')
  assert.equal(h.s.systemConfigError.value, '')
  releaseStrategy()
  await mountPromise

  const h2 = createHarness(t, {
    apiGet: async url => url === '/api/settings/system-config'
      ? { data: { ok: false, error: '配置文件损坏' } }
      : { data: { ok: true, data: [] } },
  })
  await h2.s.loadSystemConfig()
  assert.equal(h2.s.systemConfigLoaded.value, false)
  assert.match(h2.s.systemConfigError.value, /配置文件损坏/)
  await h2.s.handleSaveSystemConfig()
  assert.equal(h2.apiCalls.some(c => c.method === 'POST' && c.url === '/api/settings/system-config'), false, '未成功加载前禁止保存系统配置')
})

test('第31条：未保存守卫接入 route/reload，切账号缓存草稿并在切回时恢复与放弃', async (t) => {
  const h = createHarness(t, {})
  await h.mount()
  assert.deepEqual(h.unsavedGuardCalls.at(-1).opts, { guardRoute: true, guardReload: true })

  h.s.localStrategySettings.value.intervals.friendMin = 77
  h.s.localAutomationSettings.value.stealMatureDelayMinutes = 9
  h.s.localOffline.value.title = '未保存标题草稿'
  await vue.nextTick()
  assert.equal(h.s.hasUnsavedSettings.value, true)

  h.accountStore.selectAccount('acc-2')
  await flushAsync()
  assert.equal(h.s.hasRestoredDraft.value, false)
  assert.equal(h.s.localStrategySettings.value.intervals.friendMin, 10)

  h.accountStore.selectAccount('acc-1')
  await flushAsync()
  assert.equal(h.s.localStrategySettings.value.intervals.friendMin, 77)
  assert.equal(h.s.localAutomationSettings.value.stealMatureDelayMinutes, 9)
  assert.equal(h.s.localOffline.value.title, '未保存标题草稿')
  assert.equal(h.s.hasRestoredDraft.value, true)
  assert.ok(h.toasts.some(item => item.message === '已恢复你上次未保存的草稿'))

  h.s.discardRestoredDraft()
  await vue.nextTick()
  assert.equal(h.s.localStrategySettings.value.intervals.friendMin, 10)
  assert.equal(h.s.localOffline.value.title, '默认标题')
  assert.equal(h.s.hasRestoredDraft.value, false)
  assert.equal(h.s.hasUnsavedSettings.value, false)

  h.settingsStore.loadedAccountId = ''
  await h.s.reloadCurrentAccountSettings()
  assert.equal(h.settingsStore.loadedAccountId, 'acc-1')
})

test('第32条：重置先弹确认、确认后才调用后端且重置与保存 loading 独立', async (t) => {
  const h = createHarness(t, {
    apiGet: async url => url === '/api/settings/system-config'
      ? { data: { ok: true, data: { default: { serverUrl: 'wss://def' }, saved: { serverUrl: 'wss://my' }, loginSettings: {} } } }
      : { data: { ok: true, data: [] } },
  })
  await h.s.loadSystemConfig()
  assert.equal(h.s.systemConfigLoaded.value, true)

  h.s.openResetSystemConfigConfirm()
  assert.equal(h.s.showResetSystemConfigConfirm.value, true)
  assert.equal(h.apiCalls.filter(c => c.url.includes('/reset')).length, 0)

  let releaseReset
  const resetGate = new Promise(resolve => { releaseReset = resolve })
  h.api.post = async (url) => {
    if (url === '/api/settings/system-config/reset') {
      await resetGate
      return { data: { ok: false, error: '后端拒绝重置' } }
    }
    return { data: { ok: true } }
  }
  const resetPromise = h.s.handleResetSystemConfig()
  await vue.nextTick()
  assert.equal(h.s.systemConfigResetting.value, true)
  assert.equal(h.s.systemConfigSaving.value, false)
  releaseReset()
  await resetPromise
  assert.equal(h.s.systemConfigResetting.value, false)
  assert.equal(h.s.showResetSystemConfigConfirm.value, true)
  assert.match(h.s.resetSystemConfigError.value, /后端拒绝重置/)
})

test('第33条：自动购买化肥保存前确认，保存结果与购买结果独立，ok:false 常驻失败并可重试', async (t) => {
  let buyShouldFail = false
  const h = createHarness(t, {
    apiPost: async (url) => {
      if (url === '/api/fertilizer/check-and-buy') {
        if (buyShouldFail)
          return { data: { ok: false, error: '金币余额不足' } }
        return { data: { ok: true, organicBought: 3, normalBought: 2 } }
      }
      return { data: { ok: true } }
    },
  })
  await h.mount()
  h.s.localAutomationSettings.value.automation.fertilizer_buy_organic = true

  await h.s.saveAutomationSettings()
  assert.equal(h.s.showFertilizerBuyConfirm.value, true)
  assert.equal(h.settingsStore.savedCalls.length, 0)

  buyShouldFail = true
  await h.s.confirmSaveAutomationWithFertilizer()
  assert.equal(h.s.automationSaveNotice.value.text, '自动控制设置已保存')
  assert.equal(h.s.fertilizerBuyResult.value.status, 'error')
  assert.match(h.s.fertilizerBuyResult.value.text, /金币余额不足/)

  buyShouldFail = false
  await h.s.retryFertilizerAutoBuy()
  assert.equal(h.s.fertilizerBuyResult.value.status, 'success')
  assert.match(h.s.fertilizerBuyResult.value.text, /5 个化肥/)
  assert.equal(h.s.automationSaveNotice.value.text, '自动控制设置已保存')

  h.s.localAutomationSettings.value.automation.fertilizer_buy_organic = false
  await h.s.saveAutomationSettings()
  assert.equal(h.s.showFertilizerBuyConfirm.value, false)
  assert.ok(formSource.includes('保存后将立即检查并按配置自动购买化肥（会消耗游戏货币）'))
})

test('第34条：批量保存进度、取消后续与成功/回读不一致/写入失败分类汇总', async (t) => {
  // 1) 分类汇总（成功、写入失败、已写入但回读不一致）
  const storedByAccount = new Map()
  const postCount = new Map()
  const apiGet = async (url, config) => {
    if (url !== '/api/settings')
      return { data: { ok: true, data: [] } }
    const accId = config?.headers?.['x-account-id']
    const base = storedByAccount.get(accId) || { plantingStrategy: 'level', automation: {}, intervals: {} }
    if (accId === 'a3' && (postCount.get(accId) || 0) >= 1) {
      return { data: { ok: true, data: { ...base, intervals: { ...base.intervals, friendMin: 999 } } } }
    }
    return { data: { ok: true, data: base } }
  }
  const apiPost = async (url, body, config) => {
    if (url !== '/api/settings/save')
      return { data: { ok: true } }
    const accId = config?.headers?.['x-account-id']
    if (accId === 'a2')
      return { data: { ok: false, saved: false, error: '磁盘写入异常' } }
    postCount.set(accId, (postCount.get(accId) || 0) + 1)
    const merged = {
      ...body,
      intervals: { ...body.intervals },
      automation: { ...body.automation },
    }
    storedByAccount.set(accId, merged)
    return { data: { ok: true, saved: true, confirmed: true, status: 'confirmed', data: merged } }
  }
  const h = createHarness(t, {
    accounts: [
      { id: 'a1', name: '账号一' },
      { id: 'a2', name: '账号二' },
      { id: 'a3', name: '账号三' },
      { id: 'a4', name: '账号四' },
    ],
    apiGet,
    apiPost,
  })
  h.s.localStrategySettings.value.intervals.friendMin = 33
  h.s.localStrategySettings.value.intervals.friendMax = 44

  h.s.openBulkSaveConfirm()
  assert.equal(h.s.showBulkSaveConfirm.value, true)
  assert.equal(storedByAccount.size, 0, '确认前不写任何目标账号')

  await h.s.saveSettingsToAllAccounts()
  const report = h.s.bulkSaveReport.value
  assert.equal(report.total, 4)
  assert.deepEqual(report.successes, ['账号一', '账号四'])
  assert.equal(report.failedCount, 2)
  assert.equal(report.failures.find(f => f.kind === 'write').name, '账号二')
  assert.equal(report.failures.find(f => f.kind === 'readback_mismatch').name, '账号三')
  // friendMin/friendMax 已随 payload 发给目标账号
  const firstPayload = h.apiCalls.find(c => c.method === 'POST' && c.url === '/api/settings/save').body
  assert.equal(firstPayload.intervals.friendMin, 33)
  assert.equal(firstPayload.intervals.friendMax, 44)
  assert.match(settingsSource, /已写入但校验不一致/)
  assert.match(settingsSource, /写入失败账号/)

  // 2) 取消后续保存：第 1 个账号写入完成前触发取消，剩余 2 个不再写入
  const h2 = createHarness(t, {
    accounts: [{ id: 'b1', name: 'B1' }, { id: 'b2', name: 'B2' }, { id: 'b3', name: 'B3' }],
  })
  const savedIds = []
  const storedMap2 = new Map()
  h2.api.get = async (url, config) => {
    const id = config?.headers?.['x-account-id']
    const data = storedMap2.get(id) || { plantingStrategy: 'level', automation: {}, intervals: {} }
    return { data: { ok: true, data: JSON.parse(JSON.stringify(data)) } }
  }
  h2.api.post = async (url, body, config) => {
    const id = config?.headers?.['x-account-id']
    savedIds.push(id)
    if (savedIds.length === 1)
      h2.s.cancelBulkAccountSettingsSave()
    const merged = { ...body, intervals: { ...body.intervals }, automation: { ...body.automation } }
    storedMap2.set(id, merged)
    return { data: { ok: true, saved: true, confirmed: true, status: 'confirmed', data: JSON.parse(JSON.stringify(merged)) } }
  }
  await h2.s.saveSettingsToAllAccounts()
  assert.deepEqual(savedIds, ['b1'], '取消后不再写入后续账号')
  assert.equal(h2.s.bulkSaveReport.value.cancelled, true)
  assert.equal(h2.s.bulkSaveReport.value.succeededCount, 1)
  assert.equal(h2.s.bulkSaveReport.value.cancelledCount, 2)
  assert.deepEqual(h2.s.bulkSaveReport.value.successes, ['B1'])
})

test('第35条：内层按钮阻止冒泡、齿轮跳转带 tab query、启停过渡态文案与禁用', async (t) => {
  const cardStart = settingsSource.indexOf('v-for="acc in accounts"')
  const cardEnd = settingsSource.indexOf('<AccountModal', cardStart)
  const cardSnippet = settingsSource.slice(cardStart, cardEnd)
  for (const handler of ['toggleAccount(acc)', 'openSettings(acc)', 'openEditModal(acc)', 'handleDelete(acc)']) {
    assert.ok(cardSnippet.includes(`@click.stop="${handler}"`), `${handler} 必须加 .stop`)
  }

  const h = createHarness(t, {})
  h.s.openSettings({ id: 'acc-2' })
  assert.deepEqual(h.routerPushes[0], [{ path: '/settings', query: { tab: 'account' } }])
  assert.equal(h.accountStore.currentAccountId, 'acc-2')

  assert.equal(h.s.getAccountToggleLabel({ runtimeState: 'logging_in', running: true }), '登录中…')
  assert.equal(h.s.getAccountToggleLabel({ runtimeState: 'relogin_waiting', running: true }), '登录中…')
  assert.equal(h.s.getAccountToggleLabel({ runtimeState: 'stopping', running: true }), '停止中…')
  assert.equal(h.s.isAccountToggleDisabled({ id: 'x', runtimeState: 'logging_in' }), true)
  assert.equal(h.s.isAccountToggleDisabled({ id: 'x', runtimeState: 'relogin_waiting' }), true)
  assert.equal(h.s.isAccountToggleDisabled({ id: 'x', runtimeState: 'stopping' }), true)

  await h.s.toggleAccount({ id: 'acc-2', runtimeState: 'relogin_waiting', running: true })
  assert.equal(h.accountStore.startCalls.length, 0)
  assert.equal(h.accountStore.stopCalls.length, 0)

  await h.s.toggleAccount({ id: 'acc-2', runtimeState: 'stopped', running: false })
  assert.deepEqual(h.accountStore.startCalls, ['acc-2'])
  assert.equal(h.s.togglingIds.value.size, 0)
})

test('第36条：清理已停止账号区分全部成功与部分失败并展示失败明细', async (t) => {
  const h = createHarness(t, {
    accounts: [
      { id: 's1', name: '停止号1', running: false, runtimeState: 'stopped' },
      { id: 's2', name: '停止号2', running: false, runtimeState: 'stopped' },
    ],
    deleteAccountImpl: async (id) => {
      if (id === 's2')
        throw new Error('账号正在登录，无法删除')
    },
  })
  await h.s.confirmClearStopped()
  assert.ok(h.toasts.some(item => item.type === 'warning' && item.message.includes('成功清理 1 个，失败 1 个')))
  assert.equal(h.toasts.some(item => item.type === 'success'), false)
  assert.equal(h.s.clearStoppedFailures.value.length, 1)
  assert.match(h.s.clearStoppedFailures.value[0], /停止号2/)
  assert.match(h.s.clearStoppedFailures.value[0], /账号正在登录/)

  const hAll = createHarness(t, {
    accounts: [{ id: 's1', name: '停止号1', running: false, runtimeState: 'stopped' }],
  })
  await hAll.s.confirmClearStopped()
  assert.ok(hAll.toasts.some(item => item.type === 'success' && item.message.includes('成功清理 1 个')))
})

test('第37条：种子失败不标记已加载、可重试、切账号重置 loading 并防旧响应覆盖', async (t) => {
  let seedShouldFail = true
  let bagShouldFail = true
  const h = createHarness(t, {
    apiGet: async (url, config) => {
      if (url === '/api/seeds') {
        if (seedShouldFail)
          return { data: { ok: false, error: '种子服务繁忙' } }
        return { data: { ok: true, data: [{ seedId: 101, name: '草莓', requiredLevel: 1, price: 10 }] } }
      }
      if (url === '/api/bag/seeds') {
        if (bagShouldFail)
          return { data: { ok: false, error: '背包读取失败' } }
        return { data: { ok: true, data: [{ seedId: 101, name: '草莓', count: 5, requiredLevel: 1, plantSize: 1 }] } }
      }
      return { data: { ok: true, data: {} } }
    },
  })
  h.statusStore.status = { accountId: 'acc-1', connection: { connected: true } }
  await h.mount()

  assert.equal(h.s.seedOptionsError.value, '种子服务繁忙')
  assert.equal(h.s.bagSeedsError.value, '背包读取失败')
  assert.equal(h.s.preferredSeedOptions.value[0].label, '种子数据未加载（点击重试）')
  assert.equal(h.s.strategyPreviewDisplayText.value, '种子数据未加载（点击重试）')
  assert.equal(h.s.bagSeedsLoading.value, false)

  // 失败未被标记为已加载，手动重试即可成功
  seedShouldFail = false
  bagShouldFail = false
  await h.s.retrySeedOptions()
  await h.s.retryBagSeeds()
  assert.equal(h.s.seedOptionsError.value, null)
  assert.equal(h.s.bagSeedsError.value, null)
  assert.equal(h.s.seedOptions.value[0].name, '草莓')
  assert.equal(h.s.bagSeeds.value[0].name, '草莓')

  // 离线重试：不发起新请求并给出可见提示
  h.statusStore.status = { accountId: 'acc-1', connection: { connected: false } }
  const getCallsBefore = h.apiCalls.filter(c => c.url === '/api/seeds').length
  await h.s.retrySeedOptions()
  assert.equal(h.apiCalls.filter(c => c.url === '/api/seeds').length, getCallsBefore)
  assert.ok(h.toasts.some(item => item.type === 'warning' && item.message.includes('离线')))

  // 旧账号慢响应在切账号后返回：不覆盖新账号、不残留 loading
  let resolveSlowBag
  const slowBagGate = new Promise(resolve => { resolveSlowBag = resolve })
  h.statusStore.status = { accountId: 'acc-1', connection: { connected: true } }
  h.api.get = async (url) => {
    if (url === '/api/bag/seeds') {
      await slowBagGate
      return { data: { ok: true, data: [{ seedId: 999, name: '迟到种子', count: 1, requiredLevel: 1, plantSize: 1 }] } }
    }
    return { data: { ok: true, data: [] } }
  }
  const slowFetch = h.s.fetchBagSeeds('acc-1', true)
  await vue.nextTick()
  assert.equal(h.s.bagSeedsLoading.value, true)

  h.accountStore.selectAccount('acc-2')
  await flushAsync(2)
  assert.equal(h.s.bagSeedsLoading.value, false, '切账号立即重置 bagSeedsLoading')

  resolveSlowBag()
  await slowFetch
  assert.equal(h.s.bagSeeds.value.some(seed => seed.seedId === 999), false, '旧账号迟到响应不写入新账号列表')
  assert.equal(h.s.bagSeedsLoading.value, false)
})

test('120b：一键务农与放置道具清理采用正向开关语义（开启 = 自动执行），附人话说明', () => {
  assert.ok(formSource.includes('v-model="settings.automation.auto_weed_bug"'))
  assert.ok(formSource.includes('v-model="settings.automation.auto_clean_social_cleanup"'))
  assert.ok(!formSource.includes('开启 = 跳过'))
  assert.ok(!formSource.includes('settings.automation.skip_own_weed_bug'))
  assert.ok(!formSource.includes('settings.automation.skip_auto_social_cleanup'))
  assert.ok(formSource.includes('道具投放'))
  assert.ok(formSource.includes('密友奖励领取'))
  assert.ok(formSource.includes('密友定时互动'))
  assert.ok(formSource.includes('v-model="settings.automation.close_friend_auto_place_item"'))
  assert.ok(formSource.includes('v-model="settings.automation.close_friend_auto_claim_reward"'))
})

test('设置页拒绝单类、弱密码和超长密码，保留输入且接受长度边界', async (t) => {
  const h = createHarness(t, { changePasswordImpl: async () => ({ ok: false, error: '原密码错误' }) })
  for (const pwd of ['abcde', 'abcdef', 'abc123', 'A1'.padEnd(129, 'a'), 'abcde1', 'A1'.padEnd(128, 'a')]) {
    h.s.passwordForm.value = { old: 'old', new: pwd, confirm: pwd }
    await h.s.handleChangePassword()
    assert.equal(h.s.passwordForm.value.new, pwd)
  }
  assert.deepEqual(h.userStore.changePasswordCalls, [['old', 'abcde1'], ['old', 'A1'.padEnd(128, 'a')]])
})
