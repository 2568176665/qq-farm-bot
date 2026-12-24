import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const vue = require('vue')
const ts = require('typescript')

function readSfc(relative) {
  return fs.readFileSync(new URL(`../src/${relative}`, import.meta.url), 'utf8')
}

function setupShared(ranchOverrides = {}) {
  const toastCalls = []
  const toastStub = {
    success: m => toastCalls.push(['success', m]),
    warning: m => toastCalls.push(['warning', m]),
    info: m => toastCalls.push(['info', m]),
    error: m => toastCalls.push(['error', m]),
  }
  const currentAccountId = vue.ref('a')
  const loadingRef = vue.ref(false)
  const busyRef = vue.ref(false)
  const noticeRef = vue.ref('')
  const noticeToneRef = vue.ref('success')
  const errorRef = vue.ref('')
  const ranch = {
    state: { unlocked: true },
    get loading() { return loadingRef.value }, set loading(v) { loadingRef.value = v },
    get busy() { return busyRef.value }, set busy(v) { busyRef.value = v },
    get notice() { return noticeRef.value }, set notice(v) { noticeRef.value = v },
    get noticeTone() { return noticeToneRef.value }, set noticeTone(v) { noticeToneRef.value = v },
    get error() { return errorRef.value }, set error(v) { errorRef.value = v },
    quote: async () => ({ action: 'buy', label: '购买', expected: { signature: 'sig-1' }, costItems: [], rewards: [], skipped: false, count: 1 }),
    submit: async () => ({ status: 'confirmed' }),
    execute: async () => true,
    executeDirect: async () => ({ status: 'confirmed', notice: '已完成喂养' }),
    reload: async () => {},
    ...ranchOverrides,
  }
  const mod = loadSource('components/ranch/ranch-shared.ts', {
    'vue': { ...vue, provide: () => {}, inject: () => null, onBeforeUnmount: () => {} },
    'pinia': { storeToRefs: store => store.currentAccountId ? { currentAccountId } : ({ loading: loadingRef, busy: busyRef, notice: noticeRef, noticeTone: noticeToneRef }) },
    '@vueuse/core': { useNow: () => vue.ref(new Date()) },
    '@/stores/ranch': { useRanchStore: () => ranch },
    '@/stores/account': { useAccountStore: () => ({ currentAccountId }) },
    '@/stores/toast': { useToastStore: () => toastStub },
  })
  return { mod, ranch, currentAccountId, toastCalls }
}

test('23：报价确认执行失败/skipped 保留弹窗并展示原因，重新报价成功后才可关闭', async () => {
  let step = 'fail'
  let quoteVersion = 1
  let reloads = 0
  const { mod, ranch } = setupShared({
    quote: async () => ({ action: 'buy', label: '购买', expected: { signature: `sig-${quoteVersion}` }, costItems: [], rewards: [], skipped: false, count: 1 }),
    submit: async () => {
      if (step === 'fail') {
        ranch.error = '操作条件已变化'
        return null
      }
      if (step === 'skipped')
        return { status: 'skipped', notice: '当前没有可操作项目' }
      return { status: 'confirmed', notice: '购买成功' }
    },
    reload: async () => { reloads++ },
  })
  const actions = mod.provideRanchActions()
  await actions.request('buy', { goodsId: 1 })
  assert.ok(actions.pending.value, '报价后打开确认弹窗')

  await actions.confirm()
  assert.ok(actions.pending.value, '提交失败不应关闭确认弹窗')
  assert.ok(actions.actionError.value.length > 0, '失败原因应写入弹窗内错误字段')

  step = 'skipped'
  await actions.confirm()
  assert.ok(actions.pending.value, 'skipped 未执行也不直接当成功关弹窗')

  quoteVersion = 2
  await actions.requote()
  assert.equal(actions.pending.value.quote.expected.signature, 'sig-2', '重新报价应原地刷新弹窗 quote')
  assert.equal(actions.actionError.value, '')

  step = 'ok'
  await actions.confirm()
  assert.equal(actions.pending.value, null, '业务成功后才关闭确认弹窗')
  assert.ok(reloads >= 1, '成功后应刷新视图')
})

