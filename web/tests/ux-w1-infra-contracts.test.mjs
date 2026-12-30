import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { ref } = require('vue')
const { createPinia, disposePinia, setActivePinia } = require('pinia')

function makeStorageRef(init = '') {
  return ref(init)
}

test('account store keeps accounts/currentAccountId and records accountsError on failure or ok:false', async (t) => {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))

  let responder = async () => ({ data: { ok: true, data: { accounts: [{ id: '1' }, { id: '2' }] } } })
  const api = { get: (...args) => responder(...args) }
  const { useAccountStore } = loadSource('stores/account.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: (e, f) => e?.error || e?.message || f },
    '@vueuse/core': { useStorage: (_key, init) => makeStorageRef(init) },
  })
  const store = useAccountStore(pinia)

  await store.fetchAccounts()
  assert.equal(store.accounts.length, 2)
  assert.equal(store.currentAccountId, '1')
  assert.equal(store.accountsError, '')

  // 当前选中第 2 个账号后，即便第 2 个账号不在返回列表里也不擅自切走
  store.selectAccount('2')
  responder = async () => ({ data: { ok: true, data: { accounts: [{ id: '1' }] } } })
  await store.fetchAccounts()
  assert.equal(store.currentAccountId, '2')

  // 网络异常：保留列表、选中 id，写入 accountsError
  responder = async () => { throw new Error('网络连接失败，请检查网络后重试') }
  await store.fetchAccounts()
  assert.equal(store.accounts.length, 1)
  assert.equal(store.currentAccountId, '2')
  assert.match(store.accountsError, /网络连接失败/)

  // ok:false：同样保留列表与选中 id
  responder = async () => ({ data: { ok: false, error: '服务暂不可用' } })
  await store.fetchAccounts()
  assert.equal(store.accounts.length, 1)
  assert.equal(store.currentAccountId, '2')
  assert.equal(store.accountsError, '服务暂不可用')

  // 明确成功且列表为空：清空选中 id，清空错误
  responder = async () => ({ data: { ok: true, data: { accounts: [] } } })
  await store.fetchAccounts()
  assert.equal(store.accounts.length, 0)
  assert.equal(store.currentAccountId, '')
  assert.equal(store.accountsError, '')
})

function loadApiModule() {
  const toastCalls = { error: [], warning: [] }
  const toastStore = {
    error: (msg) => toastCalls.error.push(msg),
    warning: (msg) => toastCalls.warning.push(msg),
  }
  const appUpdate = {
    reconnecting: false,
    notifyBackendReachable() {},
    notifyBackendUnavailable() {},
    observeBuildId() {},
  }
  const panelUpdate = loadSource('utils/panel-update.ts', {})
  const mod = loadSource('api/index.ts', {
    axios: require('axios'),
    '@vueuse/core': { useStorage: (_key, init) => makeStorageRef(init) },
    '@/stores/toast': { useToastStore: () => toastStore },
    '@/stores/app-update': { useAppUpdateStore: () => appUpdate },
    '@/utils/panel-update': panelUpdate,
  })
  const rejected = mod.default.interceptors.response.handlers[0].rejected
  return { mod, rejected, toastCalls, appUpdate }
}

test('getApiErrorMessage maps network and timeout errors to actionable Chinese messages', () => {
  const { mod } = loadApiModule()
  assert.equal(mod.getApiErrorMessage({ message: 'Network Error' }), '网络连接失败，请检查网络后重试')
  assert.equal(mod.getApiErrorMessage({ code: 'ECONNABORTED', message: 'timeout of 10000ms exceeded' }), '请求超时，服务器可能仍在处理，请稍后核对结果')
  assert.equal(mod.getApiErrorMessage({ message: 'timeout of 5000ms exceeded' }), '请求超时，服务器可能仍在处理，请稍后核对结果')
  assert.equal(mod.getApiErrorMessage({ response: { data: { error: 'API Timeout' } } }), 'API Timeout')
  assert.equal(mod.getApiErrorMessage({ response: { data: { error: '余额不足' } } }, '请求失败'), '余额不足')
})

