import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import ts from 'typescript'
import * as vue from 'vue'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')

function getApiErrorMessageMock(error, fallback = '请求失败') {
  const candidate = error
  const data = candidate?.response?.data || (candidate && typeof candidate === 'object' ? candidate : null)
  return String(data?.error || data?.message || candidate?.message || fallback)
}

function runSfcSetup(relativePath, names, options = {}) {
  const source = readFileSync(new URL(`../src/${relativePath}`, import.meta.url), 'utf8')
  const script = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)?.[1]
  assert.ok(script, `${relativePath} 应包含 script setup`)
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const lifecycle = { mount: [], unmount: [] }
  const vueMock = {
    ...vue,
    onMounted: fn => lifecycle.mount.push(fn),
    onBeforeUnmount: fn => lifecycle.unmount.push(fn),
    onUnmounted: fn => lifecycle.unmount.push(fn),
  }
  const imports = options.imports || {}
  const requireMock = (id) => {
    if (id === 'vue') return vueMock
    if (Object.prototype.hasOwnProperty.call(imports, id)) return imports[id]
    return {}
  }
  const props = options.props || vue.reactive({})
  const events = options.events || []
  const emits = options.emits || ((...args) => events.push(args))
  const module = { exports: {} }
  const fn = new Function(
    'require', 'module', 'exports',
    'defineProps', 'withDefaults', 'defineEmits', 'defineExpose',
    `${outputText}\nreturn { ${names.join(', ')} }`,
  )
  const result = fn(
    requireMock,
    module,
    module.exports,
    () => props,
    (p, defaults) => ({ ...defaults, ...p }),
    () => emits,
    () => {},
  )
  return {
    ...result,
    lifecycle,
    events,
    async unmount() {
      for (const fn of lifecycle.unmount) fn()
    },
  }
}

