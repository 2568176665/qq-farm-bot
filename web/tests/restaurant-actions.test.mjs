import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'
import * as vue from 'vue'
import { parse } from 'vue/compiler-sfc'

function load(file, mocks = {}, expose = '', props = {}) {
  const source = readFileSync(new URL('../src/' + file, import.meta.url), 'utf8')
  const script = file.endsWith('.vue') ? parse(source).descriptor.scriptSetup.content : source
  const { outputText } = ts.transpileModule(script + expose, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const exports = {}
  new Function('require', 'exports', 'defineProps', outputText)(id => id === 'vue' ? { ...vue, onMounted() {} } : mocks[id] || {}, exports, () => props)
  return exports
}

const shared = load('components/restaurant/restaurant-shared.ts')
function setup(api) {
  const { useRestaurantStore } = load('stores/restaurant.ts', {
    'pinia': { defineStore: (_, setup) => () => vue.reactive(setup()) },
    '@/api': { default: api, getApiErrorMessage: (_, fallback) => fallback },
  })
  const store = useRestaurantStore()
  store.setAccount('1')
  return store
}
const ok = data => ({ data: { ok: true, data } })

test('只结算已到期且有有效编号的订单', () => {
  for (const [orderId, endMs, expected] of [[1, 1001, false], [1, 0, false], [0, 999, false], [1, 1000, true]])
    assert.equal(shared.isOrderDue({ orderId, endMs }, 1000), expected)
})

test('刷新从概览更新菜谱进度，不重复拉取菜谱', async () => {
  const urls = []
  const store = setup({ get: async (url) => {
    urls.push(url)
    return ok({ available: true, recipes: [{ recipeId: 1, status: 2 }] })
  } })
  store.dishCatalog = { dishes: [{ recipeId: 1, status: 1, name: '醋熘白菜' }] }
  await store.refreshAll()
  assert.deepEqual(urls, ['/api/restaurant/overview', '/api/restaurant/activity'])
  assert.equal(store.dishCatalog.dishes[0].status, 2)
})

test('未加载活动的页面手动操作只刷新概览，写请求超时覆盖互斥锁等待', async () => {
  const gets = [], posts = []
  const store = setup({
    get: async (url) => { gets.push(url); return ok({ available: true }) },
    post: async (url, body, config) => { posts.push([url, config]); return ok({ visited: true }) },
  })
  await store.runAction('visit', '/api/restaurant/visit-friend', { hostGid: '10001' })
  assert.deepEqual(gets, ['/api/restaurant/overview'])
  assert.equal(posts[0][1].timeout, 45000)
  await store.fetchActivity('1')
  gets.length = 0
  await store.runAction('clean', '/api/restaurant/trash/clean', {})
  assert.deepEqual(gets, ['/api/restaurant/overview', '/api/restaurant/activity'])
  gets.length = 0
  await store.refreshAll('1', false)
  assert.deepEqual(gets, ['/api/restaurant/overview'])
})

test('切换账号后旧操作不会覆盖新账号或发起旧账号刷新', async () => {
  let finish
  let requests = 0
  const store = setup({
    post: () => new Promise(resolve => { finish = resolve }),
    get: () => { requests++; return ok({}) },
  })
  const action = store.runAction('cycle', '/api/restaurant/cycle')
  store.setAccount('2')
  finish(ok({ createdOrders: 4 }))
  assert.equal(await action, null)
  assert.equal(store.accountId, '2')
  assert.equal(requests, 0)
})

test('并发刷新只保留最新结果', async () => {
  const replies = []
  const store = setup({ get: () => new Promise(resolve => replies.push(resolve)) })
  const first = store.fetchOverview()
  const second = store.fetchOverview()
  replies[1](ok({ idleTableCount: 2 }))
  await second
  replies[0](ok({ idleTableCount: 6 }))
  await first
  assert.equal(store.overview.idleTableCount, 2)
})

function panel(name, expose, result) {
  const calls = []
  const messages = []
  const store = vue.reactive({ overview: { items: [] }, runAction: async (...args) => {
    calls.push(args)
    return result || { usedCount: 0, replacedCount: 0, reason: '暂无可研发菜品' }
  } })
  const toast = { warning: msg => messages.push(msg), info: msg => messages.push(msg), success: msg => messages.push('成功' + msg) }
  const actions = load('components/restaurant/Restaurant' + name + 'Panel.vue', {
    '@/stores/restaurant': { useRestaurantStore: () => store },
    '@/stores/toast': { useToastStore: () => toast },
    './restaurant-shared': { ...shared, useRestaurantNow: () => vue.ref(1000), useRestaurantCycleOptions: () => vue.ref({}) },
  }, '\nexport { ' + expose + ' }')
  return { calls, messages, store, ...actions }
}

test('没有小份外卖时不发请求，库存过期返回零份时不提示成功', async () => {
  const p = panel('Bag', 'useTakeout')
  await p.useTakeout()
  assert.equal(p.calls.length, 0)
  p.store.overview.items = [{ id: 80041, count: 1 }]
  await p.useTakeout()
  assert.equal(p.calls.length, 1)
  assert.deepEqual(p.messages, ['没有可用的小份外卖'])
})

test('满仓和空槽不补货，部分库存只补缺口，零换菜有反馈', async () => {
  const p = panel('Slots', 'restockSlot, autoReplace')
  const slot = { recipeId: 1, slotId: 1, maxStock: 30, stock: 30 }
  await p.restockSlot(slot)
  await p.restockSlot({ ...slot, recipeId: 0, stock: 0 })
  assert.equal(p.calls.length, 0)
  await p.restockSlot({ ...slot, stock: 19 })
  assert.equal(p.calls[0][2].count, 11)
  await p.autoReplace()
  assert.equal(p.messages.at(-1), '本次未更换菜品')
})

test('补货提示展示实际份数与扣费，库存未增长时不误报成功', async () => {
  const res = { slots: [{ slotId: 4, stock: 1371 }, { slotId: 1, stock: 500 }], cost: { id: 1034, count: 14596 } }
  const p = panel('Slots', 'restockSlot, restockAll', res)
  await p.restockSlot({ slotId: 4, recipeId: 1900001, stock: 432, maxStock: 1375 })
  assert.equal(p.messages[0], '成功槽位 4 已补货：补货 939 份，消耗 14,596 餐厅金币')
  p.store.overview.slots = [{ slotId: 1, stock: 400 }, { slotId: 4, stock: 500 }]
  await p.restockAll()
  assert.equal(p.messages[1], '成功一键补货完成：补货 971 份，消耗 14,596 餐厅金币')

  const unchanged = panel('Slots', 'restockSlot', { slots: [{ slotId: 4, stock: 432 }], cost: null })
  await unchanged.restockSlot({ slotId: 4, recipeId: 1900001, stock: 432, maxStock: 1375 })
  assert.deepEqual(unchanged.messages, ['槽位 4 未确认库存增长，请刷新核对'])
  const noop = panel('Slots', 'restockAll', { slots: [], cost: null })
  await noop.restockAll()
  assert.deepEqual(noop.messages, ['本次未补货（库存充足或无需补货）'])
})

test('两个研发入口都显示未发起原因', async () => {
  for (const name of ['RecipeProgress', 'DishCatalog']) {
    const p = panel(name, 'researchStep')
    await p.researchStep()
    assert.deepEqual(p.messages, ['暂无可研发菜品'])
  }
})

test('只向结算接口提交到期订单，部分失败明确提示', async () => {
  const p = panel('Tables', 'settleAllDue', { settledCount: 1, errors: ['订单 2 失败'] })
  p.store.overview.activeOrders = [{ orderId: 1, endMs: 800 }, { orderId: 2, endMs: 999 }, { orderId: 3, endMs: 1001 }]
  await p.settleAllDue()
  assert.deepEqual(p.calls[0][2], { orderIds: [1, 2] })
  assert.match(p.messages[0], /订单 2 失败/)
})

test('接单没有返回订单、结算没有收益时不会误报成功', async () => {
  const p = panel('Tables', 'createOrder, settleOrder', { settledCount: 0 })
  await p.createOrder({ instanceId: 99 })
  await p.settleOrder({ orderId: 10, endMs: 900 })
  assert.deepEqual(p.messages, ['未返回新订单，请核对餐桌状态', '本次没有订单结算'])
})

test('活动领奖回包为空时提醒核对，收到奖励时显示真实档位', async () => {
  const p = panel('Activity', 'claimOpenTask, claimBoomTiers', {})
  await p.claimOpenTask()
  await p.claimBoomTiers()
  assert.equal(p.messages.filter(msg => msg.includes('未收到')).length, 2)
  const awarded = panel('Activity', 'claimBoomTiers', { claimedTierIds: [4] })
  await awarded.claimBoomTiers()
  assert.match(awarded.messages[0], /免费档位 4/)
})

test('一次手动经营未完成前不重复提交', async () => {
  let count = 0
  const store = setup({
    post: async () => { count++; return ok({ createdOrders: 1 }) },
    get: async () => ok({ available: true }),
  })
  const run = () => store.runAction('cycle', '/api/restaurant/cycle')
  await Promise.all([run(), run()])
  assert.equal(count, 1)
  assert.equal(store.actionLoading, '')
})

test('餐厅商城切换货架忽略旧回包，变价后取消待确认购买', async () => {
  let resolveFirst
  let price = 12
  const store = vue.reactive({ accountId: 'a', overview: { available: true } })
  const panel = load('components/restaurant/RestaurantRewardsPanel.vue', {
    '@/stores/restaurant': { useRestaurantStore: () => store },
    '@/stores/toast': { useToastStore: () => ({}) },
    '@/api': { default: { get: async (path, options) => {
      assert.equal(path, '/api/restaurant/mall')
      assert.equal(options.headers['x-account-id'], 'a')
      if (options.params.slot === 8)
        return new Promise(resolve => { resolveFirst = resolve })
      return ok([{ goodsId: 9, price }])
    } } },
  }, 'export { slot, rows, pending }', { kind: 'mall' })
  panel.slot.value = 9
  await vue.nextTick()
  resolveFirst(ok([{ goodsId: 8 }]))
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(panel.rows.value[0].goodsId, 9)
  panel.pending.value = panel.rows.value[0]
  price++
  store.overview = { available: true }
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(panel.pending.value, null)
})

test('切换好友丢弃迟到的课程，派遣只提交当前好友选中的课程', async () => {
  let resolveFirst
  const calls = []
  const store = vue.reactive({
    accountId: '1', overview: { dishCatalog: [{ recipeId: 1902001, name: '糖醋里脊' }] },
    runAction: async (...args) => { calls.push(args); return { dispatchId: 1 } },
  })
  const panel = load('components/restaurant/RestaurantFriendsPanel.vue', {
    '@/stores/restaurant': { useRestaurantStore: () => store },
    '@/stores/friend': { useFriendStore: () => ({ friends: [{ gid: 88 }] }) },
    '@/stores/toast': { useToastStore: () => ({ success() {}, error: assert.fail }) },
    './restaurant-shared': shared,
    '@/api': { default: { get: async (path, options) => {
      if (path === '/api/restaurant/tasks')
        return ok([{ unlocked: true, desc: '在好友 99 的餐厅偷师糖醋里脊' }])
      assert.equal(path, '/api/restaurant/study/courses')
      if (options.params.gid === '88')
        return new Promise(resolve => { resolveFirst = resolve })
      return ok({ courses: [{ courseId: 1 }, { courseId: 1902001 }] })
    } } },
  }, 'export { visitorGid, courses, selectedCourse, loadCourses, dispatch }')
  panel.visitorGid.value = '88'
  const old = panel.loadCourses()
  panel.visitorGid.value = '99'
  await panel.loadCourses()
  resolveFirst(ok({ courses: [] }))
  await old
  panel.selectedCourse.value = panel.courses.value[0]
  await panel.dispatch()
  await panel.dispatch()
  assert.deepEqual(calls, [['study-dispatch', '/api/restaurant/study/dispatch', { friendGid: '99', courseId: 1902001 }]])
})

test('在研菜谱按服务端时间计算进度，到期仍等待确认', () => {
  const recipe = { status: 4, researchStartMs: 1000, researchEndMs: 121000 }
  assert.deepEqual(shared.researchProgress(recipe, 61000), { percent: 50, remaining: '剩余 1 分 0 秒' })
  assert.equal(shared.researchProgress(recipe, 0).percent, 0)
  assert.equal(shared.researchProgress(recipe, 122000).remaining, '已到期，等待确认')
  assert.equal(shared.researchProgress({ ...recipe, status: 2 }, 61000), null)
  assert.equal(shared.researchProgress({ ...recipe, researchEndMs: 0 }, 61000), null)
})

test('手动试菜按菜谱校验食材数量和重复项，失败后保留输入', async () => {
  const calls = []
  const store = {
    dishCatalog: { dishes: [{ recipeId: 7, ingredientCount: 3 }] },
    runAction: async (...args) => { calls.push(args); return null },
  }
  const panel = load('components/restaurant/RestaurantRecipeProgressPanel.vue', {
    '@/stores/restaurant': { useRestaurantStore: () => store },
    '@/stores/toast': { useToastStore: () => ({ warning() {} }) },
    './restaurant-shared': { ...shared, useRestaurantCycleOptions: () => ({}) },
  }, 'export { startTrial, trialRecipeId, trialMaterialIds, submitTrial }')
  panel.startTrial({ recipeId: 7 })
  for (const text of ['1,2', '1,1,3', '1，2，3']) {
    panel.trialMaterialIds.value = text
    await panel.submitTrial()
  }
  assert.deepEqual(calls, [['trial', '/api/restaurant/recipe/trial', { recipeId: 7, materialIds: [1, 2, 3] }]])
  assert.equal(panel.trialRecipeId.value, 7)
  assert.equal(panel.trialMaterialIds.value, '1，2，3')
})
