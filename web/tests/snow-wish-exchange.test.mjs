import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
// eslint-disable-next-line test/no-import-node-test -- This project uses the Node.js test runner.
import test from 'node:test'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const ts = require('typescript')

const here = dirname(fileURLToPath(import.meta.url))
const repo = resolve(here, '../..')
const panelRel = 'web/src/components/activity/SnowWishActivityPanel.vue'
const read = rel => readFileSync(resolve(repo, rel), 'utf8')

function makeGoods(overrides = {}) {
  return {
    goodsId: 11,
    name: '雪乡小屋礼包',
    items: [{ id: 91001, count: 2, name: '雪乡小屋', image: 'img/91001.png' }],
    costs: [{ id: 1055, count: 30, name: '星尘', image: 'img/1055.png' }],
    stardustCost: 30,
    purchaseLimit: 5,
    purchasedCount: 2,
    remaining: 3,
    limitReached: false,
    affordable: true,
    exchangeable: true,
    canExchange: true,
    reason: '',
    ...overrides,
  }
}

function makeState(goodsOverrides = {}) {
  return {
    id: '2026122201',
    title: '雪乡围炉',
    serverTime: Date.now(),
    startTime: Date.now() - 3600000,
    endTime: Date.now() + 86400000,
    active: true,
    totalWishCount: 0,
    dailyWishCount: 0,
    specialProgress: 0,
    ownedGoods: [],
    skipAnim: false,
    settleShown: false,
    tickets: 10,
    canSingleWish: true,
    canTenWish: false,
    shop: {
      activityId: 2026122202,
      name: '星尘兑换',
      available: true,
      active: true,
      stardustBalance: 100,
      stardust: { id: 1055, count: 100, name: '星尘', image: 'img/1055.png' },
      goods: [makeGoods(goodsOverrides)],
    },
  }
}

function loadPanelSetup(apiMock) {
  const source = read(panelRel)
  const match = source.match(/<script setup lang="ts">([\s\S]*?)<\/script>/)
  assert.ok(match, 'SnowWishActivityPanel.vue 缺少 script setup')
  const script = match[1].replace(/^import[\s\S]*?from\s+'[^']+'\s*$/gm, '')
  const { outputText } = ts.transpileModule(script, {
    compilerOptions: { module: ts.ModuleKind.None, target: ts.ScriptTarget.ES2022 },
  })
  const expose = `
return {
  state, shopQuantities, confirmGoodsId, actionNotice, actionError,
  quantityOf, adjustQuantity, exchangeCostTotal, canExchangeQty, confirmExchange,
  shopGoods, stardustBalance, runAction,
};`
  const factory = new Function(
    'computed', 'onMounted', 'onUnmounted', 'ref', 'watch', 'api', 'useAccountStore', 'defineEmits',
    `${outputText}\n${expose}`,
  )
  const accountStore = { currentAccountId: 'acc-1', currentAccount: { id: 'acc-1' } }
  return factory(
    fn => ({ get value() { return fn() } }),
    () => {},
    () => {},
    v => ({ value: v }),
    (_source, cb, opts) => { if (opts?.immediate) cb() },
    apiMock,
    () => accountStore,
    () => () => {},
  )
}

test('星尘兑换区块、商品卡片、数量与二次确认及窄屏适配齐全', () => {
  const panel = read(panelRel)
  assert.ok(panel.includes('<h2>星尘兑换'), '缺少星尘兑换区块标题')
  for (const token of ['stardustBalance', 'goods.items', 'stardustCost', 'purchaseLimit', 'purchasedCount', 'remaining', 'canExchangeQty', 'confirmExchange'])
    assert.ok(panel.includes(token), `面板缺少字段/逻辑 ${token}`)
  assert.match(panel, /runAction\('exchange', \{ goodsId: goods\.goodsId, count \}\)/)
  assert.match(panel, /api\.post\(`\/api\/activities\/snow-wish\/\$\{action\}`/)
  // 数量输入与加减按钮
  assert.match(panel, /@click="adjustQuantity\(goods, -1\)"/)
  assert.match(panel, /@click="adjustQuantity\(goods, 1\)"/)
  assert.match(panel, /@input="onQuantityInput\(goods, \$event\)"/)
  // 窄屏单列布局
  const media = panel.match(/@media \(max-width: 720px\) \{([\s\S]*)\}\s*<\/style>/)
  assert.ok(media, '缺少 720px 窄屏媒体查询')
  assert.match(media[1], /\.snow-wish__shop-grid\s*\{\s*grid-template-columns:\s*1fr;/)
  // 手动兑换，不做自动兑换
  assert.equal(/autoExchange|自动兑换/.test(panel.replace('不自动消耗星尘', '')), false)
})

test('数量边界与星尘/限购校验、确认兑换走 POST /api/activities/snow-wish/exchange 并刷新状态', async () => {
  const calls = []
  const nextState = makeState({ purchasedCount: 4, remaining: 1 })
  nextState.shop.stardustBalance = 40
  const apiMock = {
    get: async () => ({ data: { ok: true, data: makeState() } }),
    post: async (url, body, config) => {
      calls.push({ url, body, config })
      return {
        data: {
          ok: true,
          data: { goodsId: body.goodsId, count: body.count, message: '兑换成功：雪乡小屋礼包×2', state: nextState },
        },
      }
    },
  }
  const vm = loadPanelSetup(apiMock)
  vm.state.value = makeState()
  const goods = vm.shopGoods.value[0]

  assert.equal(vm.stardustBalance.value, 100)
  assert.equal(vm.quantityOf(11), 1)
  vm.adjustQuantity(goods, -1)
  assert.equal(vm.quantityOf(11), 1) // 不低于 1
  vm.adjustQuantity(goods, 1)
  assert.equal(vm.quantityOf(11), 2)
  assert.equal(vm.exchangeCostTotal(goods), 60)
  assert.equal(vm.canExchangeQty(goods), true)

  // 超出剩余限购不可兑
  goods.remaining = 1
  assert.equal(vm.canExchangeQty(goods), false)
  await vm.confirmExchange(goods)
  assert.equal(calls.length, 0) // 不可兑时不发请求
  goods.remaining = 3

  // 星尘不足不可兑
  vm.state.value.shop.stardustBalance = 50
  assert.equal(vm.canExchangeQty(goods), false)
  await vm.confirmExchange(goods)
  assert.equal(calls.length, 0)
  vm.state.value.shop.stardustBalance = 100

  // 正常确认兑换
  vm.confirmGoodsId.value = 11
  await vm.confirmExchange(goods)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, '/api/activities/snow-wish/exchange')
  assert.deepEqual(calls[0].body, { goodsId: 11, count: 2 })
  assert.equal(calls[0].config.headers['x-account-id'], 'acc-1')
  assert.equal(vm.state.value.shop.stardustBalance, 40)
  assert.equal(vm.state.value.shop.goods[0].purchasedCount, 4)
  assert.equal(vm.confirmGoodsId.value, null)
  assert.equal(vm.quantityOf(11), 1)
  assert.match(vm.actionNotice.value, /兑换成功/)
})

test('兑换接口报错时展示错误且不替换现有状态', async () => {
  const current = makeState()
  const apiMock = {
    get: async () => ({ data: { ok: true, data: current } }),
    post: async () => { throw new Error('星尘不足：需要 60 星尘，当前 40 星尘') },
  }
  const vm = loadPanelSetup(apiMock)
  vm.state.value = current
  await vm.runAction('exchange', { goodsId: 11, count: 2 })
  assert.equal(vm.state.value, current)
  assert.match(vm.actionError.value, /星尘不足/)
})