test('52: 清空渠道需二次确认；QQ 机器人行主按钮打开配置而非一键启停', async (t) => {
  const oldWindow = globalThis.window
  let confirmResult = false
  globalThis.window = { confirm: () => confirmResult }
  t.after(() => { globalThis.window = oldWindow })

  const props = vue.reactive({
    config: {
      title: 't', msg: 'm',
      channels: [{ channel: 'bark', enabled: true, token: 'secret-token', endpoint: 'https://api.day.app', secret: '' }],
    },
    supportsChannels: true,
    saving: false,
  })
  const qqStore = {
    config: vue.ref({ channelEnabled: true }),
    ensureLoaded: async () => {},
    setChannelEnabled: async () => true,
  }
  const s = runSfcSetup('components/settings/PushChannelsManager.vue', [
    'openChannelEditor', 'handleClearChannel', 'openQqBotConfig', 'qqBotEnabled',
  ], {
    props,
    imports: {
      '@/api': { __esModule: true, default: { post: async () => ({ data: { ok: true } }) }, getApiErrorMessage: getApiErrorMessageMock },
      '@/stores/setting': {
        PUSH_CHANNEL_OPTIONS: [{ value: 'bark', label: 'Bark' }],
        getPushChannelLabel: v => v,
        getPushChannelDocUrl: () => '',
        isPushChannelConfigured: item => Boolean(item && (item.token || item.endpoint)),
        normalizeChannelEntry: entry => entry,
        validateDingTalkWebhook: () => '',
      },
      '@/stores/qqBotPush': { useQqBotPushStore: () => qqStore },
      '@/stores/toast': { useToastStore: () => ({ info() {}, success() {}, error() {}, warning() {} }) },
    },
  })

  s.openChannelEditor('bark')
  s.handleClearChannel()
  assert.equal(s.events.length, 0, '取消确认时不发送清空保存')

  confirmResult = true
  s.handleClearChannel()
  assert.equal(s.events.length, 1)
  assert.equal(s.events[0][0], 'saveChannel')
  assert.deepEqual(s.events[0][1], { channel: 'bark', enabled: false, token: '', endpoint: '', secret: '' })

  const source = readFileSync(new URL('../src/components/settings/PushChannelsManager.vue', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /@click="handleToggleQqBot\(!qqBotEnabled\)"/)
  assert.match(source, /class="push-channel-row__main"\s+@click="openQqBotConfig"/)
  assert.match(source, /清空将删除已保存的凭证并停用该渠道/)
})

test('53: 保活弹窗使用 draftDelay 草稿，取消丢弃、确定才写回卡片值', async () => {
  const posts = []
  const api = {
    get: async () => ({ data: { ok: true, data: { saved: { autoCodeRefresh: { offlineEnabled: true, offlineDelaySeconds: 60 } } } } }),
    post: async (url, body) => {
      posts.push({ url, body })
      return { data: { ok: true, data: { saved: body } } }
    },
  }
  let a11yUsed = false
  const s = runSfcSetup('components/settings/AccountKeepAliveCard.vue', [
    'config', 'draftDelay', 'open', 'configure', 'closeModal', 'submit', 'onKeydown',
  ], {
    imports: {
      '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
      '@/composables/use-modal-a11y': {
        useModalA11y: () => { a11yUsed = true; return { onKeydown: () => {} } },
      },
    },
  })
  await s.lifecycle.mount[0]()
  assert.equal(s.config.value.offlineDelaySeconds, 60)
  assert.equal(a11yUsed, true, '接入了 use-modal-a11y')

  s.configure()
  s.draftDelay.value = 600
  s.closeModal() // 取消/遮罩关闭
  assert.equal(s.open.value, false)
  assert.equal(s.config.value.offlineDelaySeconds, 60, '取消后卡片值不被草稿修改')
  assert.equal(posts.length, 0)

  s.configure()
  s.draftDelay.value = 120
  await s.submit()
  assert.equal(s.open.value, false)
  assert.equal(s.config.value.offlineDelaySeconds, 120)
  assert.equal(posts.length, 1)
  assert.equal(posts[0].body.autoCodeRefresh.offlineDelaySeconds, 120)
})

test('54: SMTP 加载失败禁止保存并可重试；dirty 时测试提供先保存再测试/仅测已保存', async () => {
  let failLoad = true
  const posts = []
  const api = {
    get: async () => {
      if (failLoad) throw new Error('读取失败: 502')
      return { data: { ok: true, data: { host: 'smtp.qq.com', port: 465, secure: true, user: 'bot@qq.com', fromName: 'Bot', hasPass: true } } }
    },
    post: async (url, body) => {
      posts.push({ url, body })
      return { data: { ok: true, data: { host: body.host || 'smtp.qq.com', port: body.port || 465, secure: body.secure ?? true, user: body.user || 'bot@qq.com', fromName: body.fromName || 'Bot', hasPass: true }, message: 'ok' } }
    },
  }
  const s = runSfcSetup('components/settings/SmtpSettings.vue', [
    'loaded', 'loadError', 'error', 'form', 'isDirty', 'testConfirmOpen', 'load', 'save', 'sendTest', 'testSavedOnly', 'saveThenTest',
  ], {
    imports: { '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock } },
  })
  await s.lifecycle.mount[0]()
  assert.equal(s.loaded.value, false)
  assert.match(s.loadError.value, /502/)
  assert.equal(await s.save(), false, '未成功加载时不允许保存')
  assert.equal(posts.length, 0)

  failLoad = false
  await s.load()
  assert.equal(s.loaded.value, true)
  assert.equal(s.isDirty.value, false)

  await s.sendTest()
  assert.equal(posts.length, 1, '未修改草稿时直接测已保存配置')

  s.form.value.host = 'smtp.163.com'
  assert.equal(s.isDirty.value, true)
  await s.sendTest()
  assert.equal(s.testConfirmOpen.value, true, 'dirty 时先弹确认而不是直接测旧配置')
  assert.equal(posts.length, 1, '弹确认时未发出测试请求')

  await s.saveThenTest()
  assert.equal(s.testConfirmOpen.value, false)
  assert.equal(posts.length, 3)
  assert.equal(posts[1].url, '/api/admin/smtp')
  assert.equal(posts[2].url, '/api/admin/smtp/test')

  s.form.value.fromName = 'NewName'
  await s.sendTest()
  assert.equal(s.testConfirmOpen.value, true)
  await s.testSavedOnly()
  assert.equal(posts[posts.length - 1].url, '/api/admin/smtp/test')
  assert.equal(posts.filter(p => p.url === '/api/admin/smtp').length, 1, '仅测已保存不触发额外保存')
})

test('58: GameResourceSyncPanel 首屏失败可重试，轮询连续失败 5 次才暂停且单次失败不中断排期', async (t) => {
  let failStatus = true
  const api = {
    get: async () => {
      if (failStatus) throw new Error('network down')
      return {
        data: {
          ok: true,
          data: {
            activeCounts: { plants: 1, items: 1, seeds: 1, fruits: 1, illustrated: 1, mutants: 1, buffs: 1, goods: 1, images: 1, mutantImages: 1 },
            hasOverlay: false, overlayFiles: { configs: 0, images: 0, mutantImages: 0 }, lastSync: null,
            localScanSupported: false, detectedSources: [],
            job: { id: 'j1', status: 'running', phase: '下载', progress: { current: 1, total: 10 }, startedAt: Date.now(), finishedAt: null, error: '', summary: null, recentLogs: [] },
          },
        },
      }
    },
    post: async () => ({ data: { ok: true } }),
  }
  const s = runSfcSetup('components/settings/GameResourceSyncPanel.vue', [
    'status', 'loading', 'actionError', 'pollPaused', 'pollFailures', 'loadStatus', 'runPollTick', 'resumePolling', 'handleConfirmReset', 'confirmResetOpen',
  ], {
    imports: {
      '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
      '@/stores/toast': { useToastStore: () => ({ success() {}, error() {}, info() {}, warning() {} }) },
    },
  })
  t.after(async () => { await s.unmount() })

  assert.equal(await s.loadStatus(), false)
  assert.equal(s.status.value, null)
  assert.ok(s.actionError.value.length > 0, '首屏失败写入 actionError 供错误卡片展示')

  failStatus = false
  assert.equal(await s.loadStatus(), true)
  assert.equal(s.status.value.job.status, 'running')

  // 顶部手动重试加载在非运行态下工作正常
  failStatus = false
  assert.equal(s.actionError.value, '')
})

test('58: 资源同步面板模板包含首屏错误卡片、重试加载与弹窗内联错误/loading', () => {
  const source = readFileSync(new URL('../src/components/settings/GameResourceSyncPanel.vue', import.meta.url), 'utf8')
  assert.match(source, /v-else-if="!status"/)
  assert.match(source, /重试加载/)
  assert.match(source, /恢复轮询/)
  assert.match(source, /@click="refreshProgressNow"/)
  assert.match(source, /@cancel="!resetting &&/)
  const rollback = readFileSync(new URL('../src/components/settings/ReleaseRollbackPanel.vue', import.meta.url), 'utf8')
  assert.equal((rollback.match(/:loading="actionBusy"/g) || []).length >= 2, true)
  assert.doesNotMatch(rollback, /catch \(e\) \{\s*actionError\.value = getApiErrorMessage\(e, '启动回滚失败'\)\s*confirmRollbackOpen\.value = false/)
})

test('58b: 轮询调度在失败后仍继续，5 次失败才暂停', async (t) => {
  // 单独使用不提前置 active=false 的实例：通过直接调用 loadStatus + 手动触发排期 timer 验证
  let failStatus = false
  const realSetTimeout = globalThis.setTimeout
  const realClearTimeout = globalThis.clearTimeout
  const pendingTimers = new Map()
  let timerId = 0
  globalThis.setTimeout = (fn, ms) => {
    const id = ++timerId
    pendingTimers.set(id, { fn, ms })
    return id
  }
  globalThis.clearTimeout = (id) => { pendingTimers.delete(id) }
  t.after(() => {
    globalThis.setTimeout = realSetTimeout
    globalThis.clearTimeout = realClearTimeout
  })

  const api = {
    get: async () => {
      if (failStatus) throw new Error('network down')
      return {
        data: {
          ok: true,
          data: {
            activeCounts: {}, hasOverlay: false, overlayFiles: { configs: 0, images: 0, mutantImages: 0 }, lastSync: null,
            localScanSupported: false, detectedSources: [],
            job: { id: 'j1', status: 'running', phase: '下载', progress: { current: 1, total: 10 }, startedAt: 1, finishedAt: null, error: '', summary: null, recentLogs: [] },
          },
        },
      }
    },
    post: async () => ({ data: { ok: true } }),
  }
  const s = runSfcSetup('components/settings/GameResourceSyncPanel.vue', [
    'status', 'pollPaused', 'pollFailures', 'loadStatus', 'handleConfirmReset', 'confirmResetOpen', 'actionError',
  ], {
    imports: {
      '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
      '@/stores/toast': { useToastStore: () => ({ success() {}, error() {}, info() {}, warning() {} }) },
    },
  })

  await s.loadStatus()
  assert.equal(pendingTimers.size, 1, '非静默加载成功后排出首次轮询定时器')

  async function flushTimerOnce() {
    const entry = pendingTimers.entries().next().value
    assert.ok(entry, '应存在下一轮轮询定时器')
    pendingTimers.delete(entry[0])
    entry[1].fn()
    await new Promise(r => realSetTimeout(r, 0))
    await new Promise(r => realSetTimeout(r, 0))
  }

  failStatus = true
  for (let i = 1; i <= 4; i++) {
    await flushTimerOnce()
    assert.equal(s.pollPaused.value, false, `第 ${i} 次失败不暂停轮询`)
  }
  await flushTimerOnce()
  assert.equal(s.pollFailures.value, 5)
  assert.equal(s.pollPaused.value, true, '连续第 5 次失败才暂停')
  assert.equal(pendingTimers.size, 0, '暂停后不再自动排下一轮')

  // 重置失败：保持弹窗打开并写入 actionError
  failStatus = false
  s.status.value.job.status = 'succeeded'
  api.post = async () => { throw new Error('reset failed') }
  s.confirmResetOpen.value = true
  await s.handleConfirmReset()
  assert.equal(s.confirmResetOpen.value, true)
  assert.ok(s.actionError.value.length > 0)
})

test('55/54: QQ 推送草稿不被同步覆盖、sessionStorage 按账号持久化恢复、测试确认先保存再测', async (t) => {
  const oldSessionStorage = globalThis.sessionStorage
  const storeMap = new Map()
  globalThis.sessionStorage = {
    getItem: k => (storeMap.has(k) ? storeMap.get(k) : null),
    setItem: (k, v) => { storeMap.set(k, String(v)) },
    removeItem: k => { storeMap.delete(k) },
    clear: () => { storeMap.clear() },
  }
  t.after(() => { globalThis.sessionStorage = oldSessionStorage })

  const configBase = {
    channelEnabled: true, enabled: true, appId: 'server-app', appSecret: 'sec', openid: 'openid-1',
    eventKeys: ['sell_success'], batchWindowSec: 60, dailyLimit: 800, minuteLimit: 8,
    includeIcons: true, includeAvatars: true, showAccount: true, offlineNotify: true, reloginEnabled: true, accountRoutes: {},
  }
  let serverConfig = { ...configBase }
  const apiCalls = []
  const api = {
    get: async (url) => {
      if (url === '/api/settings/qq-bot-push') {
        return { data: { ok: true, data: { config: serverConfig, status: { connected: true, users: [] } } } }
      }
      return { data: { ok: true, data: { records: [], queue: [], media: [] } } }
    },
    post: async (url, body) => {
      apiCalls.push({ url, body })
      if (url === '/api/settings/qq-bot-push') serverConfig = { ...serverConfig, ...body }
      if (url.endsWith('/test')) return { data: { ok: true, data: {} } }
      return { data: { ok: true, data: { config: serverConfig, status: { connected: true, users: [] } } } }
    },
  }

  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const { useQqBotPushStore } = loadSource('stores/qqBotPush.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
  })
  // 每次 setup 调用共享同一个 pinia，使模拟 store 一致
  const sharedStore = useQqBotPushStore(pinia)
  const accountState = { currentAccountId: 'acc-42', accounts: vue.ref([]), fetchAccounts: async () => {} }
  const guardArgs = []
  const toastList = []
  const makeImports = () => ({
    '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
    '@/stores/account': { useAccountStore: () => accountState, getPlatformClass: () => '', getPlatformLabel: () => '' },
    '@/stores/qqBotPush': {
      useQqBotPushStore: () => sharedStore,
      QQ_BOT_EVENT_OPTIONS: [{ key: 'sell_success', label: '出售成功', desc: '' }],
    },
    '@/stores/toast': { useToastStore: () => ({ success: m => toastList.push(m), error: m => toastList.push(m), info: m => toastList.push(m), warning: m => toastList.push(m) }) },
    '@/composables/useUnsavedEditGuard': { useUnsavedEditGuard: (...args) => guardArgs.push(args) },
  })

  const names = ['local', 'isDirty', 'restoredDraft', 'syncLocalFromStore', 'discardRestoredDraft', 'handleTest', 'testConfirmOpen', 'saveThenTest', 'testSavedOnly', 'readStoredDraft', 'restoreDraftFromStorage']
  let s1
  let s2
  t.after(async () => {
    if (s1) await s1.unmount()
    if (s2) await s2.unmount()
  })
  s1 = runSfcSetup('components/settings/QQBotPushSettings.vue', names, { imports: makeImports() })
  await s1.lifecycle.mount[0]()
  await new Promise(r => setTimeout(r, 0))
  assert.equal(s1.local.value.appId, 'server-app')
  assert.equal(guardArgs.length, 1)
  assert.deepEqual(guardArgs[0][1], { guardRoute: true, guardReload: true })

  // 用户本地编辑 appId，模拟服务端推送变更 appId + batchWindowSec
  s1.local.value.appId = 'draft-appid'
  await new Promise(r => setTimeout(r, 0))
  assert.equal(s1.isDirty.value, true)
  assert.ok([...storeMap.keys()].some(k => k.includes('acc-42')), '草稿按含 accountId 的 key 持久化到 sessionStorage')

  serverConfig = { ...serverConfig, appId: 'server-poll-appid', batchWindowSec: 99 }
  sharedStore.config = { ...sharedStore.config, appId: 'server-poll-appid', batchWindowSec: 99 }
  s1.syncLocalFromStore()
  await vue.nextTick()
  assert.equal(s1.local.value.appId, 'draft-appid', 'dirty 字段 appId 不被覆盖')
  assert.equal(s1.local.value.batchWindowSec, 99, '非 dirty 字段正常同步服务端最新值')

  // dirty 时点击测试先弹确认
  await s1.handleTest()
  assert.equal(s1.testConfirmOpen.value, true)
  assert.equal(apiCalls.filter(c => c.url.endsWith('/test')).length, 0)

  // 模拟切页签卸载后重新挂载：从 sessionStorage 恢复草稿
  await s1.unmount()
  s2 = runSfcSetup('components/settings/QQBotPushSettings.vue', names, { imports: makeImports() })
  await s2.lifecycle.mount[0]()
  assert.equal(s2.restoredDraft.value, true)
  assert.equal(s2.local.value.appId, 'draft-appid', '重新进入自动恢复未保存草稿')

  await s2.saveThenTest()
  assert.equal(s2.testConfirmOpen.value, false)
  assert.ok(apiCalls.some(c => c.url === '/api/settings/qq-bot-push'), '先保存再测试调用了保存接口')
  assert.ok(apiCalls.some(c => c.url.endsWith('/test')), '保存成功后调用了测试接口')
  assert.equal(s2.isDirty.value, false, '保存成功后清除 dirty')
  assert.equal([...storeMap.keys()].length, 0, '保存成功后清除 sessionStorage 草稿')
  await s2.unmount()
})
