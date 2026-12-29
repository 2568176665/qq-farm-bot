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
const FRIENDS_SOURCE = fs.readFileSync(path.join(WEB_DIR, 'src/views/Friends.vue'), 'utf8')

function apiErrorMessage(error, fallback = '请求失败') {
  return String(error?.response?.data?.error || error?.message || error?.error || fallback)
}

function makeDeferred() {
  let resolve, reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

function fakeStoreToRefs(obj) {
  return Object.fromEntries(Object.entries(obj).filter(([, value]) => isRef(value)).map(([key, value]) => [key, value]))
}

function mountFriendsView(t) {
  const accountStore = {
    currentAccountId: ref('acc-1'),
    currentAccount: ref({ id: 'acc-1', running: true, platform: 'qq' }),
  }
  const statusStore = { status: ref({ accountId: 'acc-1', connection: { connected: true } }) }
  const toasts = []
  const toast = {
    success: msg => toasts.push({ type: 'success', msg }),
    error: msg => toasts.push({ type: 'error', msg }),
    warning: msg => toasts.push({ type: 'warning', msg }),
    info: msg => toasts.push({ type: 'info', msg }),
  }
  const routerCalls = []
  const guardCalls = []
  const methodCalls = { operate: [], fetchKnownSettings: [], fetchLands: [], removeGid: [] }
  const handlers = {}

  const refDefaults = {
    friends: [],
    loading: false,
    friendsListState: 'ready',
    friendsError: '',
    friendLands: {},
    friendLandsLoading: {},
    friendLandsError: {},
    friendLandsLoaded: {},
    friendCareer: {},
    blacklist: [],
    stealBlacklist: [],
    blacklistLoading: false,
    stealBlacklistLoading: false,
    blacklistError: '',
    stealBlacklistError: '',
    blacklistLoadedAccount: 'acc-1',
    stealBlacklistLoadedAccount: 'acc-1',
    interactRecords: [],
    interactLoading: false,
    interactError: '',
    interactionItems: [],
    interactionItemsLoading: false,
    interactionItemsError: '',
    interactionUsePending: false,
    interactionUseError: '',
    knownFriendGids: [],
    knownFriendSettings: null,
    knownFriendSettingsLoading: false,
    knownFriendSettingsSaving: false,
  }
  const friendStore = Object.fromEntries(Object.entries(refDefaults).map(([key, value]) => [key, ref(value)]))
  Object.assign(friendStore, {
    fetchFriends: async () => true,
    fetchFriendsCache: async () => {},
    fetchInteractionItems: async () => true,
    fetchFriendLands: async (acc, fid) => { methodCalls.fetchLands.push([acc, fid]); return true },
    fetchBlacklist: async () => true,
    fetchStealBlacklist: async () => true,
    resetInteractionState: () => {},
    resetFriendLandState: () => {},
    resetBlacklistState: () => { friendStore.blacklist.value = []; friendStore.stealBlacklist.value = [] },
    getInteractionUsedLandIds: () => [],
    operate: async (...args) => {
      methodCalls.operate.push(args)
      return handlers.operate ? handlers.operate(...args) : { ok: true, message: '操作成功' }
    },
    toggleBlacklist: async (acc, gid) => handlers.toggleBlacklist ? handlers.toggleBlacklist(acc, gid) : { ok: true },
    toggleStealBlacklist: async (acc, gid) => handlers.toggleStealBlacklist ? handlers.toggleStealBlacklist(acc, gid) : { ok: true },
    deleteFriend: async () => ({ ok: true }),
    removeKnownFriendGid: async (...args) => { methodCalls.removeGid.push(args); return handlers.removeGid ? handlers.removeGid(...args) : true },
    removeUnsyncedKnownFriendGids: async () => ({ ok: true, removedCount: 0 }),
    batchAddKnownFriendGids: async (acc, gids) => handlers.batchAdd ? handlers.batchAdd(acc, gids) : { ok: true, addedCount: gids.length },
    saveKnownFriendSettings: async () => ({ ok: true, data: friendStore.knownFriendSettings.value }),
    fetchKnownFriendSettings: async () => {
      methodCalls.fetchKnownSettings.push(accountStore.currentAccountId.value)
      const data = friendStore.knownFriendSettings.value || { knownFriendGids: friendStore.knownFriendGids.value, knownFriendGidSyncCooldownSec: 60, friendsListCacheTtlSec: 120 }
      friendStore.knownFriendSettings.value = data
      return { ok: true, data }
    },
  })

  const originalWindow = globalThis.window
  const confirmQueue = []
  globalThis.window = { confirm: () => confirmQueue.length ? confirmQueue.shift() : true }

  const component = (() => {
    const filename = path.join(WEB_DIR, 'src/views/Friends.vue')
    const { descriptor } = parse(FRIENDS_SOURCE, { filename })
    const compiled = compileScript(descriptor, { id: 'ux-w2-friends', inlineTemplate: false })
    const { outputText } = ts.transpileModule(compiled.content, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    })
    const mod = { exports: {} }
    const fallbackRequire = createRequire(filename)
    const imports = {
      '@vueuse/core': { useIntervalFn: () => ({ pause() {}, resume() {} }) },
      'vue-router': { useRouter: () => ({ push: async loc => { routerCalls.push(loc) } }) },
      'pinia': { storeToRefs: fakeStoreToRefs },
      '@/api': { __esModule: true, default: { get: async () => ({ data: { ok: true, data: {} } }), post: async () => ({ data: { ok: true, data: {} } }) }, getApiErrorMessage: apiErrorMessage },
      '@/composables/useUnsavedEditGuard': { useUnsavedEditGuard: (isDirty, options) => guardCalls.push({ isDirty, options }) },
      '@/utils/interaction-item-rules': { interactionItemTargetReason: () => '' },
      '@/stores/account': { useAccountStore: () => accountStore },
      '@/stores/friend': { useFriendStore: () => friendStore },
      '@/stores/status': { useStatusStore: () => statusStore },
      '@/stores/toast': { useToastStore: () => toast },
    }
    new Function('require', 'module', 'exports', outputText)((id) => {
      if (id === '@/components/friends/close-help-l4') {
        const tsFile = path.join(WEB_DIR, 'src/components/friends/close-help-l4.ts')
        const js = ts.transpileModule(fs.readFileSync(tsFile, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
        const sub = { exports: {} }
        new Function('require', 'module', 'exports', js)(fallbackRequire, sub, sub.exports)
        return sub.exports
      }
      if (Object.hasOwn(imports, id))
        return imports[id]
      if (id === 'vue')
        return new Proxy(vue, { get(target, prop) { return prop === 'onBeforeUnmount' ? () => {} : target[prop] } })
      if (id.startsWith('naive-ui/'))
        return new Proxy({}, { get: (_target, key) => String(key).replace(/^N/, '') })
      if (id.endsWith('.vue'))
        return { default: {} }
      return fallbackRequire(id)
    }, mod, mod.exports)
    return mod.exports.default
  })()

  const scope = effectScope()
  let bindings
  scope.run(() => { bindings = component.setup({}, { expose() {}, emit() {}, attrs: {}, slots: {} }) })

  t.after(() => {
    scope.stop()
    if (originalWindow === undefined)
      delete globalThis.window
    else
      globalThis.window = originalWindow
  })

  return { b: bindings, friendStore, accountStore, toasts, toast, routerCalls, guardCalls, methodCalls, handlers, confirmQueue }
}

const tick = async () => {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

test('103: 捣乱不再提前假提示，统一 await operate 后按 result.ok 提示且确认期间 loading 防重', async (t) => {
  assert.doesNotMatch(FRIENDS_SOURCE, /toast\.info\('已在捣乱中，间隔较长/)
  assert.match(FRIENDS_SOURCE, /:loading="confirmLoading"/)

  const env = mountFriendsView(t)
  const deferred = makeDeferred()
  env.handlers.operate = () => deferred.promise

  const event = { stopPropagation() {} }
  env.b.handleOp('555', 'bad', event)
  assert.equal(env.methodCalls.operate.length, 0, '弹确认前不发送请求')
  assert.equal(env.toasts.some(entry => String(entry.msg).includes('已在捣乱中')), false)

  const confirming = env.b.onConfirm()
  assert.equal(env.b.confirmLoading.value, true, 'operate 执行期间确认弹窗 loading 为真')
  await env.b.onConfirm() // 重复点击被直接忽略
  assert.equal(env.methodCalls.operate.length, 1, '确认执行期间重复点击不重复发请求')

  deferred.resolve({ ok: false, message: '对方当前有作物保护，捣乱失败' })
  await confirming
  assert.equal(env.toasts.some(entry => entry.type === 'success'), false, '失败绝不提示成功')
  assert.ok(env.toasts.some(entry => entry.type === 'error' && entry.msg === '对方当前有作物保护，捣乱失败'))

  env.handlers.operate = async () => ({ ok: true, message: '捣乱指令已执行' })
  env.b.handleOp('555', 'bad', event)
  await env.b.onConfirm()
  assert.ok(env.toasts.some(entry => entry.type === 'success' && entry.msg === '捣乱指令已执行'))
})

test('104: parseBatchGids 严格校验并区分无效项；部分未成功不关弹窗；统计为全局口径且单删有确认', async (t) => {
  const env = mountFriendsView(t)
  const { b, friendStore } = env

  b.batchGidInput.value = '1001, 1002abc，12.5 -5 0 1001  1003'
  assert.deepEqual(b.batchGidParsed.value.valid, [1001, 1003])
  assert.deepEqual(b.batchGidParsed.value.invalid, ['1002abc', '12.5', '-5', '0'])

  b.batchGidInput.value = '123abc'
  assert.equal(b.batchGidParsed.value.valid.length, 0, '全是无效项时有效数为 0，导入按钮禁用依据成立')
  await b.handleBatchAddKnownFriendGids()
  assert.ok(env.toasts.some(entry => entry.type === 'error' && /有效的正整数 GID/.test(entry.msg)))

  // 单删 GID 需确认弹窗，成功/失败均有明确反馈
  b.handleRemoveGidFromList(1001)
  assert.equal(env.methodCalls.removeGid.length, 0, '未确认前不删除')
  env.handlers.removeGid = async () => false
  await b.onConfirm()
  assert.deepEqual(env.methodCalls.removeGid, [['acc-1', 1001]])
  assert.ok(env.toasts.some(entry => entry.type === 'error' && entry.msg.includes('1001')))
  env.handlers.removeGid = async () => true
  b.handleRemoveGidFromList(1001)
  await b.onConfirm()
  assert.ok(env.toasts.some(entry => entry.type === 'success' && entry.msg.includes('1001')))

  // 全局统计不受搜索过滤影响；删除按钮针对筛选出的未同步项
  friendStore.knownFriendGids.value = [1, 2, 3]
  friendStore.friends.value = [{ gid: 1 }]
  b.gidSearchKeyword.value = '3'
  assert.equal(b.syncedGidCount.value, 1)
  assert.equal(b.unsyncedGidCount.value, 2)
  assert.equal(b.filteredUnsyncedGidCount.value, 1)
  assert.match(FRIENDS_SOURCE, /删除当前筛选出的 \{\{ filteredUnsyncedGidCount \}\} 个未同步 GID/)

  // 提交 2 个、实际新增 1 个、未成功 1 个：弹窗保留并展示明细
  friendStore.knownFriendGids.value = []
  b.batchGidInput.value = '2001, 2002'
  b.openBatchAddModal()
  await tick()
  env.handlers.batchAdd = async () => {
    friendStore.knownFriendGids.value = [2001]
    return { ok: true, addedCount: 1 }
  }
  await b.handleBatchAddKnownFriendGids()
  assert.equal(b.showBatchAddGidModal.value, true, '有未成功项时弹窗不自动关闭')
  assert.equal(b.batchAddReport.value.unsuccessful, 1)
  assert.equal(b.batchAddReport.value.submitted, 2)
  assert.equal(b.batchAddReport.value.added, 1)
  assert.match(b.batchAddReport.value.message, /提交 2 个，实际新增 1 个（已存在跳过 0 个，未成功 1 个）/)
  b.closeBatchAddModal(true)
  assert.equal(b.showBatchAddGidModal.value, false)
})

test('105: 设置未保存时刷新先确认并接入未保存守卫；跨好友勾选按好友记忆不清空；农场道具文案不矛盾', async (t) => {
  const env = mountFriendsView(t)
  const { b, friendStore } = env
  await tick()

  assert.equal(env.guardCalls.length, 1)
  assert.deepEqual(env.guardCalls[0].options, { guardRoute: true, guardReload: true })

  const baseline = { knownFriendGids: [], knownFriendGidSyncCooldownSec: 60, friendsListCacheTtlSec: 120 }
  friendStore.knownFriendSettings.value = baseline
  b.resetSettingsDraft()
  assert.equal(b.settingsChanged.value, false)
  b.localKnownFriendGidSyncCooldownSec.value = 90
  assert.equal(b.settingsChanged.value, true)
  assert.equal(env.guardCalls[0].isDirty.value, true)

  // 点刷新时取消确认 -> 不重新拉取也不丢草稿
  env.confirmQueue.push(false)
  const callsBefore = env.methodCalls.fetchKnownSettings.length
  await b.handleRefreshKnownFriendSettings()
  assert.equal(env.methodCalls.fetchKnownSettings.length, callsBefore)
  assert.equal(b.localKnownFriendGidSyncCooldownSec.value, 90)

  // 点刷新时确认 -> 放弃草稿重新读取
  env.confirmQueue.push(true)
  await b.handleRefreshKnownFriendSettings()
  assert.equal(env.methodCalls.fetchKnownSettings.length, callsBefore + 1)
  assert.equal(b.settingsChanged.value, false)

  // 按好友勾选记忆：A 勾选 1、2，切到 B 勾选 9 后切回 A，A 勾选还在
  friendStore.interactionItems.value = [{ itemId: 'it1', name: '友好肥', count: 5, targetKind: 'land' }]
  friendStore.friendLands.value = {
    A: [{ id: 1 }, { id: 2 }],
    B: [{ id: 9 }],
  }
  b.selectedInteractionItemId.value = 'it1'
  b.toggleFriend('A')
  b.toggleInteractionLand('A', { id: 1 })
  b.toggleInteractionLand('A', { id: 2 })
  b.toggleFriend('B')
  b.toggleInteractionLand('B', { id: 9 })
  assert.deepEqual(b.validSelectedInteractionIds('A'), ['1', '2'])
  b.toggleFriend('A')
  assert.deepEqual(b.validSelectedInteractionIds('A'), ['1', '2'], '切回好友 A 勾选不丢')
  assert.deepEqual(b.validSelectedInteractionIds('B'), ['9'], '不同好友勾选互不影响')

  // 农场级道具只显示整体作用提示，选地提示加 targetKind 条件隐藏
  assert.match(FRIENDS_SOURCE, /v-if="selectedInteractionItem\.targetKind === 'farm'" class="mt-1 text-ink-2">\s*作用于好友农场整体，无需选择地块。/)
  assert.match(FRIENDS_SOURCE, /<div v-else class="mt-1 text-ink-2">\s*仅可选择生长期作物/)
})

test('101/106: 好友菜单黑名单标签以当前账号已确认数据为准，宠物同步指引指向真实运行日志', async (t) => {
  assert.match(FRIENDS_SOURCE, /已开始后台完整同步好友宠物，可在概览页「运行日志」查看自动化进度/)
  assert.doesNotMatch(FRIENDS_SOURCE, /需要中止可点「停止同步」/)
  assert.match(FRIENDS_SOURCE, /\{\{ petSyncStopped \? '今日已停止自动同步' : '停止今日自动同步' \}\}/)
  assert.match(FRIENDS_SOURCE, /停止今天的自动好友宠物同步\？手动同步仍可用/)
  assert.match(FRIENDS_SOURCE, /查看日志/)

  const env = mountFriendsView(t)
  const { b, friendStore } = env

  // 数据属于旧账号：不展示「已屏蔽」标签集合，菜单「移出黑名单」不可直接用旧名单判断
  friendStore.blacklist.value = [{ gid: 777, name: '旧账号黑名单好友' }]
  friendStore.blacklistLoadedAccount.value = 'old-account'
  const friend = { gid: 777, name: '好友777' }
  assert.equal(b.blacklistConfirmed.value, false)
  assert.equal(b.blacklistGidSet.value.has(777), false)
  // 未确认时菜单可点击触发加载/重试（仅正在请求时才禁用），不能用旧账号名单判断「移出黑名单」
  const unconfirmedMenu = b.friendMoreOptions(friend)
  assert.equal(unconfirmedMenu[0].disabled, false)
  assert.match(unconfirmedMenu[0].label, /加载黑名单状态|重试/)
  friendStore.blacklistLoading.value = true
  assert.equal(b.friendMoreOptions(friend)[0].disabled, true)
  assert.match(b.friendMoreOptions(friend)[0].label, /加载中/)
  friendStore.blacklistLoading.value = false

  // 加载完成确认属于当前账号后菜单才反映真实状态
  friendStore.blacklistLoadedAccount.value = 'acc-1'
  assert.equal(b.blacklistConfirmed.value, true)
  assert.equal(b.blacklistGidSet.value.has(777), true)
  assert.equal(b.friendMoreOptions(friend)[0].label, '移出黑名单')

  // 切换失败 toast 明确错误，成功才提示成功
  env.handlers.toggleBlacklist = async () => ({ ok: false, message: '黑名单写入被拒' })
  await b.handleToggleBlacklist(friend, { stopPropagation() {} })
  assert.ok(env.toasts.some(entry => entry.type === 'error' && entry.msg === '黑名单写入被拒'))

  env.handlers.toggleBlacklist = async () => ({ ok: true })
  friendStore.blacklist.value = []
  await b.handleToggleBlacklist(friend, { stopPropagation() {} })
  assert.ok(env.toasts.some(entry => entry.type === 'success' && entry.msg === '已加入黑名单'))
})

test('好友空态按加载结果区分，停止自动同步后仍有可见手动入口', (t) => {
  const { b, friendStore } = mountFriendsView(t)
  for (const [state, title] of Object.entries({
    unloaded: '尚未读取好友列表', ready: '暂无好友', partial: '好友详情尚未返回', error: '好友列表读取失败',
  })) {
    friendStore.friendsListState.value = state
    assert.equal(b.friendListEmptyTitle.value, title)
  }
  assert.match(FRIENDS_SOURCE, /petSyncStopped \? '仍可手动同步宠物'/)
  assert.match(FRIENDS_SOURCE, /:title="friendListEmptyTitle"[^]*?@click="handleRefreshFriends"/)
})

test('确认操作缺少错误详情时指出动作并提示核实结果', async (t) => {
  const env = mountFriendsView(t)
  env.handlers.operate = async () => { throw new Error() }
  env.b.handleOp('555', 'bad', { stopPropagation() {} })
  await env.b.onConfirm()
  assert.ok(env.toasts.some(entry => entry.msg === '捣乱失败，请刷新列表确认结果'))
})