test('interceptor never suppresses non-GET transient error toasts during reconnect, while GET can stay quiet', async (t) => {
  const { rejected, toastCalls, appUpdate } = loadApiModule()
  const prevWindow = globalThis.window
  globalThis.window = { location: { pathname: '/login', search: '', hash: '' } }
  t.after(() => { globalThis.window = prevWindow })

  appUpdate.reconnecting = true
  const netError = () => ({ message: 'Network Error', config: { url: '/api/save', method: 'post' }, request: {} })
  await assert.rejects(() => rejected(netError()))
  assert.deepEqual(toastCalls.error, ['网络连接失败，请检查网络后重试'])

  const timeoutError = () => ({ code: 'ECONNABORTED', message: 'timeout of 10000ms exceeded', config: { url: '/api/save', method: 'post' }, request: {} })
  await assert.rejects(() => rejected(timeoutError()))
  assert.equal(toastCalls.error[1], '请求超时，服务器可能仍在处理，请稍后核对结果')

  // GET 仍可抑制，避免重连时刷屏
  await assert.rejects(() => rejected({ message: 'Network Error', config: { url: '/api/list', method: 'get' }, request: {} }))
  assert.equal(toastCalls.error.length, 2)

  // skipErrorToast 始终生效
  await assert.rejects(() => rejected({ message: 'Network Error', config: { url: '/api/save', method: 'post', skipErrorToast: true }, request: {} }))
  assert.equal(toastCalls.error.length, 2)
})

test('401 interceptor preserves current target in redirect query and skips login requests', async (t) => {
  const { rejected, toastCalls } = loadApiModule()
  const prevWindow = globalThis.window
  globalThis.window = { location: { pathname: '/ranch/settings', search: '?tab=automation', hash: '' } }
  t.after(() => { globalThis.window = prevWindow })

  await assert.rejects(() => rejected({ message: 'Unauthorized', response: { status: 401, data: { error: '未登录' } }, config: { url: '/api/status', method: 'get' } }))
  assert.equal(globalThis.window.location.href, `/login?redirect=${encodeURIComponent('/ranch/settings?tab=automation')}`)
  assert.deepEqual(toastCalls.warning, ['登录已过期，请重新登录'])

  // 登录接口本身 401（密码错误）绝不跳转
  globalThis.window.location.href = ''
  globalThis.window.location.pathname = '/login'
  await assert.rejects(() => rejected({ message: 'Unauthorized', response: { status: 401, data: { error: '用户名或密码错误' } }, config: { url: '/api/login', method: 'post' } }))
  assert.equal(globalThis.window.location.href, '')
})

function withAppUpdateGlobals(t, { visibility = 'visible', confirmResult = true } = {}) {
  const prev = {
    window: globalThis.window,
    document: globalThis.document,
    sessionStorage: globalThis.sessionStorage,
    fetch: globalThis.fetch,
    __WEB_BUILD_ID__: globalThis.__WEB_BUILD_ID__,
  }
  const listeners = new Map()
  const storage = new Map()
  let reloadCount = 0
  const win = {
    reloadCalls: 0,
    confirmCalls: [],
    confirmMessage: '',
    confirm: (msg) => { win.confirmCalls.push(msg); return confirmResult },
    location: { reload: () => { reloadCount++ } },
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
  }
  globalThis.window = win
  globalThis.document = { visibilityState: visibility, addEventListener() {}, removeEventListener() {} }
  globalThis.sessionStorage = {
    getItem: k => storage.get(k) ?? null,
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k),
  }
  globalThis.__WEB_BUILD_ID__ = 'build-a'

  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => {
    disposePinia(pinia)
    globalThis.window = prev.window
    globalThis.document = prev.document
    globalThis.sessionStorage = prev.sessionStorage
    globalThis.fetch = prev.fetch
    if (prev.__WEB_BUILD_ID__ === undefined)
      delete globalThis.__WEB_BUILD_ID__
    else
      globalThis.__WEB_BUILD_ID__ = prev.__WEB_BUILD_ID__
  })
  const { useAppUpdateStore } = loadSource('stores/app-update.ts', {
    pinia: require('pinia'),
    vue: require('vue'),
    '@/utils/panel-update': loadSource('utils/panel-update.ts', {}),
  })
  return { store: useAppUpdateStore(pinia), win, listeners, getReloadCount: () => reloadCount }
}

