import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

function readSrc(rel) {
  return fs.readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')
}

function setupRanchStore(t, postImpl) {
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: key => (key === 'current_account_id' ? 'a' : null) },
  })
  t.after(() => {
    if (oldStorage)
      Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else delete globalThis.localStorage
  })
  const api = {
    get: () => Promise.resolve({ data: { ok: true, data: {} } }),
    post: postImpl,
    getApiErrorMessage: (error, fallback) => error?.message || fallback,
  }
  const store = loadSource('stores/ranch.ts', { pinia: { defineStore: (_, setup) => setup }, '@/api': api }).useRanchStore()
  store.reset('a')
  return store
}

test('111 加固：cancelQuote 中止报价信号、复位 busy/quoting 且不写错误横幅', async (t) => {
  let capturedSignal
  const store = setupRanchStore(t, (_url, _body, config) => new Promise((resolve, reject) => {
    capturedSignal = config?.signal
    capturedSignal?.addEventListener('abort', () => {
      const err = new Error('canceled')
      err.code = 'ERR_CANCELED'
      reject(err)
    })
  }))
  const promise = store.quote('a', 'buy', { goodsId: 1 })
  assert.equal(store.busy.value, true)
  assert.ok(store.quoting.value)
  assert.equal(typeof store.cancelQuote, 'function')
  store.cancelQuote()
  const result = await promise
  assert.equal(result, null)
  assert.equal(capturedSignal?.aborted, true)
  assert.equal(store.busy.value, false)
  assert.equal(store.quoting.value, '')
  assert.equal(store.error.value, '', '用户主动取消不能报错横幅')
  const ranchView = readSrc('views/Ranch.vue')
  assert.match(ranchView, /@click="ranchStore\.cancelQuote\(\)"/)
  assert.match(ranchView, /取消等待/)
})

test('111/119 加固：background 报价与提交不占全局 busy，也不使前台报价失效', async (t) => {
  const calls = []
  const store = setupRanchStore(t, (url) => {
    calls.push(url)
    if (url.includes('reportEntry/quote'))
      return Promise.resolve({ data: { ok: true, data: { action: 'reportEntry', skipped: false, expected: { signature: 'bg' } } } })
    if (url.endsWith('/reportEntry'))
      return Promise.resolve({ data: { ok: true, data: { status: 'confirmed', snapshot: {} } } })
    return Promise.resolve({ data: { ok: true, data: { action: 'buy', label: '购买', expected: { signature: 'fg' } } } })
  })

  const bgQuote = await store.quote('a', 'reportEntry', { entry: 'friends' }, { quiet: true, background: true })
  assert.equal(bgQuote.expected.signature, 'bg')
  assert.equal(store.busy.value, false, '后台报价期间不得占用全局 busy')

  // 后台报价挂起期间，前台报价也能正常发起并拿到结果
  const bgResult = await store.submit('a', 'reportEntry', { entry: 'friends' }, { direct: true }, { quiet: true, background: true })
  assert.equal(bgResult?.status, 'confirmed')
  assert.equal(store.busy.value, false)

  const fgQuote = await store.quote('a', 'buy', { goodsId: 1 })
  assert.equal(fgQuote?.expected.signature, 'fg', '后台写操作不得递增前台写代际导致前台结果丢弃')

  const friendsPanel = readSrc('components/ranch/RanchFriendsPanel.vue')
  assert.match(friendsPanel, /\{ quiet: true, background: true \}/)
  assert.match(friendsPanel, /:disabled="entry\.blacklisted \|\| !!detailLoadingByGid\[entry\.gid\]"/)
  assert.doesNotMatch(friendsPanel, /!id \|\| !gid \|\| busy\.value \|\| !!actionPending\.value/)
})

test('52 加固：QQ 机器人配置容器无条件挂载，从渠道列表定位不强开渠道', () => {
  const settings = readSrc('views/Settings.vue')
  assert.match(settings, /<div id="settings-qqbot" class="mt-3">/)
  assert.doesNotMatch(settings, /<div v-if="[^"]*" id="settings-qqbot"/)
  const manager = readSrc('components/settings/PushChannelsManager.vue')
  const openFn = manager.slice(manager.indexOf('async function openQqBotConfig()'), manager.indexOf('async function openQqBotConfig()') + 320)
  assert.doesNotMatch(openFn, /handleToggleQqBot/)
  assert.match(openFn, /scrollIntoView/)
})
