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
const { effectScope, nextTick, reactive } = vue

const WEB_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function readSrc(relative) {
  return fs.readFileSync(path.join(WEB_DIR, 'src', relative), 'utf8')
}

function loadSfcSetup(relativePath, imports = {}) {
  const filename = path.join(WEB_DIR, 'src', relativePath)
  const { descriptor } = parse(fs.readFileSync(filename, 'utf8'), { filename })
  const compiled = compileScript(descriptor, { id: 'ux-w2-travel', inlineTemplate: false })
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

const flush = async () => {
  await nextTick()
  await new Promise(resolve => setImmediate(resolve))
  await nextTick()
}

function food(overrides = {}) {
  return {
    id: 'f1',
    name: '宠物香肠',
    count: '5',
    image: '',
    rarity: 1,
    level: 1,
    rarityColor: '',
    placeMax: 9,
    travelMinutes: 120,
    tag: '',
    effects: '',
    desc: '',
    unlocked: true,
    owned: 5,
    unlockLevel: 1,
    unlockTitle: '',
    unlockValue: '',
    price: 100,
    currency: '金币',
    shop: { goodsId: 'g1', price: 100, currencyId: '1001', currency: '金币', cond: '', itemCount: 1, oneBuyCount: 99 },
    ...overrides,
  }
}

function dog(overrides = {}) {
  return {
    id: 'd1',
    name: '比熊犬',
    speed: 0,
    skills: [],
    skillList: [],
    speedBonus: 0,
    skillDesc: '',
    image: '',
    unlocked: true,
    state: 0,
    busy: false,
    resting: false,
    restEndTime: 0,
    restRemainingSec: 0,
    pendingClaim: false,
    fatigued: false,
    guarding: false,
    shop: null,
    ...overrides,
  }
}

function makeTripActivity(overrides = {}) {
  const nowSec = Math.floor(Date.now() / 1000)
  return {
    activityId: 'a1',
    groupId: 'g1',
    title: '川蜀纪行',
    serverTime: nowSec,
    beginTime: nowSec - 3600,
    endTime: nowSec + 36000,
    active: true,
    letters: [],
    collections: [],
    cardChip: null,
    cardQuota: { giveLeft: 3, askLeft: 1 },
    wallet: { gold: 100000, diamond: 100, goldBean: 10 },
    trip: {
      status: 2,
      dogId: 'd1',
      dogName: '比熊犬',
      beginTime: nowSec - 60,
      endTime: nowSec + 120,
      remainingSec: 120,
      travelMinutes: 120,
      inviteCode: 'abc',
      food: null,
      toy: null,
      remaining: [],
    },
    settlePending: false,
    level: 1,
    exp: 0,
    nextLevelExp: 100,
    levelSkills: [],
    guardDogId: '',
    dogs: [dog({ busy: true, state: 2 }), dog({ id: 'd2', name: '斑点狗' })],
    foods: [food()],
    toys: [],
    cities: [],
    collection: { total: 1, owned: 1, cards: [], rewards: [] },
    diaries: [],
    cardInbox: [],
    cardFresh: [],
    letterTemplates: [],
    invites: {
      sent: [],
      received: [],
      inviteCode: 'abc',
      companionCount: 0,
      companions: [],
      alreadyCompanion: false,
      inviteWindowSec: 3600,
      inviteDeadline: nowSec + 1800,
      inviteOpen: true,
    },
    ...overrides,
  }
}

function setupTrip(initialActivity, extraProps = {}) {
  const TripTab = loadSfcSetup('components/activity/gameplays/chuanshu/ChuanshuTripTab.vue', {
    './assets': { travelAsset: name => name },
  })
  const events = []
  const props = reactive({
    activity: initialActivity,
    pending: {},
    companion: null,
    section: 'main',
    ...extraProps,
  })
  const originalSetInterval = globalThis.setInterval
  const originalClearInterval = globalThis.clearInterval
  globalThis.setInterval = () => ({ unref() {} })
  globalThis.clearInterval = () => {}
  const scope = effectScope()
  let bindings
  try {
    scope.run(() => {
      bindings = TripTab.setup(props, {
        expose() {},
        emit: (event, payload) => events.push({ event, payload }),
        attrs: {},
        slots: {},
      })
    })
  }
  finally {
    globalThis.setInterval = originalSetInterval
    globalThis.clearInterval = originalClearInterval
  }
  return { bindings, props, events, scope }
}

test('61: PetTravelPanel place 仅成功清空 companion；藏品 operate 检查 ok 并双端报错', () => {
  const panel = readSrc('components/pet/PetTravelPanel.vue')
  assert.match(panel, /const result = await travelStore\.place\(accountId\(\), input\)/)
  assert.match(panel, /if \(result\) \{[\s\S]*companion\.value = null/)
  assert.match(panel, /actionError\.value = travelStore\.error/)
  assert.match(panel, /await collectionsStore\.operate\(id, 'upgrade'/)
  assert.match(panel, /await collectionsStore\.operate\(id, 'display'/)
  assert.match(panel, /if \(!result \|\| result\.ok !== true\)/)
  assert.match(panel, /toastStore\.error\(message\)/)
})

test('62/64: travel store mutate 重读失败不弹成功 toast，loadPass 失败写 error', () => {
  const store = readSrc('stores/travel.ts')
  const mutateBlock = store.slice(store.indexOf('async function mutate'), store.indexOf('function place('))
  assert.match(mutateBlock, /reloaded = \(await reload\(\)\) !== false/)
  assert.match(mutateBlock, /toast\.warning\('操作已提交，但最新状态刷新失败，请手动刷新核对'\)/)
  assert.match(mutateBlock, /return false/)
  // 成功提示集中在 mutate 重读成功之后，写请求内部不再提前 toast.success
  const actionBodies = store.slice(store.indexOf('function place('))
  assert.doesNotMatch(actionBodies, /^\s*toast\.success\(/m)
  const loadPassBlock = store.slice(store.indexOf('async function loadPass'), store.indexOf('type SuccessNotice'))
  assert.match(loadPassBlock, /passLoading\.value = true\s+error\.value = ''/)
  assert.match(loadPassBlock, /error\.value = failMessage\(loadError\)/)

  const page = readSrc('views/activity-center/ChuanShuActivityPage.vue')
  assert.match(page, /v-else-if="!pass"/)
  assert.match(page, /error \|\| '暂未获取到战令数据'/)
  assert.match(page, /v-else-if="pass"/)
  assert.doesNotMatch(page, /v-else-if="error && !pass"/)
})

test('63: 战令页四个导航入口与 travelTab 深链双向同步', () => {
  const page = readSrc('views/activity-center/ChuanShuActivityPage.vue')
  for (const label of ['战令', '宠物旅行', '同游地图', '明信片纪念'])
    assert.ok(page.includes(label), `缺少导航入口 ${label}`)
  assert.ok(page.includes('宠物旅行已升级为长期玩法，位于「个人 → 宠物 → 旅行」，战令仍保留在本页。'))
  assert.match(page, /query: \{ tab: 'pet', sub: 'travel', travelTab: item\.travelTab \}/)

  const panel = readSrc('components/pet/PetTravelPanel.vue')
  assert.match(panel, /watch\(\(\) => route\.query\.travelTab,/)
  assert.match(panel, /router\.replace\(\{ query: \{ \.\.\.route\.query, travelTab: tab \} \}\)/)
  assert.ok(panel.includes("'trip'"), 'TABS 应包含 trip')
  assert.ok(panel.includes("'map'"), 'TABS 应包含 map')
  assert.ok(panel.includes("'memory'"), 'TABS 应包含 memory')
})

test('65: 战令单栏真实展示 tier.rewards，去掉重复免费/进阶两栏', () => {
  const pass = readSrc('components/activity/gameplays/chuanshu/ChuanshuPassTab.vue')
  assert.doesNotMatch(pass, /lane--free|lane--paid/)
  assert.ok(pass.includes('进阶解锁需在游戏内的川蜀纪行活动中完成（本面板不提供进阶购买入口）'))
  assert.match(pass, /v-for="\(item, index\) in tier\.rewards"/)
  assert.match(pass, /pass\.costs\.map/)
})

test('77/78: 出发校验、买食物回调与同游邀请按钮源码契约', () => {
  const trip = readSrc('components/activity/gameplays/chuanshu/ChuanshuTripTab.vue')
  assert.match(trip, /你选择的【\$\{selectedFood\.value\?\.name \|\| '已选食物'\}】库存不足，请重新选择或购买/)
  assert.match(trip, /ok = await props\.onBuyFood\(payload\)/)
  assert.match(trip, /if \(ok\) \{\s+buyTargetId\.value = ''\s+buyCount\.value = 1/)
  assert.doesNotMatch(trip, /emit\('join',[^\n]*emit\('accept'/)
  assert.ok(trip.includes('接受邀请'))
  assert.ok(trip.includes('邀请已过期'))
  assert.ok(trip.includes('结伴出发须在邀请窗口内'))
})

test('76: 旅行倒计时跨零自动 emit refresh，归家后停止同步提示', async (t) => {
  const activity = makeTripActivity()
  const { bindings: b, props, events, scope } = setupTrip(activity)
  t.after(() => scope.stop())

  assert.equal(b.running.value, true)
  assert.ok(b.remaining.value > 0)
  assert.equal(b.foodId.value, 'f1')
  // d1 旅行中不能预选为待出发狗，兜底只挑 !dogBlocked 的 d2
  assert.equal(b.dogId.value, 'd2')

  // 模拟时间推进到倒计时结束
  b.nowTick.value = b.baseAt.value + (activity.trip.remainingSec + 2) * 1000
  await flush()
  assert.equal(b.remaining.value, 0)
  assert.equal(events.filter(e => e.event === 'refresh').length, 1, '跨零应触发一次 refresh')
  assert.equal(b.syncingReturn.value, true)
  assert.equal(b.heroSubtitle.value, '即将归家，正在同步状态…')

  // 父级快照更新：宠物已不再 busy，同步提示撤下
  props.activity = {
    ...activity,
    trip: { ...activity.trip, status: 0, remainingSec: 0 },
    dogs: [dog({ id: 'd1', busy: false, state: 1 }), dog({ id: 'd2', name: '斑点狗' })],
    settlePending: true,
  }
  await flush()
  assert.equal(b.running.value, false)
  assert.equal(b.syncingReturn.value, false)
})

test('77: 已选食物缺货不换食物、已选狗受阻给原因，购买失败保留弹窗与份数', async (t) => {
  let buyCalls = 0
  let nextBuyResult = false
  const { bindings: b, props, scope } = setupTrip(makeTripActivity({
    dogs: [dog({ id: 'd2', name: '斑点狗' })],
    trip: { ...makeTripActivity().trip, dogId: 'd2' },
  }), {
    onBuyFood: async () => {
      buyCalls += 1
      return nextBuyResult
    },
  })
  t.after(() => scope.stop())

  // 已选 d2 后变为休息中：保留 dogId 且给出受阻原因
  props.activity = {
    ...props.activity,
    dogs: [dog({ id: 'd2', name: '斑点狗', restEndTime: Math.floor(Date.now() / 1000) + 600, restRemainingSec: 600 })],
  }
  await flush()
  assert.equal(b.dogId.value, 'd2')
  assert.equal(b.selectedDogBlock.value.value, true)
  assert.ok(b.placeBlockReason.value.includes('斑点狗'))

  // 已选 f1 库存变 0：不换其它食物，给出醒目提示
  props.activity = {
    ...props.activity,
    foods: [food({ id: 'f1', name: '宠物香肠', owned: 0 }), food({ id: 'f2', name: '牛肉干', owned: 9 })],
  }
  await flush()
  assert.equal(b.foodId.value, 'f1')
  assert.equal(b.foodWarning.value, '你选择的【宠物香肠】库存不足，请重新选择或购买')
  assert.equal(b.foodUsableNow.value, false)

  // 购买弹窗：失败不关弹窗、不重置份数
  b.openBuy(props.activity.foods[1])
  b.buyCount.value = 4
  const failed = await b.confirmBuy()
  assert.equal(failed, undefined)
  await flush()
  assert.equal(buyCalls, 1)
  assert.equal(b.buyTargetId.value, 'f2')
  assert.equal(b.buyCount.value, 4)

  nextBuyResult = true
  await b.confirmBuy()
  await flush()
  assert.equal(buyCalls, 2)
  assert.equal(b.buyTargetId.value, '')
  assert.equal(b.buyCount.value, 1)
})

test('79/80/81: 明信片持卡 key/收件箱独立/藏品 computed 契约', () => {
  const memory = readSrc('components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue')
  assert.match(memory, /`cardHolders:\$\{cardId\}`/)
  assert.ok(memory.includes('明信片收件箱（{{ inbox.length }} 条）'))
  assert.ok(memory.includes('需至少持有 2 张才可赠送（当前'))
  assert.match(memory, /inboxOwnedCount\(row\.cardId\) < 2/)
  assert.ok(memory.includes('将自己的 1 张【'))
  assert.match(memory, /const pickedCollectionId = ref\(''\)/)
  assert.match(memory, /const pickedCollection = computed/)
  assert.doesNotMatch(memory, /pickedCollection\.value = /)
  // 卡片详情弹窗内不再混入全量 inbox：全量列表只在 inbox-panel 区块
  const detailStart = memory.indexOf('<!-- 明信片详情')
  const detailEnd = memory.indexOf('v-else-if="pickedCollection"')
  assert.doesNotMatch(memory.slice(detailStart, detailEnd), /v-for="row in inbox"/)
  assert.ok(memory.includes('正在查询好友持卡…'))
  assert.ok(memory.includes('重新查询持卡'))
})
