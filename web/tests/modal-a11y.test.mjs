import assert from 'node:assert/strict'
import test from 'node:test'
import { nextTick, ref, shallowRef } from 'vue'
import { loadSource } from './load-source.mjs'

test('弹层首尾循环、跳过隐藏项、输入法 Esc 和关闭后焦点归还', async (t) => {
  const { useModalA11y } = loadSource('composables/use-modal-a11y.ts')
  class Element {
    tabIndex = 0
    isConnected = true
    focus() { document.activeElement = this }
    getClientRects() { return this.hidden ? [] : [{}] }
    closest() { return null }
  }
  const trigger = new Element()
  globalThis.HTMLElement = Element
  globalThis.document = { activeElement: trigger }
  t.after(() => {
    delete globalThis.document
    delete globalThis.HTMLElement
  })
  const root = new Element()
  const first = new Element()
  const last = new Element()
  const hidden = new Element()
  hidden.hidden = true
  root.querySelectorAll = () => [first, last, hidden]
  const open = ref(false)
  const { onKeydown } = useModalA11y(shallowRef(root), () => open.value, () => { open.value = false })
  open.value = true
  await nextTick()
  await nextTick()
  assert.equal(document.activeElement, root)
  const tab = { key: 'Tab', preventDefault() {} }
  onKeydown({ ...tab, shiftKey: true })
  assert.equal(document.activeElement, last)
  onKeydown(tab)
  assert.equal(document.activeElement, first)
  onKeydown({ ...tab, shiftKey: true })
  assert.equal(document.activeElement, last)
  root.querySelectorAll = () => []
  onKeydown(tab)
  assert.equal(document.activeElement, root)
  onKeydown({ ...tab, key: 'Escape', isComposing: true })
  assert.equal(open.value, true)
  onKeydown({ ...tab, key: 'Escape' })
  await nextTick()
  assert.equal(open.value, false)
  assert.equal(document.activeElement, trigger)
})