test('app-update does not silently reload while page is visible, and confirms unsaved edits before manual refresh', (t) => {
  const { store, win, getReloadCount } = withAppUpdateGlobals(t, { visibility: 'visible', confirmResult: false })

  assert.equal(store.observeBuildId('build-b'), 'prompt_refresh')
  assert.equal(getReloadCount(), 0)
  assert.equal(store.updatePromptVisible, true)

  const guardId = Symbol('dirty')
  store.setEditGuard(guardId, true)
  assert.equal(store.applyPendingUpdate(), false)
  assert.equal(getReloadCount(), 0)
  assert.deepEqual(win.confirmCalls, ['当前有未保存的修改，刷新页面将丢失这些修改。确定刷新吗？'])

  win.confirm = () => true
  assert.equal(store.applyPendingUpdate(), true)
  assert.equal(getReloadCount(), 1)
})

test('app-update still auto-reloads when page is hidden and clean', (t) => {
  const { store, getReloadCount } = withAppUpdateGlobals(t, { visibility: 'hidden' })
  assert.equal(store.observeBuildId('build-b'), 'auto_reload')
  assert.equal(getReloadCount(), 1)
})

test('vite preload error shows recoverable refresh prompt when version is unchanged or check fails', async (t) => {
  const unchanged = withAppUpdateGlobals(t, { visibility: 'visible' })
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildId: 'build-a' }) })
  unchanged.store.startMonitoring()
  t.after(() => unchanged.store.stopMonitoring())
  let prevented = false
  unchanged.listeners.get('vite:preloadError')({ preventDefault() { prevented = true } })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(prevented, true)
  assert.equal(unchanged.store.recoveryPromptVisible, true)
  assert.equal(unchanged.getReloadCount(), 0)

  const failedCheck = withAppUpdateGlobals(t, { visibility: 'visible' })
  globalThis.fetch = async () => { throw new Error('offline') }
  failedCheck.store.startMonitoring()
  t.after(() => failedCheck.store.stopMonitoring())
  failedCheck.listeners.get('vite:preloadError')({ preventDefault() {} })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(failedCheck.store.recoveryPromptVisible, true)
})

test('useUnsavedEditGuard keeps legacy default and guards route/reload when enabled', (t) => {
  const unmountHooks = []
  const routeGuards = []
  const windowListeners = new Map()
  const guardState = new Map()
  let confirmAnswer = false
  const prevWindow = globalThis.window
  globalThis.window = {
    confirm: () => confirmAnswer,
    addEventListener: (type, fn) => windowListeners.set(type, fn),
    removeEventListener: (type) => windowListeners.delete(type),
  }
  t.after(() => { globalThis.window = prevWindow })

  const realVue = require('vue')
  const composable = loadSource('composables/useUnsavedEditGuard.ts', {
    vue: { ...realVue, onBeforeUnmount: fn => unmountHooks.push(fn) },
    'vue-router': { onBeforeRouteLeave: fn => routeGuards.push(fn) },
    '@/stores/app-update': {
      useAppUpdateStore: () => ({
        setEditGuard: (id, dirty) => guardState.set(id, dirty),
        removeEditGuard: (id) => guardState.delete(id),
      }),
    },
  })

  // 默认保持原行为：只注册 appUpdate 编辑守卫，不拦路由与刷新
  const cleanDirty = ref(false)
  composable.useUnsavedEditGuard(cleanDirty)
  assert.equal(routeGuards.length, 0)
  assert.equal(windowListeners.has('beforeunload'), false)
  assert.equal(guardState.size, 1)
  unmountHooks.splice(0).forEach(fn => fn())
  assert.equal(guardState.size, 0)

  // 显式开启 guardRoute / guardReload
  const dirty = ref(true)
  composable.useUnsavedEditGuard(dirty, { guardRoute: true, guardReload: true })
  assert.equal(routeGuards.length, 1)
  assert.equal(windowListeners.has('beforeunload'), true)
  assert.equal(routeGuards[0](), false)

  confirmAnswer = true
  assert.equal(routeGuards[0](), true)

  let prevented = false
  windowListeners.get('beforeunload')({ preventDefault() { prevented = true } })
  assert.equal(prevented, true)
  dirty.value = false
  prevented = false
  windowListeners.get('beforeunload')({ preventDefault() { prevented = true } })
  assert.equal(prevented, false)

  unmountHooks.splice(0).forEach(fn => fn())
  assert.equal(windowListeners.has('beforeunload'), false)
  assert.equal(guardState.size, 0)
})

