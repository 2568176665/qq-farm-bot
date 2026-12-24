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
const { computed, effectScope, nextTick, ref } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readSrc(relative) {
  return fs.readFileSync(path.join(WEB_DIR, 'src', relative), 'utf8')
}

const NAIVE_EXPORTS = {
  'naive-ui/es/button': 'NButton',
  'naive-ui/es/card': 'NCard',
  'naive-ui/es/modal': 'NModal',
  'naive-ui/es/select': 'NSelect',
  'naive-ui/es/input-number': 'NInputNumber',
}

const testVue = { ...vue, onMounted: () => {}, onBeforeUnmount: () => {} }

function loadSfcSetup(relativePath, imports) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const compiled = compileScript(descriptor, { id: 'ux-w2-pet-col', inlineTemplate: false })
  const { outputText } = ts.transpileModule(compiled.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', outputText)((id) => {
    if (Object.hasOwn(imports, id))
      return imports[id]
    if (id === 'vue')
      return testVue
    if (NAIVE_EXPORTS[id]) {
      const key = NAIVE_EXPORTS[id]
      return { [key]: {} }
    }
    if (id.endsWith('.vue'))
      return { __esModule: true, default: {} }
    if (id === '@/directives/lazy-src')
      return { vLazySrc: {} }
    throw new Error(`未 mock 的依赖: ${id}`)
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

function deferred() {
  let resolve
  const promise = new Promise((r) => { resolve = r })
  return { promise, resolve }
}

function makeCollectionItem(overrides = {}) {
  return {
    id: 11,
    name: '蓝晶花瓶',
    description: '',
    image: '',
    starLevel: 1,
    maxStarLevel: 5,
    ownCount: '2',
    activated: true,
    isNew: false,
    score: 10,
    displayed: false,
    wished: false,
    requirements: [],
    nextStarCosts: [
      { itemId: 1001, name: '金币', count: '500', image: '', available: '1000', owned: '1200' },
      { itemId: 9001, name: '蓝晶碎片', count: '3', image: '', available: '3', owned: '5' },
    ],
    unlocked: true,
    canUpgrade: true,
    ...overrides,
  }
}

function setupCollectionsPanel(storeOverrides = {}) {
  const item = storeOverrides.item || makeCollectionItem()
  const data = ref({
    category: 1,
    score: 10,
    claimedScore: 0,
    activatedCount: 1,
    totalCount: 1,
    nextRewardScore: 100,
    currentBuffs: [],
    milestones: [],
    series: [{ id: 1, name: '系列', rarity: 1, rarityName: '普通', description: '', requirements: [], mutationRules: [], items: [item], activatedCount: 1, totalCount: 1 }],
    display: null,
    pedestals: [],
    updatedAt: 1,
  })
  const store = {
    data,
    loading: ref(false),
    error: ref(''),
    pending: ref(''),
    reset() {},
    fetch: async () => {},
    operate: async () => ({ ok: true, data: {} }),
    ...storeOverrides,
  }
  const account = { currentAccountId: ref('acc-1') }
  const status = { currentAccountConnected: ref(true) }
  const toastCalls = { success: [], error: [] }
  const toast = { success: msg => toastCalls.success.push(msg), error: msg => toastCalls.error.push(msg) }
  const component = loadSfcSetup('components/CollectionsPanel.vue', {
    pinia: { storeToRefs: s => s },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/status': { useStatusStore: () => status },
    '@/stores/collections': { useCollectionsStore: () => store },
    '@/stores/toast': { useToastStore: () => toast },
  })
  const { bindings, scope } = runSetup(component)
  return { bindings, scope, store, item, toastCalls }
}

test('23 藏品升星失败保留确认弹窗与上下文、内联报错并防重复提交，重试成功才关窗', async (t) => {
  const first = deferred()
  let callCount = 0
  let shouldFail = true
  const { bindings, scope, item } = setupCollectionsPanel({
    operate: async () => {
      callCount++
      if (shouldFail) {
        await first.promise
        return { ok: false, error: '金币余额不足' }
      }
      return { ok: true, data: {} }
    },
  })
  t.after(() => scope.stop())

  bindings.openUpgrade(item)
  assert.equal(bindings.upgradeConfirmation.value?.id, item.id)
  const run1 = bindings.upgrade()
  const run2 = bindings.upgrade()
  assert.equal(callCount, 1, '升星请求中重复点击不应重复提交')
  first.resolve()
  await Promise.all([run1, run2])

  assert.equal(bindings.upgradeConfirmation.value?.id, item.id, '失败时确认弹窗不能关闭')
  assert.match(bindings.upgradeError.value, /金币余额不足/)
  assert.equal(bindings.upgrading.value, false)
  assert.equal(bindings.selected.value, null)

  shouldFail = false
  await bindings.upgrade()
  assert.equal(callCount, 2, '重试应再次提交')
  assert.equal(bindings.upgradeConfirmation.value, null, '成功后关闭确认弹窗')
  assert.equal(bindings.upgradeError.value, '')

  const source = readSrc('components/CollectionsPanel.vue')
  assert.match(source, /:loading="upgrading \|\| pending === 'upgrade'"/)
  assert.match(source, /role="alert"/)
})

test('23 藏品展示失败常驻内联显示错误并在重试成功后清除', async (t) => {
  let fail = true
  const { bindings, scope, item } = setupCollectionsPanel({
    operate: async () => fail ? { ok: false, error: '展台已被其它藏品占用' } : { ok: true, data: {} },
  })
  t.after(() => scope.stop())
  bindings.selectItem(item)
  await bindings.toggleDisplay()
  assert.match(bindings.actionError.value, /展台已被其它藏品占用/)
  assert.equal(bindings.selected.value?.id, item.id)
  fail = false
  await bindings.toggleDisplay()
  assert.equal(bindings.actionError.value, '')
})

test('29 材料可用余额/读取中展示与 BigInt 缺口计算、canUpgrade 禁用原因', (t) => {
  const hugeRequired = '900719925474099312345'
  const hugeAvailable = '900719925474099312300'
  const item = makeCollectionItem({
    canUpgrade: false,
    nextStarCosts: [
      { itemId: 1, name: '星尘', count: hugeRequired, image: '', available: hugeAvailable, owned: '999999999999999999999' },
      { itemId: 2, name: '金币', count: '100', image: '', available: undefined, owned: '80' },
      { itemId: 3, name: '未知材料', count: '10', image: '' },
    ],
  })
  const { bindings, scope } = setupCollectionsPanel({ item })
  t.after(() => scope.stop())

  const [bigCost, fallbackCost, unknownCost] = item.nextStarCosts
  assert.equal(bindings.costShortage(bigCost), '45', '超大整数用 BigInt 精确计算缺口 45')
  assert.match(bindings.upgradeBlockReason(item), /星尘/)
  assert.match(bindings.upgradeBlockReason(item), /缺 45/)

  assert.equal(bindings.costShortage(fallbackCost), null, 'available 未读到时回退 owned 显示，不当作 0 误报缺口')
  assert.match(bindings.costAvailableLabel(fallbackCost), /可用 80/)
  assert.equal(bindings.costShortage(unknownCost), null)
  assert.equal(bindings.costAvailableLabel(unknownCost), '可用：读取中')

  const selfOnlyItem = makeCollectionItem({ canUpgrade: false, unlocked: true, nextStarCosts: [] })
  assert.equal(bindings.upgradeBlockReason(selfOnlyItem), '藏品副本不足')
  const unlockedFailItem = makeCollectionItem({ canUpgrade: false, unlocked: false, requirements: ['评分达到 500'], nextStarCosts: [] })
  assert.match(bindings.upgradeBlockReason(unlockedFailItem), /评分达到 500/)

  const source = readSrc('components/CollectionsPanel.vue')
  assert.match(source, /:disabled="!!pending \|\| loading \|\| !selected\.canUpgrade"/)
  assert.match(source, /需求 \{\{ formatAmount\(cost\.count\) \}\}/)
  assert.match(source, /\{\{ costAvailableLabel\(cost\) \}\}/)
  assert.match(source, /class="collection-upgrade-reason"/)
  assert.doesNotMatch(source, /Number\(cost\.count\)\.toLocaleString/)

  const storeSource = readSrc('stores/collections.ts')
  assert.match(storeSource, /owned\?: string/)
  assert.match(storeSource, /available\?: string/)
  assert.match(storeSource, /data\.value = response\.data\.data/, 'store 直接写入快照 DTO，不丢 owned/available')
})

function makeDog(overrides = {}) {
  return {
    id: 1,
    name: '中华田园犬',
    image: '',
    rarity: 1,
    rarityLabel: '普通',
    skills: [],
    skillDescription: '',
    obtainCondition: '',
    price: 0,
    level: 1,
    status: 1,
    owned: true,
    activatable: false,
    active: true,
    ...overrides,
  }
}

function setupPetPanel(overrides = {}) {
  const activeDog = makeDog()
  const snapshot = ref({
    dogs: [activeDog, makeDog({ id: 9, name: '边牧', owned: false, activatable: true, active: false })],
    foods: [
      { id: 101, name: '普通狗粮', image: '', duration: 3600, count: 10 },
      { id: 102, name: '高级狗粮', image: '', duration: 7200, count: 5 },
    ],
    protectDuration: 3600,
    maxProtectDuration: 30 * 86400,
    remainingDuration: 3600,
    pendingGiftCount: 0,
    activeDogId: 1,
    activeControlSupported: true,
    guardianRecordsSupported: true,
    skillCatalog: { source: 'client-static', requestVerified: true, requestMethod: null, skillsByPetId: {} },
  })
  const petStore = {
    snapshot,
    dogs: computed(() => snapshot.value?.dogs || []),
    foods: computed(() => snapshot.value?.foods || []),
    activeDog: computed(() => (snapshot.value?.dogs || []).find(d => d.active) || null),
    loading: ref(false),
    usingFood: ref(false),
    operatingDogId: ref(0),
    protectLogs: ref([]),
    protectLogsTotal: ref(0),
    protectLogsLoading: ref(false),
    claimingGifts: ref(false),
    giftError: ref(''),
    error: ref(''),
    fetchPetInfo: async () => true,
    useDogFood: async () => ({ ok: true }),
    activateDog: async () => ({}),
    deployDog: async () => ({}),
    withdrawDog: async () => ({}),
    fetchProtectLogs: async () => true,
    claimDogSkillGifts: async () => null,
    clear() {},
    ...overrides.petStore,
  }
  const account = { currentAccountId: ref('acc-1'), currentAccount: ref({ running: true }) }
  const bag = { fetchBag: async () => {} }
  const commerce = {
    petShop: ref(null),
    purchasingGoodsId: ref(0),
    error: ref(''),
    buyShopGoods: async () => true,
    fetchPetShop: async () => true,
  }
  const status = { status: ref({ connection: { connected: true } }), loading: ref(false), realtimeConnected: ref(true), fetchStatus: async () => {} }
  const toasts = []
  const toast = { success: m => toasts.push(['success', m]), error: m => toasts.push(['error', m]), warning: m => toasts.push(['warning', m]) }
  const component = loadSfcSetup('components/PetPanel.vue', {
    vue: testVue,
    'pinia': { storeToRefs: s => s },
    '@vueuse/core': { useStorage: (_key, initial) => ref(initial) },
    '@/stores/account': { useAccountStore: () => account },
    '@/stores/bag': { useBagStore: () => bag },
    '@/stores/commerce': { useCommerceStore: () => commerce },
    '@/stores/pet': { usePetStore: () => petStore },
    '@/stores/status': { useStatusStore: () => status },
    '@/stores/toast': { useToastStore: () => toast },
  })
  const { bindings, scope } = runSetup(component)
  return { bindings, scope, petStore, snapshot, toasts }
}

test('60 宠物喂食仅当前行按钮 loading，其它行只禁用且不能并发触发', async (t) => {
  const pending = deferred()
  const usedIds = []
  const { bindings, scope, petStore } = setupPetPanel({
    petStore: {
      useDogFood: async (_accountId, foodId) => {
        usedIds.push(foodId)
        petStore.usingFood.value = true
        try {
          await pending.promise
          return { ok: true }
        }
        finally {
          petStore.usingFood.value = false
        }
      },
    },
  })
  t.after(() => scope.stop())
  const foods = bindings.foods.value
  const firstRun = bindings.handleUseFood(foods[0])
  assert.equal(bindings.usingFoodId.value, 101)
  assert.equal(bindings.canUseFood(foods[1]), false, '喂食期间其它行不能并发提交')
  await bindings.handleUseFood(foods[1])
  assert.deepEqual(usedIds, [101], '只调用被点击那一行的喂食')
  pending.resolve()
  await firstRun
  assert.equal(bindings.usingFoodId.value, null, '结束后清除当前行 loading 标记')
  assert.equal(bindings.canUseFood(foods[1]), true)

  const source = readSrc('components/PetPanel.vue')
  assert.match(source, /:loading="usingFoodId === food\.id"/)
  assert.doesNotMatch(source, /:loading="usingFood"/)
})

test('60 手动刷新失败时保留 snapshot 并显示内联警告横幅，重试成功后清除', async (t) => {
  let fail = true
  const { bindings, scope, snapshot } = setupPetPanel({
    petStore: {
      fetchPetInfo: async () => {
        if (fail)
          throw new Error('网络连接失败')
        return true
      },
    },
  })
  t.after(() => scope.stop())
  const before = snapshot.value
  await bindings.refreshPetInfo()
  assert.match(bindings.refreshError.value, /网络连接失败/)
  assert.equal(snapshot.value, before, '刷新失败时保留原快照')

  fail = false
  await bindings.refreshPetInfo()
  assert.equal(bindings.refreshError.value, '')

  const source = readSrc('components/PetPanel.vue')
  assert.match(source, /v-if="refreshError"/)
  assert.match(source, /宠物数据刷新失败，当前展示的是上次数据/)
  assert.match(source, /重试/)
})

test('60 可激活未拥有宠物先弹确认框说明消耗 1 张宠物卡，确认后才 activateDog', async (t) => {
  const calls = []
  const { bindings, scope, petStore } = setupPetPanel({
    petStore: {
      activateDog: async (accountId, dogId) => {
        calls.push([accountId, dogId])
        petStore.operatingDogId.value = dogId
        await nextTick()
        petStore.operatingDogId.value = 0
        return { ok: true }
      },
    },
  })
  t.after(() => scope.stop())
  const pet = bindings.dogs.value.find(d => d.id === 9)
  await bindings.handlePetOperation(pet)
  assert.deepEqual(calls, [], '未确认前不得调用 activateDog')
  assert.equal(bindings.activateTarget.value?.id, pet.id)

  await bindings.confirmActivate()
  assert.deepEqual(calls, [['acc-1', 9]])
  assert.equal(bindings.activateTarget.value, null)

  const source = readSrc('components/PetPanel.vue')
  assert.match(source, /将消耗背包中的 1 张【\$\{activateTarget\.name\}】宠物卡来激活该宠物，是否继续？/)
  assert.match(source, /消耗背包 1 张宠物卡激活/)
})
