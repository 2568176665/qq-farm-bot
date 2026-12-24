import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const { parse, compileScript } = require('vue/compiler-sfc')
const vue = require('vue')
const { effectScope, isRef, nextTick, ref } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function apiErrorMessage(error, fallback = '请求失败') {
  return String(error?.response?.data?.error || error?.message || error?.error || fallback)
}

function loadSfcSetup(relativePath, imports, hooks = {}) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const compiled = compileScript(descriptor, { id: 'ux-w2-test', inlineTemplate: false })
  const { outputText } = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  const fallbackRequire = createRequire(filename)
  const vueModule = new Proxy(vue, {
    get(target, prop) {
      if (prop === 'onMounted' && hooks.onMounted) return hooks.onMounted
      if (prop === 'onBeforeUnmount' && hooks.onBeforeUnmount) return hooks.onBeforeUnmount
      return target[prop]
    },
  })
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id))
      return imports[id]
    if (id === 'vue')
      return vueModule
    if (id.startsWith('naive-ui/'))
      return { NButton: {}, NCard: {}, NModal: {}, NSelect: {}, NInput: {} }
    if (id.endsWith('.vue'))
      return { default: {} }
    return fallbackRequire(id)
  }, mod, mod.exports)
  return mod.exports.default || mod.exports
}

function fakeStoreToRefs(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => isRef(value)).map(([key, value]) => [key, value]))
}

function makeSessionStorage() {
  const data = new Map()
  return {
    data,
    getItem: key => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(String(key), String(value)),
    removeItem: key => data.delete(key),
    clear: () => data.clear(),
  }
}