test('23/113：报价请求带 acceptedTerms 时失败给出 toast；notice 按 noticeTone 分级展示', async () => {
  const { mod, ranch, toastCalls } = setupShared({
    submit: async () => null,
  })
  ranch.error = '余额不足'
  const actions = mod.provideRanchActions()
  await actions.request('buy', { goodsId: 1 }, { costItems: [], rewards: [] })
  assert.ok(toastCalls.some(([type]) => type === 'error'), '无弹窗直执失败时应有错误 toast')

  toastCalls.length = 0
  ranch.noticeTone = 'info'
  ranch.notice = '当前没有可操作项目'
  await vue.nextTick()
  assert.deepEqual(toastCalls[0], ['info', '当前没有可操作项目'])

  toastCalls.length = 0
  ranch.noticeTone = 'warning'
  ranch.notice = '已完成 2 / 5 项'
  await vue.nextTick()
  assert.deepEqual(toastCalls[0], ['warning', '已完成 2 / 5 项'])
})

test('113：requestDirect 部分喂罐头优先提示后端 notice 并用 warning，skipped 用 info', async () => {
  const results = [
    { status: 'confirmed', completed: 2, notice: '已完成 2 / 5 项，其余状态已变化，请刷新核对', refreshRequired: false },
    { status: 'skipped', notice: '当前没有可操作项目' },
  ]
  const { mod, toastCalls } = setupShared({
    executeDirect: async () => results.shift(),
  })
  const actions = mod.provideRanchActions()
  await actions.requestDirect('feed', { all: true, bucketType: 2 })
  assert.deepEqual(toastCalls[0], ['warning', '已完成 2 / 5 项，其余状态已变化，请刷新核对'])
  await actions.requestDirect('feed', { all: true, bucketType: 2 })
  assert.deepEqual(toastCalls[1], ['info', '当前没有可操作项目'])
})

