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

/** 在轻量沙箱中执行 <script setup>，便于直接调用内部逻辑验证行为。 */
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
  const emits = options.emits || (() => {})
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
    async unmount() {
      for (const fn of lifecycle.unmount) fn()
    },
  }
}

test('56: qqBotPush store fetchDetails 失败保留旧明细并设 detailsError，成功空态才清空', async (t) => {
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  let mode = 'ok'
  const sample = { records: [{ id: 'r1', content: 'hi' }], queue: [{ msg: 'q' }], media: [{ name: 'm' }] }
  const api = {
    get: async () => {
      if (mode === 'throw') throw new Error('网络连接失败')
      if (mode === 'notok') return { data: { ok: false, error: '服务异常' } }
      return { data: { ok: true, data: mode === 'empty' ? { records: [], queue: [], media: [] } : sample } }
    },
    post: async (_url, _body, config) => ({ data: { ok: true, receivedConfig: config } }),
  }
  const { useQqBotPushStore } = loadSource('stores/qqBotPush.ts', {
    '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
  })
  const store = useQqBotPushStore(pinia)
  assert.equal(store.detailsError, '')

  await store.fetchDetails()
  assert.equal(store.detailsError, '')
  assert.equal(store.records?.length ?? undefined, undefined)

  mode = 'throw'
  const afterThrow = await store.fetchDetails()
  assert.equal(store.detailsError, '网络连接失败')
  assert.deepEqual(afterThrow.records.map(r => r.id), ['r1'])

  mode = 'notok'
  const afterNotOk = await store.fetchDetails()
  assert.equal(store.detailsError, '服务异常')
  assert.deepEqual(afterNotOk.queue, [{ msg: 'q' }])

  mode = 'empty'
  const afterEmpty = await store.fetchDetails()
  assert.equal(store.detailsError, '')
  assert.deepEqual(afterEmpty.records, [])

  const tested = await store.testSend()
  assert.equal(tested.ok, true)
  assert.deepEqual(tested.receivedConfig, { skipErrorToast: true })
  assert.ok(Object.hasOwn(store.$state || {}, 'detailsError') || 'detailsError' in store)
})

test('56: PushMessageCard 对无列表符号的纯文本展示正文，列表消息不受影响', () => {
  const props = vue.reactive({ content: '## 系统公告\n普通第一行文本\n第二行提示内容' })
  const { parsed } = runSfcSetup('components/settings/PushMessageCard.vue', ['parsed'], {
    props,
    imports: {},
  })
  assert.equal(parsed.value.title, '系统公告')
  assert.equal(parsed.value.events.length, 0)
  assert.equal(parsed.value.plainLines.length, 2)
  assert.equal(parsed.value.plainLines[0][0].text, '普通第一行文本')
  assert.equal(parsed.value.plainLines[1][0].text, '第二行提示内容')

  props.content = '## 农场动态\n> 副标题\n- **出售成功** ×3\n  出售苹果获得金币'
  assert.equal(parsed.value.events.length, 1)
  assert.equal(parsed.value.events[0].label, '出售成功')
  assert.equal(parsed.value.plainLines.length, 0)
})