const flush = async () => {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

function makeOverview(overrides = {}) {
  return {
    weeklyLimit: 500,
    weeklies: [],
    weeklyError: null,
    friends: { count: 1, friends: [{ gid: '1001', name: '密友甲', avatarUrl: '', level: 30, relationType: 1, relationTypeName: '恋人', relationLevel: 1, intimacy: 120, intimacyNext: 280, remark: '', stats: { days: 2, stolenCrops: 1, farmTended: 1, itemInteractions: 1 } }] },
    friendsError: null,
    applications: { count: 1, applications: [{ gid: '2001', name: '申请人', avatarUrl: '', level: 20, relationType: 3, relationTypeName: '兄弟', status: 1, unread: true, createdAt: 1700000000 }], unreadCount: 1 },
    applicationsError: null,
    candidates: { count: 1, candidates: [{ gid: '3001', name: '候选人', avatarUrl: '', level: 40, intimacy: 80 }] },
    candidatesError: null,
    interactions: { count: 1, interactions: [{ gid: '1001', name: '密友甲', avatarUrl: '', level: 30, relationType: 1, relationTypeName: '恋人', relationLevel: 1, intimacy: 120, eventType: 1, eventLabel: '亲密度提升', createdAt: 1700000100 }], unread: 3, page: 1 },
    interactionsError: null,
    fetchedAt: Date.now(),
    cached: false,
    ...overrides,
  }
}

function mountCloseFriendPanel(t, { session = makeSessionStorage(), accountId = 'A' } = {}) {
  const originalSession = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', { value: session, configurable: true, writable: true })
  const scopes = []

  const accountStore = { currentAccountId: ref(accountId), currentAccount: ref({ id: accountId, running: true }) }
  const statusStore = { status: ref({ accountId, connection: { connected: true } }) }
  const toasts = []
  const toast = {
    success: msg => toasts.push({ type: 'success', msg }),
    error: msg => toasts.push({ type: 'error', msg }),
    warning: msg => toasts.push({ type: 'warning', msg }),
    info: msg => toasts.push({ type: 'info', msg }),
  }

  const handlers = {}
  const storeCalls = { viewedInteractions: [], viewedApplications: [], fetchOverview: [], setActiveAccount: [], claimReward: [] }
  const closeFriendStore = {
    overview: ref(makeOverview()),
    loading: ref(false),
    error: ref(''),
    options: ref({
      relations: [
        { type: 1, name: '恋人', verified: true, maxCount: 1, minIntimacy: 100 },
        { type: 2, name: '姐妹', verified: true, maxCount: 5, minIntimacy: 100 },
        { type: 3, name: '兄弟', verified: true, maxCount: 5, minIntimacy: 100 },
        { type: 4, name: '农友', verified: true, maxCount: 5, minIntimacy: 100 },
      ],
      remarks: [{ relationType: 3, relationName: '兄弟', options: ['宝贝', '老铁', '死党'] }],
    }),
    setActiveAccount: id => { storeCalls.setActiveAccount.push(id); closeFriendStore.accountId?.value && (closeFriendStore.accountId.value = id) },
    fetchOverview: async (id, force) => {
      storeCalls.fetchOverview.push([id, force])
      if (handlers.fetchOverview)
        return handlers.fetchOverview(id, force)
    },
    fetchOptions: async () => {},
    apply: async (gid, type) => handlers.apply ? handlers.apply(gid, type) : undefined,
    accept: async gid => handlers.accept ? handlers.accept(gid) : undefined,
    reject: async gid => handlers.reject ? handlers.reject(gid) : undefined,
    dissolve: async gid => handlers.dissolve ? handlers.dissolve(gid) : undefined,
    setRemark: async (gid, remark) => handlers.setRemark ? handlers.setRemark(gid, remark) : undefined,
    claimReward: async (gid, eventType) => {
      storeCalls.claimReward.push([gid, eventType])
      return handlers.claimReward ? handlers.claimReward(gid, eventType) : undefined
    },
    markInteractionsViewed: async page => { storeCalls.viewedInteractions.push(page); return handlers.markInteractionsViewed ? handlers.markInteractionsViewed(page) : true },
    markApplicationsViewed: async gids => { storeCalls.viewedApplications.push(gids); return handlers.markApplicationsViewed ? handlers.markApplicationsViewed(gids) : true },
  }
  closeFriendStore.accountId = ref(accountId)

  const mounted = []
  const Panel = loadSfcSetup('components/friends/CloseFriendPanel.vue', {
    'pinia': { storeToRefs: fakeStoreToRefs },
    '@/api': { getApiErrorMessage: apiErrorMessage },
    '@/composables/use-modal-a11y': { useModalA11y: () => ({ onKeydown: () => {} }) },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/close-friend': { useCloseFriendStore: () => closeFriendStore },
    '@/stores/status': { useStatusStore: () => statusStore },
    '@/stores/toast': { useToastStore: () => toast },
  }, {
    onMounted: fn => mounted.push(fn),
    onBeforeUnmount: () => {},
  })

  function instance() {
    const scope = effectScope()
    let b
    scope.run(() => { b = Panel.setup({}, { expose() {}, emit() {}, attrs: {}, slots: {} }) })
    scopes.push(scope)
    return { b, scope }
  }

  t.after(() => {
    for (const scope of scopes)
      scope.stop()
    if (originalSession)
      Object.defineProperty(globalThis, 'sessionStorage', originalSession)
    else
      delete globalThis.sessionStorage
  })

  return { instance, mounted, accountStore, closeFriendStore, handlers, storeCalls, toasts, session }
}

test('109: 称谓不在预设项时默认保持原称谓不覆盖首项，失败弹窗保留选择与内联错误，成功才关闭', async (t) => {
  const env = mountCloseFriendPanel(t)
  const { b } = env.instance()

  // 当前称谓「祖传昵称」不在预设列表：默认选中「保持原称谓（不修改）」，绝不预填「宝贝」
  b.openRemark('1001', '密友甲', '祖传昵称', 3)
  assert.equal(b.remarkModal.value.show, true)
  assert.match(b.remarkModal.value.currentRemark, /祖传昵称/)
  const keepOption = b.remarkSelectOptions.value.find(option => option.label === '保持原称谓（不修改）')
  assert.ok(keepOption, '提供保持原称谓选项')
  assert.equal(b.remarkModal.value.value, keepOption.value)
  assert.equal(b.canSaveRemark.value, false, '未主动选新称谓前不可保存提交')

  b.remarkModal.value.value = '宝贝'
  assert.equal(b.canSaveRemark.value, true)
  let calls = 0
  env.handlers.setRemark = async (gid, remark) => {
    calls++
    assert.equal(gid, '1001')
    assert.equal(remark, '宝贝')
    if (calls === 1)
      throw new Error('游戏服务端拒绝修改该称谓')
  }

  await b.saveRemark()
  assert.equal(b.remarkModal.value.show, true, '保存失败弹窗保持打开')
  assert.equal(b.remarkModal.value.value, '宝贝', '失败保留已选称谓')
  assert.match(b.remarkModal.value.error, /游戏服务端拒绝修改该称谓/)

  await b.saveRemark()
  assert.equal(calls, 2)
  assert.equal(b.remarkModal.value.show, false, '只有成功才关闭弹窗')

  // 原称谓在预设内时默认选中当前值
  b.openRemark('1001', '密友甲', '老铁', 3)
  assert.equal(b.remarkModal.value.value, '老铁')
  assert.equal(b.canSaveRemark.value, false, '未产生新值时不提交无意义写请求')
})

test('109: 关系选项按人数上限与 minIntimacy 动态禁用并给出原因，建立失败保留弹窗和所选类型', async (t) => {
  const env = mountCloseFriendPanel(t)
  const { b } = env.instance()
  env.closeFriendStore.options.value = {
    relations: [
      { type: 1, name: '恋人', verified: true, maxCount: 1, minIntimacy: 100 },
      { type: 2, name: '姐妹', verified: true, maxCount: 5, minIntimacy: 200 },
      { type: 3, name: '兄弟', verified: true, maxCount: 5, minIntimacy: 50 },
    ],
    remarks: [],
  }

  b.openRelation('3001', '候选人', 80)
  // 恋人当前已有 1 位（overview 密友 relationType=1），已满员
  const lover = b.relationOptions.value.find(o => o.type === 1)
  assert.equal(b.relationOptionState(lover).disabled, true)
  assert.match(b.relationOptionState(lover).reason, /已达关系人数上限/)
  const sister = b.relationOptions.value.find(o => o.type === 2)
  assert.match(b.relationOptionState(sister).reason, /需亲密度 200（当前 80）/)
  // 兄弟亲密度 50 满足且未满员，自动默认选中可选的兄弟
  assert.equal(b.relationModal.value.type, 3)

  // 尝试直接选禁用项不会改变选中类型
  b.selectRelationType(2)
  assert.equal(b.relationModal.value.type, 3)

  let applyCalls = 0
  env.handlers.apply = async (gid, type) => {
    applyCalls++
    assert.deepEqual([gid, type], ['3001', 3])
    if (applyCalls === 1)
      throw new Error('申请发送失败，请稍后重试')
  }
  await b.confirmRelation()
  assert.equal(b.relationModal.value.show, true, '建立关系失败弹窗不关')
  assert.equal(b.relationModal.value.type, 3, '所选关系类型保留')
  assert.match(b.relationModal.value.error, /申请发送失败/)

  await b.confirmRelation()
  assert.equal(b.relationModal.value.show, false, '重试成功后才关窗')

  const source = fs.readFileSync(path.join(WEB_DIR, 'src/components/friends/CloseFriendPanel.vue'), 'utf8')
  assert.doesNotMatch(source, /取值来自解包的客户端配置表|均需亲密度满 100/)
})

test('23: 拒绝与解除确认弹窗失败保持打开并内联报错，ConfirmModal 带 loading 防重', async (t) => {
  const env = mountCloseFriendPanel(t)
  const { b } = env.instance()
  const source = fs.readFileSync(path.join(WEB_DIR, 'src/components/friends/CloseFriendPanel.vue'), 'utf8')

  b.askReject('2001', '申请人')
  env.handlers.reject = async () => { throw new Error('申请已失效或已处理') }
  await b.confirmReject()
  assert.ok(b.rejectTarget.value, '拒绝失败后弹窗仍打开')
  assert.match(b.rejectError.value, /申请已失效或已处理/)
  env.handlers.reject = async () => {}
  await b.confirmReject()
  assert.equal(b.rejectTarget.value, null, '拒绝成功后关闭')

  b.askDissolve('1001', '密友甲')
  env.handlers.dissolve = async () => { throw new Error('解除关系超时') }
  await b.confirmDissolve()
  assert.ok(b.dissolveTarget.value, '解除失败后弹窗仍打开')
  assert.match(b.dissolveError.value, /解除关系超时/)
  env.handlers.dissolve = async () => {}
  await b.confirmDissolve()
  assert.equal(b.dissolveTarget.value, null, '解除成功后关闭')

  // ConfirmModal 显式传 loading 且 runAction 在请求完成前不解锁 busyGid
  const confirmBlocks = source.match(/<ConfirmModal\b[\s\S]*?<\/ConfirmModal>/g) || []
  assert.ok(confirmBlocks.length >= 2)
  for (const block of confirmBlocks)
    assert.match(block, /:loading="/)
})

test('107: 切账号立即关闭并重置全部密友弹窗输入与错误状态', async (t) => {
  const env = mountCloseFriendPanel(t)
  const { b } = env.instance()

  b.openRelation('3001', '候选人', 80)
  b.relationModal.value.error = '旧错误'
  b.openRemark('1001', '密友甲', '祖传昵称', 3)
  b.remarkModal.value.value = '宝贝'
  b.askReject('2001', '申请人')
  b.rejectError.value = '旧拒绝错误'
  b.askDissolve('1001', '密友甲')
  b.dissolveError.value = '旧解除错误'

  env.accountStore.currentAccountId.value = 'B'
  await flush()

  assert.equal(b.relationModal.value.show, false)
  assert.equal(b.relationModal.value.gid, '')
  assert.equal(b.relationModal.value.error, '')
  assert.equal(b.remarkModal.value.show, false)
  assert.equal(b.remarkModal.value.value, '')
  assert.equal(b.rejectTarget.value, null)
  assert.equal(b.rejectError.value, '')
  assert.equal(b.dissolveTarget.value, null)
  assert.equal(b.dissolveError.value, '')
  assert.equal(env.storeCalls.setActiveAccount.at(-1), 'B')
  assert.ok(env.storeCalls.fetchOverview.some(([id]) => id === 'B'))
})

test('108: 进页 load 不自动消未读，用户触发才标记；领奖按账号持久化且重复领取静默同步', async (t) => {
  const session = makeSessionStorage()
  const env = mountCloseFriendPanel(t, { session, accountId: 'A' })
  const first = env.instance()

  await first.b.load(false)
  assert.deepEqual(env.storeCalls.viewedInteractions, [], 'load 完成后不自动标互动已读')
  assert.deepEqual(env.storeCalls.viewedApplications, [], 'load 完成后不自动标申请已读')

  // 用户主动点击「全部标为已读」后才发请求
  assert.equal(await first.b.markUnreadInteractionsByUser(false), true)
  assert.equal(env.storeCalls.viewedInteractions.length, 1)
  assert.equal(await first.b.markUnreadApplicationsByUser(false), true)
  assert.deepEqual(env.storeCalls.viewedApplications, [['2001']])

  const item = { gid: '1001', createdAt: 1700000100, eventType: 1 }
  await first.b.claimReward(item)
  assert.equal(first.b.isClaimed(item), true)
  assert.ok(session.getItem('close_friend_claimed_keys:A'), 'sessionStorage 键包含 accountId')

  // 切页签卸载重挂（新实例）：从 sessionStorage 恢复已领状态，不丢已领标记
  first.scope.stop()
  const second = env.instance()
  assert.equal(second.b.isClaimed(item), true, '重挂后领奖去重仍然生效')

  // 服务端返回「已领取/重复领取」错误：刷新概览并静默同步已领，不弹失败错误
  const errorCountBefore = env.toasts.filter(entry => entry.type === 'error').length
  const overviewBefore = env.storeCalls.fetchOverview.length
  env.handlers.claimReward = async () => { throw new Error('该奖励已领取，请勿重复领取') }
  const item2 = { gid: '1002', createdAt: 1700000200, eventType: 1 }
  await second.b.claimReward(item2)
  assert.equal(second.b.isClaimed(item2), true, '已领取错误也同步为已领')
  assert.ok(session.getItem('close_friend_claimed_keys:A').includes('1002-1700000200'))
  assert.ok(env.storeCalls.fetchOverview.slice(overviewBefore).some(([id, force]) => id === 'A' && force === true))
  assert.equal(env.toasts.filter(entry => entry.type === 'error').length, errorCountBefore, '重复领取不弹失败 toast')

  // 不同账号缓存互不影响
  const otherAccountEnv = mountCloseFriendPanel(t, { session, accountId: 'B' })
  assert.equal(otherAccountEnv.instance().b.isClaimed(item), false)
})