test('router and Login wire the required UX recovery contracts', () => {
  const routerSrc = readFileSync(new URL('../src/router/index.ts', import.meta.url), 'utf8')
  assert.match(routerSrc, /path: '\/:pathMatch\(\.\*\)\*'/)
  assert.match(routerSrc, /redirect: '\/'/)
  assert.match(routerSrc, /query: \{ redirect: to\.fullPath \}/)
  assert.match(routerSrc, /router\.onError/)
  assert.match(routerSrc, /NProgress\.done\(\)/)
  assert.match(routerSrc, /sanitizeInternalRedirect/)
  assert.match(routerSrc, /value\.startsWith\('\/\/'\)/)

  const loginSrc = readFileSync(new URL('../src/views/Login.vue', import.meta.url), 'utf8')
  assert.match(loginSrc, /localStorage\.setItem\('mustChangeAdminPassword', '1'\)/)
  assert.match(loginSrc, /localStorage\.removeItem\('mustChangeAdminPassword'\)/)
  assert.match(loginSrc, /密码已更新，请尽快完成安全设置/)
  assert.match(loginSrc, /router\.replace\(getSafeRedirectTarget\(\)\)/)
  assert.match(loginSrc, /大写字母、小写字母、数字、特殊符号中的至少两类/)
  assert.match(loginSrc, /默认账号/)
  assert.match(loginSrc, /admin/)
  assert.doesNotMatch(loginSrc, /window\.location\.href = '\/'/)

})

test('Sidebar retains manual login without an automatic login countdown', () => {
  const sidebarSrc = readFileSync(new URL('../src/components/Sidebar.vue', import.meta.url), 'utf8')
  assert.match(sidebarSrc, /accountsLoading/)
  assert.match(sidebarSrc, /accountsError/)
  assert.match(sidebarSrc, /账号加载中…/)
  assert.match(sidebarSrc, /retryFetchAccounts/)
  assert.match(sidebarSrc, /canManualRelogin/)
  assert.doesNotMatch(sidebarSrc, /relogin_waiting|等待重登/)
  // 面板用户与面板访问令牌已移至设置页组件；侧栏不再包含它们
  assert.doesNotMatch(sidebarSrc, /已清除本地登录状态，请重新登录/)
  assert.doesNotMatch(sidebarSrc, /面板访问令牌/)
  const panelCardsSrc = readFileSync(new URL('../src/components/settings/PanelUserTokenCards.vue', import.meta.url), 'utf8')
  assert.match(panelCardsSrc, /已清除本地登录状态，请重新登录/)
  assert.match(panelCardsSrc, /面板访问令牌/)
  assert.doesNotMatch(panelCardsSrc, /手动选中 Token 后按 Ctrl\+C/)
  const settingsSrc = readFileSync(new URL('../src/views/Settings.vue', import.meta.url), 'utf8')
  assert.match(settingsSrc, /<PanelUserTokenCards/)
})