test('57: 口令兑换默认仅勾选当前在线账号，请求带超时与 skipErrorToast，新兑换清空旧结果', async (t) => {
  const accountA = { id: 'a', name: '账号A', connected: true }
  const accountB = { id: 'b', name: '账号B', connected: true }
  const accountsRef = vue.ref([accountA, accountB])
  const currentIdRef = vue.ref('a')
  const accountStoreMock = {
    accounts: accountsRef,
    currentAccount: vue.computed(() => accountsRef.value.find(a => a.id === currentIdRef.value)),
    fetchAccounts: async () => {},
  }
  const toasts = { error: [], warning: [], success: [], info: [] }
  let postImpl = async () => ({
    data: { ok: true, data: { code: 'CODE1', redeemedAt: Date.now(), total: 1, succeeded: 1, failed: 0, skipped: 0, results: [{ accountId: 'a', accountName: 'A', nick: '', platform: 'qq', ok: true, status: 'succeeded', code: 'CODE1', items: [], message: 'ok', errorCode: 0, error: '', outcomeUnknown: false }] } },
  })
  const postCalls = []
  const api = {
    post: async (...args) => {
      postCalls.push(args)
      return postImpl(...args)
    },
  }
  const setup = runSfcSetup('components/settings/GiftCodeRedeemPanel.vue', [
    'codeInput', 'selectedAccountIds', 'latestResult', 'actionError', 'handleRedeem', 'selectionTouched',
  ], {
    imports: {
      pinia: { storeToRefs: store => store },
      '@/api': { __esModule: true, default: api, getApiErrorMessage: getApiErrorMessageMock },
      '@/stores/account': {
        useAccountStore: () => accountStoreMock,
        getPlatformLabel: () => '',
        getPlatformClass: () => '',
      },
      '@/stores/toast': { useToastStore: () => ({ error: m => toasts.error.push(m), warning: m => toasts.warning.push(m), success: m => toasts.success.push(m), info: m => toasts.info.push(m) }) },
      '@/components/ui/BaseButton.vue': { default: {} },
      '@/components/ui/BaseInput.vue': { default: {} },
    },
  })

  await vue.nextTick()
  assert.deepEqual(setup.selectedAccountIds.value, ['a'], '默认只勾选当前账号 a 而不是全部在线账号')

  setup.codeInput.value = 'CODE1'
  await setup.handleRedeem()
  assert.equal(postCalls.length, 1)
  assert.deepEqual(postCalls[0][1].accountIds, ['a'])
  assert.equal(postCalls[0][2].timeout, 60000)
  assert.equal(postCalls[0][2].skipErrorToast, true)
  assert.equal(setup.latestResult.value?.code, 'CODE1')

  // 第二次请求超时抛错：旧成功结果必须清空，本地只弹一次中文错误。
  postImpl = async () => { throw new Error('timeout of 60000ms exceeded') }
  await setup.handleRedeem()
  assert.equal(setup.latestResult.value, null, '新兑换失败后不残留旧成功结果')
  assert.match(setup.actionError.value, /超时/)
  assert.doesNotMatch(setup.actionError.value, /timeout of/i)
  assert.equal(toasts.error.length, 1)
})

test('59: GameSpaceSwitch 禁用原因可见、router.push 失败恢复状态并提示，无同名页先确认落概览', async () => {
  const oldWindow = globalThis.window
  const confirmCalls = []
  globalThis.window = {
    setTimeout: (fn, ms) => setTimeout(fn, Math.min(ms, 1)),
    clearTimeout: clearTimeout.bind(globalThis),
    requestAnimationFrame: fn => setTimeout(fn, 0),
    matchMedia: () => ({ matches: true }),
    confirm: (msg) => { confirmCalls.push(msg); return true },
  }
  const toastErrors = []
  const transitionRef = vue.ref(null)
  const appStore = vue.reactive({ spaceSwitching: false })
  const ranchStore = vue.reactive({ busy: false, loading: false, state: {}, error: '' })
  let pushShouldFail = true
  const routerPushCalls = []
  try {
    const props = {}
    const { switchSpace, disabledReason, switchTitle } = runSfcSetup('components/GameSpaceSwitch.vue', [
      'switchSpace', 'disabledReason', 'switchTitle',
    ], {
      props,
      imports: {
        'pinia': { storeToRefs: store => store },
        'vue-router': {
          useRoute: () => ({ name: 'analytics', meta: {} }),
          useRouter: () => ({
            push: async (path) => {
              routerPushCalls.push(path)
              if (pushShouldFail) throw new Error('chunk load failed')
            },
          }),
        },
        '@/components/space-transition': {
          SPACE_ENTER_MS: 1, SPACE_LEAVE_MS: 1,
          spaceTransition: transitionRef,
        },
        '@/router/menu': {
          getSpaceMenu: (inRanch) => inRanch ? [{ name: 'ranch-dashboard', path: 'ranch' }] : [{ name: 'dashboard', path: '' }],
        },
        '@/stores/account': { useAccountStore: () => ({ currentAccountId: vue.ref('1') }) },
        '@/stores/app': { useAppStore: () => appStore },
        '@/stores/ranch': { useRanchStore: () => ranchStore },
        '@/stores/toast': { useToastStore: () => ({ error: m => toastErrors.push(m) }) },
      },
    })

    // 无同名页的 analytics 切空间：先确认会前往概览
    assert.equal(disabledReason.value, '')
    pushShouldFail = true
    await switchSpace()
    assert.equal(confirmCalls.length, 1)
    assert.match(confirmCalls[0], /概览/)
    assert.deepEqual(routerPushCalls, ['/ranch'])
    assert.equal(appStore.spaceSwitching, false, '失败后恢复切换标志')
    assert.equal(transitionRef.value, null, '失败后清理过场动画状态')
    assert.deepEqual(toastErrors, ['页面切换失败，请重试'])

    ranchStore.busy = true
    assert.match(disabledReason.value, /牧场操作/)
    assert.match(switchTitle.value, /暂时无法切换/)
    assert.equal(routerPushCalls.length, 1)
  }
  finally {
    globalThis.window = oldWindow
  }
})
