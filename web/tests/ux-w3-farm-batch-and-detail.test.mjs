import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
// eslint-disable-next-line test/no-import-node-test
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { compileScript, compileTemplate, parse } from 'vue/compiler-sfc'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const vue = require('vue')
const { effectScope, nextTick, reactive, toRef } = vue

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
  return { component: mod.exports.default || mod.exports, source, descriptor }
}

function runSetup(component, props = {}) {
  const scope = effectScope()
  let bindings
  scope.run(() => {
    bindings = component.setup(props, { expose() {}, emit() {}, attrs: {}, slots: {} })
  })
  return { bindings, scope }
}

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const flush = async () => {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

const getApiErrorMessage = (err, fallback = '请求失败') => {
  const msg = err?.response?.data?.error || err?.error || err?.message
  if (err?.code === 'ECONNABORTED' || /timeout/i.test(String(err?.message || '')))
    return '请求超时，服务器可能仍在处理，请稍后核对结果'
  return msg || fallback
}
// 通过 loadSource 获取与组件一致的纯函数实现。
import { loadSource } from './load-source.mjs'
const realFarmUtils = loadSource('utils/farm-batch.ts')
const realItemRules = loadSource('utils/interaction-item-rules.ts')

function createFarmPanel(t, operateImpl, landsInput) {
  const lands = landsInput || [1, 2, 3, 4, 5].map(id => ({
    id, unlocked: true, status: 'growing', plantName: '白萝卜', matureInSec: 100, totalGrowTime: 200, needWater: true,
  }))
  const farmStore = reactive({
    lands,
    summary: {},
    socialEvents: [],
    career: null,
    loading: false,
    loaded: true,
    error: '',
    interactionItems: [],
    interactionItemsLoading: false,
    interactionItemsError: '',
    interactionUsePending: false,
    interactionUseError: '',
    fertilizePending: false,
    fertilizeError: '',
    resetLandState() {},
    getInteractionUsedLandIds: () => [],
    fetchLandsCalls: 0,
    async fetchLands() { this.fetchLandsCalls++; return true },
    async fetchInteractionItems() { return true },
    async fertilizeAll() { return { successCount: 1, skippedCount: 0 } },
    operate: operateImpl,
    async useSelfFarmItem() { return null },
    async useInteractionItemBatch() { return null },
    async cleanOwnFarmItems() { return null },
  })
  const accountStore = reactive({ currentAccountId: 'acc-1', currentAccount: { id: 'acc-1', running: true } })
  const settingStore = reactive({ settings: { automation: { show_manual_fertilizer: true } }, fetchSettings: async () => true })
  const statusStore = reactive({ status: { accountId: 'acc-1', connection: { connected: true }, status: {} } })
  const toastCalls = { success: [], error: [], warning: [], info: [] }
  const toastStore = Object.fromEntries(Object.keys(toastCalls).map(type => [type, (message, duration) => {
    toastCalls[type].push({ message, duration })
  }]))
  const route = reactive({ query: {} })

  const { component, source, descriptor } = loadSfcSetup('components/FarmPanel.vue', {
    '@vueuse/core': { useIntervalFn: () => ({ pause() {}, resume() {} }), useResizeObserver: () => {} },
    'pinia': { storeToRefs: store => Object.fromEntries(Object.keys(store).filter(key => typeof store[key] !== 'function').map(key => [key, toRef(store, key)])) },
    'vue-router': { useRoute: () => route },
    '@/api': { getApiErrorMessage },
    '@/stores/farm': { useFarmStore: () => farmStore },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/setting': { useSettingStore: () => settingStore },
    '@/stores/status': { useStatusStore: () => statusStore },
    '@/stores/toast': { useToastStore: () => toastStore },
    '@/utils/farm-batch': realFarmUtils,
    '@/utils/interaction-item-rules': realItemRules,
  })
  const { bindings: b, scope } = runSetup(component)
  t.after(() => scope.stop())
  return { b, farmStore, toastCalls, source, descriptor }
}

test('95：一键操作确认文案写全副作用、执行期间 loading/禁用防重、超时提示后台可能仍在执行并可刷新核对', async (t) => {
  const first = createDeferred()
  const { b, farmStore, toastCalls, descriptor } = createFarmPanel(t, async () => first.promise)
  b.handleOperate('upgrade')
  assert.match(b.confirmConfig.value.message, /解锁可解锁的土地并升级可升级的土地，消耗金币解锁与升级费用/)
  b.handleOperate('all')
  assert.match(b.confirmConfig.value.message, /收获、除草、补肥、种植/)
  assert.match(b.confirmConfig.value.message, /开启自动升级.*解锁与升级土地.*金币\/化肥/)

  b.handleOperate('upgrade')
  const running = b.executeOperate()
  assert.equal(b.operating.value, true)
  assert.equal(b.operatingType.value, 'upgrade')
  await b.executeOperate() // 重复触发直接忽略
  assert.equal(b.operating.value, true)
  first.resolve({ hadWork: true, actions: ['解锁2', '升级3'] })
  await running
  assert.equal(b.operating.value, false)
  assert.equal(b.confirmVisible.value, false)
  assert.equal(toastCalls.success[0].message, '已完成：解锁 2 块、升级 3 块')

  // hadWork=false 不谎报完成动作。
  b.farmStore.operate = async () => ({ hadWork: false, actions: [] })
  b.handleOperate('harvest')
  await b.executeOperate()
  assert.equal(toastCalls.info.at(-1).message, '本次没有需要处理的土地')

  // 超时失败不被静默吞掉，本地弹中文错误并给刷新核对入口。
  b.farmStore.operate = async () => {
    throw Object.assign(new Error('timeout of 180000ms exceeded'), { code: 'ECONNABORTED' })
  }
  b.handleOperate('upgrade')
  await b.executeOperate()
  assert.equal(toastCalls.error.at(-1).message.includes('服务器可能仍在后台执行，请勿立即重复点击'), true)
  assert.equal(b.operateFeedback.value.canRefresh, true)
  const fetchCallsBefore = farmStore.fetchLandsCalls
  await b.recheckLandsAfterOperate()
  assert.ok(farmStore.fetchLandsCalls > fetchCallsBefore)

  const tpl = compileTemplate({ source: descriptor.template.content, filename: 'FarmPanel.vue', id: 'ux-w3' })
  assert.deepEqual(tpl.errors, [])
  assert.match(descriptor.template.content, /!currentAccountRunning \|\| !loaded \|\| !!error/)
  assert.match(descriptor.template.content, /:loading="operating && operatingType === op\.type"/)
})

test('98：批量务农显示进度、支持取消剩余、统一汇总失败地块与原因并仅重试失败地块', async (t) => {
  const thirdGate = createDeferred()
  const calledIds = []
  let failSecond = true
  const operate = async (accountId, opType, landId) => {
    assert.equal(opType, 'clear')
    calledIds.push(landId)
    if (landId === 3 && failSecond)
      await thirdGate.promise
    if (landId === 2 && failSecond)
      throw new Error('土地#2 当前不能执行务农')
    return { hadWork: landId !== 4, actions: landId === 4 ? [] : ['单点务农'] }
  }
  const { b, toastCalls } = createFarmPanel(t, operate)
  b.selecting.value = true
  b.batchAction.value = 'farming'
  b.selectedIds.value = ['1', '2', '3', '4', '5']

  const run = b.farmSelected()
  await flush()
  // 先让 #1、#2 完成，循环停在 #3 等待时取消剩余。
  while (!b.batchProgress.value || b.batchProgress.value.landId !== 3)
    await new Promise(resolve => setTimeout(resolve, 5))
  assert.match(b.batchProgress.value.label, /正在务农 3\/5（地块 #3）/)
  assert.equal(b.batchProgressPercent.value, 40)
  b.cancelRemainingFarming()
  assert.equal(b.batchCancelRequested.value, true)
  thirdGate.resolve()
  await run

  assert.deepEqual(calledIds, [1, 2, 3], '取消后不再请求第 4、5 块')
  assert.equal(b.batchPending.value, false)
  assert.equal(b.batchProgress.value, null)
  assert.match(b.batchResultText.value, /完成 2 块/)
  assert.match(b.batchResultText.value, /失败 1 块（地块 #2）/)
  assert.match(b.batchResultText.value, /已取消 2 块/)
  assert.equal(toastCalls.error.length, 0, '单块失败不弹全局 error toast')
  assert.equal(toastCalls.warning.length, 1, '循环结束只弹一次汇总 toast')
  assert.deepEqual(b.batchFailedLandIds.value, [2])

  failSecond = false
  await b.retryFailedFarming()
  assert.deepEqual(calledIds, [1, 2, 3, 2], '重试只处理失败的 #2 地块')
  assert.deepEqual(b.batchFailedLandIds.value, [])
  assert.match(b.batchResultText.value, /完成 1 块，无需处理 0 块，失败 0 块/)
})

test('99：LandDetailModal 解锁/升级模式动态主按钮、先确认再执行、成功刷新详情列表、失败保留弹窗', async (t) => {
  const gate = createDeferred()
  const calls = []
  let fetchCount = 0
  const props = reactive({
    land: {
      id: 7,
      landInfo: {
        mode: 'unlock',
        serverAllowed: true,
        unknown: false,
        needLevel: 20,
        costs: [{ id: 1001, name: '金币', count: '500' }],
      },
    },
    player: { level: 25, gold: '10000' },
    connected: true,
  })
  const farmStore = {
    async operate(accountId, opType, landId) {
      calls.push({ accountId, opType, landId })
      return gate.promise
    },
    async fetchLands() {
      fetchCount++
      // 解锁后详情 mode 变为 upgrade，但成功提示仍须按本次点击的“解锁”语义。
      props.land.landInfo = { ...props.land.landInfo, mode: 'upgrade', serverAllowed: false }
      return true
    },
  }
  const accountStore = { currentAccountId: 'acc-1', currentAccount: { id: 'acc-1' } }
  const toastCalls = { success: [], error: [] }
  const toastStore = {
    success: message => toastCalls.success.push(message),
    error: message => toastCalls.error.push(message),
  }
  const LandDetailModal = loadSfcSetup('components/LandDetailModal.vue', {
    '@/api': { getApiErrorMessage },
    '@/stores/account': { useAccountStore: () => accountStore },
    '@/stores/farm': { useFarmStore: () => farmStore },
    '@/stores/toast': { useToastStore: () => toastStore },
  })
  const { bindings: b, scope } = runSetup(LandDetailModal.component, props)
  t.after(() => scope.stop())

  assert.equal(b.canUpgrade.value, true)
  assert.equal(b.actionButtonLabel.value, '解锁土地')
  assert.match(b.upgradeConditionSummary.value, /20/)
  assert.match(b.costSummary.value, /金币/)

  b.requestUpgradeLand()
  assert.equal(b.upgradeConfirmVisible.value, true)
  assert.equal(calls.length, 0, '必须先确认，点击主按钮不直接发请求')
  assert.match(b.upgradeConfirmMessage.value, /土地 #7/)
  assert.match(b.upgradeConfirmMessage.value, /金币/)

  const pending = b.handleUpgradeLand()
  assert.equal(b.upgrading.value, true)
  gate.resolve({ hadWork: true, actions: ['解锁#7'] })
  await pending
  assert.deepEqual(calls, [{ accountId: 'acc-1', opType: 'upgrade', landId: 7 }])
  assert.equal(toastCalls.success[0], '土地 #7 解锁成功')
  assert.ok(fetchCount >= 1, '成功后刷新土地列表与详情')
  assert.equal(b.upgradeConfirmVisible.value, false)

  // 失败保留确认框与详情弹窗，并展示具体中文原因。
  props.land.landInfo = { mode: 'upgrade', serverAllowed: true, unknown: false, needLevel: 25, costs: [] }
  await nextTick()
  assert.equal(b.actionButtonLabel.value, '升级土地')
  assert.equal(b.canUpgrade.value, true)
  b.requestUpgradeLand()
  farmStore.operate = async () => { throw new Error('升级土地金币不足') }
  await b.handleUpgradeLand()
  assert.equal(toastCalls.error.at(-1), '升级土地金币不足')
  assert.equal(b.upgradeConfirmVisible.value, true, '失败不关闭确认弹窗')
  assert.equal(b.upgradeError.value, '升级土地金币不足')
  assert.equal(b.upgrading.value, false)

  // 锁定/已满级土地不显示按钮条件。
  props.land.landInfo = { mode: 'max', serverAllowed: false }
  await nextTick()
  assert.equal(b.canUpgrade.value, false)
})

test('121 与全部农场卡片模板：徽标不输出 undefined/undefined 且 SFC 模板均可编译', (t) => {
  const dailyGifts = reactive({
    growth: {
      currentTask: { id: 1, desc: '已完成旧任务', progress: 10, totalProgress: 10, isCompleted: true },
      tasks: [
        { id: 1, desc: '已完成旧任务', progress: 10, totalProgress: 10, isCompleted: true },
        { id: 2, name: '除虫', progress: 2, totalProgress: 5 },
      ],
    },
  })
  const TaskPanel = loadSfcSetup('components/TaskPanel.vue', {
    'pinia': { storeToRefs: store => Object.fromEntries(Object.keys(store).map(key => [key, toRef(store, key)])) },
    '@/stores/status': { useStatusStore: () => reactive({ status: { connection: { connected: true } }, dailyGifts, realtimeConnected: true, dailyGiftsLoading: false, dailyGiftsError: '', loading: false, fetchDailyGifts: async () => {}, fetchStatus: async () => {} }) },
    '@/stores/account': { useAccountStore: () => reactive({ currentAccountId: 'a', currentAccount: { running: true }, status: { connection: { connected: true } } }) },
  })
  const { bindings: b, scope } = runSetup(TaskPanel.component)
  t.after(() => scope.stop())
  assert.equal(b.growthCurrentTask.value.id, 2, '优先取进行中未完成任务而非已完成首项')
  assert.equal(b.growthTaskBadgeText(b.growthCurrentTask.value), '除虫 2/5')
  const missing = b.growthTaskBadgeText({ name: '神秘任务' })
  assert.equal(missing, '神秘任务 暂无进度')
  assert.ok(!missing.includes('undefined'))
  assert.equal(b.growthTaskBadgeText(null), '暂无任务')

  for (const rel of ['components/FarmPanel.vue', 'components/FarmLandCard.vue', 'components/LandCard.vue', 'components/LandDetailModal.vue', 'components/TaskPanel.vue']) {
    const filename = path.join(WEB_DIR, 'src', rel)
    const source = fs.readFileSync(filename, 'utf8')
    const { descriptor } = parse(source, { filename })
    const tpl = compileTemplate({ source: descriptor.template.content, filename, id: 'ux-w3-compile' })
    assert.deepEqual(tpl.errors, [], `${rel} 模板编译失败`)
  }
})