test('118：闪耀本地已读签名随进度/成色变化而变化，稳定可区分', () => {
  const source = readSfc('components/ranch/RanchBookPanel.vue')
  const match = source.match(/function shinySignature\(entry: any\): string \{[\s\S]*?\n\}/)
  assert.ok(match, '应定义 shinySignature')
  const js = ts.transpile(match[0], { target: ts.ScriptTarget.ES2022 })
  const signatureOf = vm.runInNewContext(`(${js.trim()})`, {})

  const base = { id: 10001, progress: 1, collectedColors: 1, colors: [{ colorId: 1, collected: true, count: 1 }, { colorId: 2, collected: false }] }
  assert.equal(signatureOf(base), signatureOf({ ...base }), '相同状态签名一致')
  assert.notEqual(signatureOf(base), signatureOf({ ...base, progress: 2 }), '进度推进签名必须变化')
  assert.notEqual(signatureOf(base), signatureOf({ ...base, collectedColors: 2 }), '新增颜色数量签名必须变化')
  assert.ok(source.includes('`ranch_shiny_read_${'), '本地已读 key 必须按账号隔离')
  assert.ok(!/clear-new',\s*\{[^}]*kind/.test(source), '绝不能向 clear-new 传 kind: shiny')
  assert.ok(source.includes('goToLab') && source.includes("path: '/ranch/personal'") && source.includes("tab: 'lab'"), '获取途径应能跳转培育所')
})

test('110–119 关键模板与文案契约检查', () => {
  const store = readSfc('stores/ranch.ts')
  assert.ok(store.includes('viewGeneration') && store.includes('mutationSeq'), 'store 必须分离视图与写代际')

  const gate = readSfc('components/ranch/RanchGate.vue')
  assert.ok(gate.includes('stateView') && gate.includes('props.view'), 'RanchGate 必须按 stateView 判断数据就绪')
  assert.ok(gate.includes('重试') && gate.includes('i-svg-spinners'), 'Gate 必须有 spinner 加载态与重试按钮')

  const view = readSfc('views/Ranch.vue')
  assert.ok(view.includes('正在读取操作条件，请稍候…（期间操作按钮暂时锁定）') && view.includes('服务器响应较慢，仍在加载中'), '111 报价横幅文案缺失')
  assert.ok(view.includes('ranchStore.clearError()'), '报价错误必须可关闭')

  const mall = readSfc('components/ranch/RanchMallPanel.vue')
  assert.ok(mall.includes(':disabled="disabled || !good.available"'), '购买按钮不能因余额不足直接禁用')
  assert.ok(!mall.includes(':disabled="disabled || !good.available || maxCount(good) < 1"'))
  assert.ok(mall.includes('余额未确认，请先刷新') && mall.includes('goods-price__currency'), '商城原因小字与货币名缺失')
  assert.ok(mall.includes('route.query.shopId'), '商城初始分类需支持 route.query.shopId')

  const overview = readSfc('views/RanchOverview.vue')
  assert.ok(overview.includes('今日操作统计') && !overview.includes('今日收益统计'))
  assert.ok(overview.includes('牧草不足，去商城购买饲料') && overview.includes('/ranch/game-mall?shopId=6'))
  assert.ok(overview.includes('ranch-todo-link'), '待处理卡片需可点击')

  const book = readSfc('components/ranch/RanchBookPanel.vue')
  assert.ok(book.includes('<template v-else>') && book.includes('view="illustrated"'))

  const lab = readSfc('components/ranch/RanchLabPanel.vue')
  assert.ok(lab.includes('view="lab"') && lab.includes('v-if="lab"'))

  const bag = readSfc('components/ranch/RanchBagPanel.vue')
  assert.ok(bag.includes('收获产物不会腾出位置：请先「放生」部分动物') && bag.includes('前往设施'))

  const card = readSfc('components/ranch/RanchAnimalCard.vue')
  assert.ok(!card.includes('本轮已使用') && card.includes('每只动物永久限用 1 个普通罐头'))

  const task = readSfc('components/ranch/RanchTaskPanel.vue')
  assert.ok(task.includes('待自动领取') && !task.includes("'待领取'") && task.includes('任务奖励由自动任务自动领取'))

  const facilities = readSfc('components/ranch/RanchFacilitiesPanel.vue')
  assert.ok(facilities.includes('背包牧草不足') && facilities.includes('去商城购买') && facilities.includes('upgradeBlockReason'))

  const friends = readSfc('components/ranch/RanchFriendsPanel.vue')
  const enterBlock = friends.match(/async function enter\(id: string\) \{[\s\S]*?\n\}/)?.[0] || ''
  assert.ok(enterBlock.indexOf('await loadList(id)') < enterBlock.indexOf('reportEntry'), '好友列表必须先于 reportEntry 加载')
  assert.ok(enterBlock.includes('void (async () =>'), '任务上报应在后台异步执行')
  assert.ok(friends.includes('detailLoadingByGid') && !friends.includes('await ranch.load(id, \'friends\', undefined, gid)'), '好友详情加载不得使用全局 ranch.load')
  assert.ok(friends.includes('黑名单读取失败，请重试'), '黑名单读取失败需可见重试入口')

  const strategy = readSfc('views/RanchStrategy.vue')
  assert.ok(strategy.includes('useUnsavedEditGuard(isDirty, { guardRoute: true, guardReload: true })'))
  assert.ok(strategy.includes('服务器配置已更新，你的未保存修改已保留') && strategy.includes('放弃草稿并重载最新配置'))
  assert.ok(strategy.includes(':disabled="!isDirty || waitingForAnimalOptions"'))
})
