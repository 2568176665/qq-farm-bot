import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { loadSource } from './load-source.mjs'

const require = createRequire(import.meta.url)
const { createPinia, disposePinia, setActivePinia } = require('pinia')

function harness(t) {
  const pinia = createPinia()
  setActivePinia(pinia)
  t.after(() => disposePinia(pinia))
  const { useToastStore } = loadSource('stores/toast.ts', {})
  return useToastStore(pinia)
}

test('visible identical toasts accumulate count instead of being dropped or silenced', (t) => {
  const store = harness(t)
  store.error('保存失败')
  store.error('保存失败')
  store.error('保存失败')

  assert.equal(store.toasts.length, 1)
  assert.equal(store.toasts[0].count, 3)
  assert.equal(store.toasts[0].message, '保存失败')

  // 不同文案或不同类型仍是独立 toast
  store.error('保存失败')
  store.success('保存失败')
  store.error('另一个错误')
  assert.equal(store.toasts.length, 3)
})

test('duplicate toast resets its auto-dismiss timer', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = harness(t)

  store.info('正在重试', 3000)
  t.mock.timers.tick(2500)
  assert.equal(store.toasts.length, 1)

  // 重复触发后计时重置：再过 2500ms 仍然可见
  store.info('正在重试', 3000)
  assert.equal(store.toasts[0].count, 2)
  t.mock.timers.tick(2500)
  assert.equal(store.toasts.length, 1)
  assert.equal(store.toasts[0].count, 2)

  t.mock.timers.tick(600)
  assert.equal(store.toasts.length, 0)
})

test('removing a toast then immediately re-triggering is never swallowed by a 2s silence window', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const store = harness(t)

  store.error('连续重试失败', 5000)
  store.remove(store.toasts[0].id)
  assert.equal(store.toasts.length, 0)

  // 手动关闭后立刻重试也必须立即可见
  store.error('连续重试失败', 5000)
  assert.equal(store.toasts.length, 1)
  store.toasts[0] && store.remove(store.toasts[0].id)
  store.error('连续重试失败', 5000)
  assert.equal(store.toasts.length, 1)
  assert.equal(store.toasts[0].count, 1)
})

test('ToastContainer renders ×N badge when count > 1 and exposes close action', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const file = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '../src/components/ToastContainer.vue')
  const source = fs.readFileSync(file, 'utf8')
  assert.match(source, /toast\.count \|\| 1\) > 1/)
  assert.match(source, /×\{\{ toast\.count \}\}/)
  assert.match(source, /toastStore\.remove\(toast\.id\)/)
})
