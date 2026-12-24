import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import ts from 'typescript'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia } = require('pinia')
const { parse } = require('vue/compiler-sfc')

function readSrc(rel) {
  return fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')
}

function installLocalStorage(t, initial = { current_account_id: 'acc-1' }) {
  const data = new Map(Object.entries(initial))
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: key => (data.has(key) ? data.get(key) : null),
      setItem: (key, value) => data.set(key, String(value)),
      removeItem: key => data.delete(key),
    },
  })
  t.after(() => {
    if (old)
      Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
}

async function runQingMeiBuy(shouldSucceed) {
  const { compileScript } = require('vue/compiler-sfc')
  const source = readSrc('components/activity/QingMeiBrewTab.vue')
  const { descriptor, errors } = parse(source, { filename: 'QingMeiBrewTab.vue' })
  assert.deepEqual(errors, [])
  const script = compileScript(descriptor, { id: 'ux-qingmei-87', inlineTemplate: false })
  const code = ts.transpileModule(script.content, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText
  const emitted = []
  const toasts = []
  const vue = require('vue')
  const mod = { exports: {} }
  const imports = {
    vue,
    '@/api': {
      __esModule: true,
      default: { post: async () => ({ data: shouldSucceed ? { ok: true, data: { message: '买好了' } } : { ok: false, error: '余额不足' } }) },
      getApiErrorMessage: (e, f) => e?.message || f,
    },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId: 'acc-1' }) },
    '@/stores/toast': { useToastStore: () => ({ success: m => toasts.push(['s', m]), error: m => toasts.push(['e', m]) }) },
  }
  new Function('require', 'module', 'exports', code)(
    id => Object.hasOwn(imports, id) ? imports[id] : require(id),
    mod,
    mod.exports,
  )
  const component = mod.exports.default || mod.exports
  const scope = vue.effectScope()
  let b
  scope.run(() => {
    b = component.setup(
      vue.reactive({ activity: null, pendingSeed: false, pendingStart: false, pendingContinue: false, pendingSell: false }),
      { expose() {}, emit: (...args) => emitted.push(args), attrs: {}, slots: {} },
    )
  })
  await b.buyOffer('coupon')
  scope.stop()
  return { source, emitted, toasts }
}

test('87: normalizeQingMei 单价/倍率/mallOffers 归一化契约（独立文件）', () => {
  const { normalizeQingMei } = loadSource('stores/activity-center.ts', {
    '@/api': { __esModule: true, default: {} },
  })
  const result = normalizeQingMei({
    ingredients: [{ uid: 'u1', qing_me_unit_gold: 7 }, { uid: 'u2' }],
    quote_rate: '1.5',
    mall_offers: [{ goodsId: 'g1', kind: 'coupon', name: '礼包', price: { count: '10', name: '点券' }, limit: { bought: 0, max: 2, remaining: 2 }, purchasable: true }],
  })
  assert.equal(result.mallOffers.length, 1)
  assert.equal(result.mallOffers[0].kind, 'coupon')
  assert.equal(result.quoteRate, 1.5)
  const missing = normalizeQingMei({ ingredients: [{ uid: 'u3' }] })
  assert.notEqual(missing.ingredients[0].qingMeiUnitGold, 1, '缺失单价绝不伪造为 1')
})

test('87: QingMeiBrewTab 购买成功后触发刷新回读且单价缺失显示「单价待读取」', async () => {
  const fail = await runQingMeiBuy(false)
  assert.match(fail.source, /单价待读取/)
  assert.doesNotMatch(fail.source, /单价未读取/)
  assert.deepEqual(fail.emitted, [], '购买失败不能触发刷新')

  const ok = await runQingMeiBuy(true)
  assert.deepEqual(ok.emitted, [['refresh']], '购买成功必须 emit refresh 让父页重读限购与商城')
})

test('48/60/66/67: 确认文案、可关闭横幅、loadDetails 清残留消息与星轨子页签 URL 契约', async (t) => {
  const rareSource = readSrc('components/commerce/RareShopPanel.vue')
  assert.match(rareSource, /将消耗本周期 1 次刷新机会并替换当前未购买商品，且需在 30 秒内完成广告校验/)
  assert.doesNotMatch(rareSource, /将消耗本周期广告刷新机会（如有）/)

  const petSource = readSrc('components/PetPanel.vue')
  assert.match(petSource, /refreshError = ''/, '刷新失败横幅需提供手动关闭入口')

  installLocalStorage(t)
  const api = {
    get: async () => ({ data: { ok: true, data: { season: { title: '赛季' }, shop: { balance: '10' } } } }),
    post: async () => ({ data: { ok: true, data: {} } }),
  }
  const { useActivityCenterStore } = loadSource('stores/activity-center.ts', {
    '@/api': { __esModule: true, default: api },
  })
  const pinia = createPinia()
  t.after(() => disposePinia(pinia))
  const store = useActivityCenterStore(pinia)
  store.actionError = '上一活动操作失败'
  store.notice = '上一活动提示'
  store.noticeType = 'success'
  const loaded = await store.loadDetails('acc-1', 'stellar')
  assert.equal(loaded, true)
  assert.equal(store.actionError, '')
  assert.equal(store.notice, '')

  const stellarSource = readSrc('views/activity-center/StellarActivityPage.vue')
  assert.match(stellarSource, /'update:entryTab': \[tab: ActivityTab\]/)
  assert.match(stellarSource, /actionError \|\| error \|\| notice/)
  const centerSource = readSrc('views/ActivityCenter.vue')
  assert.match(centerSource, /@update:entry-tab="updateStellarEntryTab"/)
  assert.match(centerSource, /router\.replace\(\{ query: \{ \.\.\.route\.query, entryTab: tab \} \}\)/)

  const chuanshuSource = readSrc('components/activity/gameplays/chuanshu/ChuanshuMemoryTab.vue')
  assert.match(chuanshuSource, /当前自己持有 \$\{owned\} 张，赠出后剩余 \$\{owned - 1\} 张/)
  assert.match(chuanshuSource, /inboxOwnedCount\(row\.cardId\) < 2\)\n    return `需至少持有 2 张才可赠送（当前 \$\{inboxOwnedCount\(row\.cardId\)\} 张）`\n  return ''/)
})
